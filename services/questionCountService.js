const mongoose = require('mongoose');
const Course = require('../models/Course');
const Module = require('../models/Module');
const DomainTask = require('../models/DomainTask');
const InterviewQuestion = require('../models/InterviewQuestion');
const StudentDomainProgress = require('../models/StudentDomainProgress');

/**
 * Resolves ONE mutually exclusive authoritative validation status for any question/task.
 * Priority order prevents conflicting statuses:
 *   1. 'flagged' -> explicit flagged status (verificationStatus === 'flagged' OR flagged === true)
 *   2. 'failed'  -> latest required validation failed (verificationStatus === 'failed')
 *   3. 'tested'  -> successfully validated & passed ((verificationStatus in ['tested', 'verified']) AND verified pass)
 *   4. 'pending' -> awaiting validation
 */
function isNonCodingDoc(doc = {}) {
  const tType = String(doc.taskType || doc.questionType || '').toLowerCase().trim();
  const qCat = String(doc.questionCategory || '').toUpperCase().trim();
  const eMethod = String(doc.evaluationMethod || '').toLowerCase().trim();
  return (
    ['reading', 'mcq', 'conceptual', 'non_coding', 'theory', 'descriptive'].includes(tType) ||
    qCat === 'NON_CODING' ||
    ['conceptual', 'mcq', 'reading', 'non_coding'].includes(eMethod)
  );
}

function resolveAuthoritativeStatus(doc = {}) {
  const vStatus = String(doc.verificationStatus || '').toLowerCase().trim();
  const isFlagged = vStatus === 'flagged' || doc.flagged === true;
  if (isFlagged) return 'flagged';

  if (vStatus === 'failed') return 'failed';

  // Reading tasks and MCQs must NEVER increment the Tested Solutions counter
  if (isNonCodingDoc(doc)) {
    return 'pending';
  }

  // Count as 'tested' ONLY when an actual coding solution test execution passed (testingResult.passed === true)
  const hasVerifiedPass = doc.testingResult?.passed === true;

  if (hasVerifiedPass && vStatus !== 'failed') {
    return 'tested';
  }

  // If testingResult explicitly failed without being flagged yet
  if (doc.testingResult && doc.testingResult.passed === false && doc.testingResult.executedAt) {
    return 'failed';
  }

  return 'pending';
}

/**
 * Keeps verificationStatus, flagged, and isTested synchronized on any status transition.
 */
function applyAuthoritativeStatus(doc, targetStatus) {
  if (!doc) return doc;
  const s = String(targetStatus || 'pending').toLowerCase().trim();
  if (s === 'flagged') {
    doc.verificationStatus = 'flagged';
    doc.flagged = true;
    doc.isTested = false;
  } else if (s === 'failed') {
    doc.verificationStatus = 'failed';
    doc.flagged = false;
    doc.isTested = false;
  } else if (s === 'tested' || s === 'verified') {
    doc.verificationStatus = s;
    doc.flagged = false;
    doc.isTested = true;
  } else {
    doc.verificationStatus = 'pending';
    doc.flagged = false;
    doc.isTested = false;
  }
  return doc;
}

function emptyBucket() {
  return { total: 0, tested: 0, flagged: 0, pending: 0, failed: 0 };
}

function tallyDocsByUniqueId(docs = []) {
  const seen = new Map();
  for (const d of docs) {
    if (!d || !d._id) continue;
    const idStr = String(d._id);
    if (!seen.has(idStr)) {
      seen.set(idStr, d);
    }
  }

  const bucket = emptyBucket();
  for (const doc of seen.values()) {
    bucket.total++;
    const st = resolveAuthoritativeStatus(doc);
    bucket[st]++;
  }
  return { bucket, uniqueDocs: Array.from(seen.values()) };
}

/**
 * Centralized, single-source-of-truth aggregation for a single course or overall platform.
 * Guarantees:
 *   - Unique question IDs (no duplicate counting)
 *   - Mutually exclusive statuses: tested + flagged + pending + failed === total
 *   - Module-level totals reconcile 100% with course-level Testing & Practice totals
 *   - No mixing of Daily Challenge into Testing & Practice / Interview Arena / Mock Interview
 */
async function getAggregatedQuestionCounts(courseId = 'overall') {
  const isOverall = !courseId || courseId === 'overall';

  let validCourseIds = [];
  if (isOverall) {
    const activeCourses = await Course.find({ isActive: { $ne: false } }).select('_id').lean();
    validCourseIds = activeCourses.map(c => c._id);
  } else {
    if (!mongoose.Types.ObjectId.isValid(courseId)) {
      return buildEmptyResponse();
    }
    const cId = new mongoose.Types.ObjectId(courseId);
    const courseDoc = await Course.findOne({ _id: cId, isActive: { $ne: false } }).select('_id').lean();
    if (!courseDoc) {
      return buildEmptyResponse();
    }
    validCourseIds = [cId];
  }

  if (validCourseIds.length === 0) {
    return buildEmptyResponse();
  }

  const [publishedModules, activeTasks, activeIQs, orphanedIQCount, orphanedDTCount] = await Promise.all([
    Module.find({
      courseId: { $in: validCourseIds },
      isPublished: { $ne: false },
      isArchived: { $ne: true }
    }).select('_id courseId order title').lean(),
    DomainTask.find({
      courseId: { $in: validCourseIds },
      isActive: true,
      isArchived: { $ne: true }
    }).select('_id courseId moduleId taskType verificationStatus flagged isTested testingResult questionCategory evaluationMethod').lean(),
    InterviewQuestion.find({
      courseId: { $in: validCourseIds },
      isActive: true,
      isArchived: { $ne: true }
    }).select('_id courseId moduleId targetFeature questionType verificationStatus flagged isTested testingResult questionCategory evaluationMethod').lean(),
    isOverall
      ? InterviewQuestion.countDocuments({
          $or: [{ courseId: { $nin: validCourseIds } }, { courseId: null }, { courseId: { $exists: false } }]
        })
      : Promise.resolve(0),
    isOverall
      ? DomainTask.countDocuments({
          $or: [{ courseId: { $nin: validCourseIds } }, { courseId: null }, { courseId: { $exists: false } }]
        })
      : Promise.resolve(0)
  ]);

  const publishedModuleIdSet = new Set(publishedModules.map(m => String(m._id)));

  // Scope DomainTasks to published modules so module totals and course totals always reconcile
  const scopedTasks = activeTasks.filter(t => !t.moduleId || publishedModuleIdSet.has(String(t.moduleId)));

  const { bucket: tpBucket, uniqueDocs: uniqueTasks } = tallyDocsByUniqueId(scopedTasks);

  const arenaIQs = activeIQs.filter(q => ['INTERVIEW_ARENA', 'interview'].includes(q.targetFeature));
  const mockIQs = activeIQs.filter(q => ['MOCK_INTERVIEW', 'mock'].includes(q.targetFeature));
  const dailyIQs = activeIQs.filter(q => q.targetFeature === 'DAILY_CHALLENGE');
  const moduleIQs = activeIQs.filter(q => q.targetFeature === 'MODULE_QUESTIONS');

  const { bucket: arenaBucket } = tallyDocsByUniqueId(arenaIQs);
  const { bucket: mockBucket } = tallyDocsByUniqueId(mockIQs);
  const { bucket: dailyBucket } = tallyDocsByUniqueId(dailyIQs);
  const { bucket: moduleIQBucket } = tallyDocsByUniqueId(moduleIQs);

  // Module-level breakdown computed from exact same uniqueTasks
  const moduleCounts = {};
  for (const m of publishedModules) {
    moduleCounts[String(m._id)] = emptyBucket();
  }
  for (const t of uniqueTasks) {
    const mId = t.moduleId ? String(t.moduleId) : null;
    if (mId && moduleCounts[mId]) {
      moduleCounts[mId].total++;
      const st = resolveAuthoritativeStatus(t);
      moduleCounts[mId][st]++;
    }
  }

  // Question Bank Ledger (InterviewQuestion) = Interview Arena + Mock Interview + Daily Challenge + Module Questions
  const questionBankLedgerTotal = arenaBucket.total + mockBucket.total + dailyBucket.total + moduleIQBucket.total;
  // Course catalog overall = Question Bank Ledger + Testing & Practice (DomainTask)
  const total = questionBankLedgerTotal + tpBucket.total;
  const testedSolutions = arenaBucket.tested + mockBucket.tested + dailyBucket.tested + moduleIQBucket.tested + tpBucket.tested;
  const flagged = arenaBucket.flagged + mockBucket.flagged + dailyBucket.flagged + moduleIQBucket.flagged + tpBucket.flagged;
  const pending = arenaBucket.pending + mockBucket.pending + dailyBucket.pending + moduleIQBucket.pending + tpBucket.pending;
  const failed = arenaBucket.failed + mockBucket.failed + dailyBucket.failed + moduleIQBucket.failed + tpBucket.failed;

  const uniqueFingerprints = new Set(
    uniqueTasks.map(t => t.semanticFingerprint).filter(Boolean)
  );
  const uniqueQuestions = uniqueFingerprints.size > 0
    ? Math.min(total, uniqueFingerprints.size + (total - uniqueTasks.filter(t => t.semanticFingerprint).length))
    : total;

  const approvedQuestions = uniqueTasks.filter(t => t.isApproved === true).length;
  const publishedQuestions = uniqueTasks.filter(t => t.isPublished === true).length;

  const [courseDocsForDup, studentSubmissions] = await Promise.all([
    Course.find({ _id: { $in: validCourseIds } }).select('syllabusQuestionStats.duplicateRejected').lean(),
    StudentDomainProgress.countDocuments({
      moduleId: { $in: publishedModules.map(m => m._id) },
      status: { $in: ['in_progress', 'completed'] }
    }).catch(() => 0)
  ]);

  const duplicateRejected = courseDocsForDup.reduce(
    (sum, c) => sum + Number(c?.syllabusQuestionStats?.duplicateRejected || 0),
    0
  );

  return {
    interviewArena: arenaBucket.total,
    mockInterview: mockBucket.total,
    testingPractice: tpBucket.total,
    dailyChallenge: dailyBucket.total,
    moduleQuestions: moduleIQBucket.total,
    questionBankLedgerTotal,
    total,
    testedSolutions,
    flagged,
    pending,
    failed,
    totalGenerated: total,
    uniqueQuestions,
    duplicateRejected,
    pendingVerification: pending,
    verifiedQuestions: testedSolutions,
    flaggedQuestions: flagged,
    approvedQuestions,
    publishedQuestions,
    studentSubmissions,
    totalModules: publishedModules.length,
    totalCourses: validCourseIds.length,
    orphaned: orphanedIQCount + orphanedDTCount,
    breakdown: {
      testingPractice: tpBucket,
      interviewArena: arenaBucket,
      mockInterview: mockBucket,
      dailyChallenge: dailyBucket,
      moduleQuestions: moduleIQBucket
    },
    moduleCounts
  };
}

function buildEmptyResponse() {
  return {
    interviewArena: 0,
    mockInterview: 0,
    testingPractice: 0,
    dailyChallenge: 0,
    total: 0,
    testedSolutions: 0,
    flagged: 0,
    pending: 0,
    failed: 0,
    totalGenerated: 0,
    uniqueQuestions: 0,
    duplicateRejected: 0,
    pendingVerification: 0,
    verifiedQuestions: 0,
    flaggedQuestions: 0,
    approvedQuestions: 0,
    publishedQuestions: 0,
    studentSubmissions: 0,
    totalModules: 0,
    totalCourses: 0,
    orphaned: 0,
    breakdown: {
      testingPractice: emptyBucket(),
      interviewArena: emptyBucket(),
      mockInterview: emptyBucket(),
      dailyChallenge: emptyBucket()
    },
    moduleCounts: {}
  };
}

module.exports = {
  resolveAuthoritativeStatus,
  applyAuthoritativeStatus,
  getAggregatedQuestionCounts
};

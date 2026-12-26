const StudentProfile = require('../models/StudentProfile');
const StudentDomainProgress = require('../models/StudentDomainProgress');
const StudentModuleStatus = require('../models/StudentModuleStatus');
const StudentInternship = require('../models/StudentInternship');
const DomainTask = require('../models/DomainTask');
const Module = require('../models/Module');
const Course = require('../models/Course');
const InterviewQuestion = require('../models/InterviewQuestion');
const InterviewTestCase = require('../models/InterviewTestCase');
const InterviewSubmission = require('../models/InterviewSubmission');
const { evaluateCode } = require('../services/interviewCodeRunner');
const { awardXp, awardQuestionXpIdempotent } = require('../services/xpEngine');
const { validateStudentLanguageAccess } = require('../utils/studentLanguageValidator');
const { syncStudentCourseProgress } = require('../services/courseProgressSyncService');

// Domain code → slug mapping
const DOMAIN_CODES = {
  java: 'JA',
  python: 'PY',
  cpp: 'CPP',
  react: 'RE'
};

const DOMAIN_LABELS = {
  java: 'Java',
  python: 'Python',
  cpp: 'C++',
  react: 'React'
};

async function resolveCourseForStudent(profile, requestedCourseId, requestedDomain) {
  let course = null;

  // 1. If explicit requestedCourseId is supplied, prioritize it
  if (requestedCourseId) {
    course = await Course.findById(requestedCourseId);
    if (course) {
      const modCount = await Module.countDocuments({ courseId: course._id });
      if (modCount === 0) {
        const searchDomain = (course.slug || course.domain || '').toLowerCase();
        if (searchDomain) {
          const altCourse = await Course.findOne({
            _id: { $ne: course._id },
            $or: [
              { slug: searchDomain },
              { slug: new RegExp(`^${searchDomain}$`, 'i') },
              { title: new RegExp(`^${searchDomain}$`, 'i') }
            ]
          });
          if (altCourse) {
            const altMods = await Module.countDocuments({ courseId: altCourse._id });
            if (altMods > 0) {
              course = altCourse;
            }
          }
        }
      }
    }
  }

  // 2. If student belongs to a Batch with a courseId, that batch's courseId is authoritative
  if (!course && profile?.batchId) {
    const Batch = require('../models/Batch');
    const bId = profile.batchId._id || profile.batchId;
    const batchDoc = await Batch.findById(bId).select('courseId name').lean();
    if (batchDoc?.courseId) {
      course = await Course.findById(batchDoc.courseId);
      // Do NOT fallback to an unrelated course if batchDoc.courseId is not found
      return course || null;
    }
  }

  // 3. Student's official enrolledCourseId from profile
  if (!course && profile?.enrolledCourseId) {
    const cId = profile.enrolledCourseId._id || profile.enrolledCourseId;
    course = await Course.findById(cId);
  }

  // 4. Fallback to requestedDomain ONLY if no enrolledCourseId exists (never pick arbitrary first course in DB)
  if (!course && requestedDomain) {
    const targetDomain = String(requestedDomain).toLowerCase().trim();
    if (targetDomain) {
      course = await Course.findOne({
        isActive: { $ne: false },
        $or: [
          { slug: targetDomain },
          { slug: new RegExp(`^${targetDomain}$`, 'i') },
          { title: new RegExp(`^${targetDomain}$`, 'i') }
        ]
      });
    }
  }

  return course || null;
}

async function resolveCourseModules(course) {
  if (!course) return [];

  // Strictly query modules assigned to this specific course ID
  let modules = await Module.find({
    courseId: course._id,
    isPublished: { $ne: false }
  }).sort({ order: 1 });

  // Fallback: If 0 modules have courseId set, match strictly on this course's own slug/domain
  if (!modules || modules.length === 0) {
    const courseDomain = (course.slug || course.domain || '').toLowerCase().trim();
    if (courseDomain) {
      modules = await Module.find({
        domain: courseDomain,
        isPublished: { $ne: false }
      }).sort({ order: 1 });
    }
  }

  return modules || [];
}

// ─────────────────────────────────────────────
// GET /api/domain/my
// Returns student's assigned domain + course info (or requested completed course)
// ─────────────────────────────────────────────
exports.getMyDomain = async (req, res) => {
  try {
    await syncStudentCourseProgress(req.user._id).catch(syncErr => {
      console.error('syncStudentCourseProgress error in getMyDomain:', syncErr);
    });

    let profile = await StudentProfile.findOne({ userId: req.user._id })
      .populate('enrolledCourseId', 'title slug description icon color durationWeeks totalHours')
      .populate('assignedTutorId', 'name email phone avatar')
      .populate('batchId', 'name code courseId batchType startDate endDate startTime endTime trainerId')
      .populate('enrolledCourses.courseId', 'title slug description icon color durationWeeks totalHours domain')
      .populate('enrolledCourses.assignedTutorId', 'name email phone avatar')
      .populate('previousCourses.courseId', 'title slug description icon color durationWeeks totalHours');

    if (!profile) {
      profile = await StudentProfile.create({ userId: req.user._id });
    }

    const requestedDomain = req.query.domain;
    const requestedCourseId = req.query.courseId;

    let activeCourse = profile.enrolledCourseId || null;
    let isCompletedCourse = false;
    let completedInfo = null;

    if (requestedDomain || requestedCourseId) {
      const matchedEnrolled = profile.enrolledCourses?.find(c => {
        const cId = c.courseId?._id?.toString() || c.courseId?.toString();
        if (requestedCourseId && cId === requestedCourseId) return true;
        if (requestedDomain && c.domain === requestedDomain) return true;
        return false;
      });

      if (matchedEnrolled) {
        activeCourse = matchedEnrolled.courseId;
        isCompletedCourse = matchedEnrolled.courseStatus === 'Completed';
        if (isCompletedCourse) {
          completedInfo = {
            completedAt: matchedEnrolled.completionDate || matchedEnrolled.completedAt,
            finalPoints: 0,
            finalProgress: matchedEnrolled.progressPercentage || 100
          };
        }
      } else {
        const prev = profile.previousCourses?.find(p => {
          const pId = p.courseId?._id?.toString() || p.courseId?.toString();
          if (requestedCourseId && pId === requestedCourseId) return true;
          if (requestedDomain && p.domain === requestedDomain) return true;
          return false;
        });

        if (prev) {
          activeCourse = prev.courseId;
          isCompletedCourse = true;
          completedInfo = {
            completedAt: prev.completedAt,
            finalPoints: prev.finalPoints || 0,
            finalProgress: 100
          };
        } else if (requestedCourseId) {
          const c = await Course.findById(requestedCourseId);
          if (c) activeCourse = c;
        }
      }
    }

    if (!activeCourse && !isCompletedCourse) {
      activeCourse = await resolveCourseForStudent(profile, requestedCourseId, requestedDomain);
    }

    const activeDomain = (activeCourse?.slug || activeCourse?.domain || profile.domain || 'general').toLowerCase().trim();

    // Keep profile.domain synchronized with the student's assigned course
    if (!isCompletedCourse && activeCourse && profile.domain !== activeDomain) {
      profile.domain = activeDomain;
      await StudentProfile.updateOne({ _id: profile._id }, { $set: { domain: activeDomain } }).catch(() => {});
    }

    const internships = await StudentInternship.find({ studentId: req.user._id })
      .populate('internshipId');

    const hasBatch = Boolean(profile.batchId && profile.batchId.name);

    return res.json({
      success: true,
      data: {
        domain: activeDomain,
        domainLabel: DOMAIN_LABELS[activeDomain] || activeCourse?.title || activeDomain,
        domainCode: DOMAIN_CODES[activeDomain] || '',
        course: activeCourse,
        batch: profile.batchId || null,
        batchName: hasBatch ? profile.batchId.name : null,
        batchCode: hasBatch ? profile.batchId.code : null,
        hasBatch,
        isIndividual: !hasBatch,
        tutor: profile.assignedTutorId,
        studentId: profile.studentId,
        totalXp: profile.totalXp,
        currentLevel: profile.currentLevel,
        isCompletedCourse,
        completedInfo,
        currentEnrolledCourse: profile.enrolledCourseId || activeCourse,
        currentDomain: activeDomain,
        enrolledCourses: (profile.enrolledCourses || []).map(ec => ({
          _id: ec._id,
          courseId: ec.courseId?._id || ec.courseId,
          course: ec.courseId && typeof ec.courseId === 'object' ? ec.courseId : null,
          courseName: ec.courseId?.title || ec.courseName || 'Course',
          domain: ec.domain || ec.courseId?.slug || '',
          tutor: ec.assignedTutorId || profile.assignedTutorId || null,
          tutorName: ec.assignedTutorId?.name || profile.assignedTutorId?.name || 'Assigned Tutor',
          enrolledAt: ec.enrolledAt,
          enrollmentStatus: ec.enrollmentStatus || 'Active',
          courseStatus: ec.courseStatus || 'Not Started',
          progressPercentage: ec.progressPercentage || 0,
          completedModulesCount: ec.completedModulesCount || 0,
          totalModulesCount: ec.totalModulesCount || 0,
          completionDate: ec.completionDate || ec.completedAt || null
        })),
        previousCourses: (profile.previousCourses || []).filter(p => {
          const pId = p.courseId?._id?.toString() || p.courseId?.toString();
          const ecMatch = (profile.enrolledCourses || []).find(ec => (ec.courseId?._id?.toString() || ec.courseId?.toString()) === pId);
          return ecMatch ? ecMatch.courseStatus === 'Completed' : true;
        }),
        internships: internships || []
      }
    });
  } catch (err) {
    console.error('getMyDomain error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// GET /api/domain/analytics
// Returns domain analytics for current or completed course
// ─────────────────────────────────────────────
exports.getDomainAnalytics = async (req, res) => {
  try {
    let profile = await StudentProfile.findOne({ userId: req.user._id })
      .populate('enrolledCourseId')
      .populate('previousCourses.courseId');
    if (!profile) {
      profile = await StudentProfile.create({ userId: req.user._id });
    }

    const requestedDomain = req.query.domain;
    const requestedCourseId = req.query.courseId;

    let isCompleted = false;
    let completedItem = null;
    let activeCourse = profile.enrolledCourseId || null;

    if (requestedDomain || requestedCourseId) {
      const prev = profile.previousCourses?.find(p => {
        const pId = p.courseId?._id?.toString() || p.courseId?.toString();
        if (requestedCourseId && pId === requestedCourseId) return true;
        if (requestedDomain && p.domain === requestedDomain) return true;
        return false;
      });
      if (prev) {
        activeCourse = prev.courseId?._id ? prev.courseId : await Course.findById(prev.courseId);
        isCompleted = true;
        completedItem = prev;
      } else if (requestedCourseId) {
        const c = await Course.findById(requestedCourseId);
        if (c) activeCourse = c;
      }
    }

    if (!activeCourse) {
      activeCourse = await resolveCourseForStudent(profile, requestedCourseId, requestedDomain);
    }

    const domain = (activeCourse?.slug || activeCourse?.domain || profile.domain || 'general').toLowerCase().trim();

    // Strictly resolve modules for this specific course
    const modules = await resolveCourseModules(activeCourse);
    const moduleIds = modules.map(m => m._id);

    // Total domain tasks strictly for this course/modules
    let totalTasks = await DomainTask.countDocuments({
      $or: [
        { moduleId: { $in: moduleIds } },
        ...(activeCourse ? [{ courseId: activeCourse._id }] : [])
      ],
      isActive: true
    });

    // Student's completed tasks strictly for this course/modules
    let completedTasks = await StudentDomainProgress.countDocuments({
      studentId: req.user._id,
      status: 'completed',
      $or: [
        { moduleId: { $in: moduleIds } },
        ...(activeCourse ? [{ courseId: activeCourse._id }] : [])
      ]
    });

    let inProgressTasks = await StudentDomainProgress.countDocuments({
      studentId: req.user._id,
      status: 'in_progress',
      $or: [
        { moduleId: { $in: moduleIds } },
        ...(activeCourse ? [{ courseId: activeCourse._id }] : [])
      ]
    });

    // Total points earned strictly for this course/modules
    let totalPoints = 0;
    const pointsAgg = await StudentDomainProgress.aggregate([
      {
        $match: {
          studentId: req.user._id,
          status: 'completed',
          $or: [
            { moduleId: { $in: moduleIds } },
            ...(activeCourse ? [{ courseId: activeCourse._id }] : [])
          ]
        }
      },
      { $group: { _id: null, total: { $sum: '$pointsEarned' } } }
    ]);
    totalPoints = pointsAgg[0]?.total || 0;

    if (isCompleted) {
      completedTasks = totalTasks;
      totalPoints = Math.max(totalPoints, completedItem?.finalPoints || 0, totalTasks * 10);
      inProgressTasks = 0;
    }

    const statuses = await StudentModuleStatus.find({ studentId: req.user._id });
    const statusMap = {};
    statuses.forEach(s => { if (s.moduleId) statusMap[s.moduleId.toString()] = s.status; });

    const moduleStats = await Promise.all(modules.map(async (mod) => {
      const modTotal = await DomainTask.countDocuments({ moduleId: mod._id, isActive: true });
      let modCompleted = await StudentDomainProgress.countDocuments({
        studentId: req.user._id,
        moduleId: mod._id,
        status: 'completed'
      });
      if (isCompleted) {
        modCompleted = modTotal;
      }
      const defaultStatus = mod.order === 1 ? 'processing' : 'not_started';
      const mStatus = isCompleted ? 'completed' : (statusMap[mod._id.toString()] || defaultStatus);
      return {
        moduleId: mod._id,
        title: mod.title,
        description: mod.description,
        order: mod.order,
        totalTasks: modTotal,
        completedTasks: modCompleted,
        status: mStatus,
        isLocked: mStatus === 'not_started',
        progress: isCompleted ? 100 : (modTotal > 0 ? Math.round((modCompleted / modTotal) * 100) : 0)
      };
    }));

    const totalModulesCount = moduleStats.length;
    const completedModulesCount = isCompleted
      ? totalModulesCount
      : moduleStats.filter((m) => m.status === 'completed').length;
    const syllabusProgress = isCompleted
      ? 100
      : (totalModulesCount > 0
          ? Number(((completedModulesCount / totalModulesCount) * 100).toFixed(2))
          : 0);

    return res.json({
      success: true,
      data: {
        domain,
        domainLabel: DOMAIN_LABELS[domain] || activeCourse?.title || domain,
        course: activeCourse ? { _id: activeCourse._id, title: activeCourse.title, slug: activeCourse.slug, description: activeCourse.description, durationWeeks: activeCourse.durationWeeks } : null,
        totalTasks,
        completedTasks: isCompleted ? totalTasks : completedTasks,
        inProgressTasks: isCompleted ? 0 : inProgressTasks,
        lockedTasks: isCompleted ? 0 : Math.max(0, totalTasks - completedTasks - inProgressTasks),
        totalPoints,
        totalModules: totalModulesCount,
        completedModules: completedModulesCount,
        syllabusProgress,
        overallProgress: syllabusProgress,
        isCompletedCourse: isCompleted,
        completedInfo: completedItem ? {
          completedAt: completedItem.completedAt,
          finalPoints: totalPoints,
          finalProgress: 100
        } : null,
        moduleStats
      }
    });
  } catch (err) {
    console.error('getDomainAnalytics error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// GET /api/domain/modules
// Returns all modules for the current or requested domain course
// ─────────────────────────────────────────────
exports.getModules = async (req, res) => {
  try {
    let profile = await StudentProfile.findOne({ userId: req.user._id })
      .populate('enrolledCourseId')
      .populate('previousCourses.courseId');
    if (!profile) {
      profile = await StudentProfile.create({ userId: req.user._id });
    }

    const requestedDomain = req.query.domain;
    const requestedCourseId = req.query.courseId;

    let activeCourse = profile.enrolledCourseId || null;
    let isCompletedCourse = false;

    if (requestedDomain || requestedCourseId) {
      const prev = profile.previousCourses?.find(p => {
        const pId = p.courseId?._id?.toString() || p.courseId?.toString();
        if (requestedCourseId && pId === requestedCourseId) return true;
        if (requestedDomain && p.domain === requestedDomain) return true;
        return false;
      });
      if (prev) {
        activeCourse = prev.courseId?._id ? prev.courseId : await Course.findById(prev.courseId);
        isCompletedCourse = true;
      } else if (requestedCourseId) {
        const c = await Course.findById(requestedCourseId);
        if (c) activeCourse = c;
      }
    }

    if (!activeCourse) {
      activeCourse = await resolveCourseForStudent(profile, requestedCourseId, requestedDomain);
    }

    const modules = await resolveCourseModules(activeCourse);
    const moduleIds = modules.map(m => m._id);

    const [statuses, domainTasks, completedDomainProgress, modQuestions] = await Promise.all([
      StudentModuleStatus.find({ studentId: req.user._id }).lean(),
      DomainTask.find({ moduleId: { $in: moduleIds }, isActive: true }).select('_id moduleId').lean(),
      StudentDomainProgress.find({ studentId: req.user._id, moduleId: { $in: moduleIds }, status: 'completed' }).select('taskId moduleId').lean(),
      InterviewQuestion.find({
        moduleId: { $in: moduleIds },
        $or: [{ targetFeature: 'MODULE_QUESTIONS' }, { targetFeature: 'MODULE' }, { questionBankType: 'MODULE' }],
        isActive: true
      }).select('_id moduleId').lean()
    ]);

    const modQuestionIds = modQuestions.map(q => q._id);
    const solvedModQuestionIdList = modQuestionIds.length > 0
      ? await InterviewSubmission.distinct('questionId', {
          studentId: req.user._id,
          questionId: { $in: modQuestionIds },
          status: { $in: ['Accepted', 'PASSED'] }
        })
      : [];
    const solvedModQuestionSet = new Set(solvedModQuestionIdList.map(id => id.toString()));

    const dtTotalByMod = {};
    domainTasks.forEach(t => {
      if (!t.moduleId) return;
      const mId = t.moduleId.toString();
      dtTotalByMod[mId] = (dtTotalByMod[mId] || 0) + 1;
    });

    const dtDoneSetByMod = {};
    completedDomainProgress.forEach(p => {
      if (!p.moduleId) return;
      const mId = p.moduleId.toString();
      if (!dtDoneSetByMod[mId]) dtDoneSetByMod[mId] = new Set();
      const taskKey = p.taskId || p.questionId || p._id;
      if (taskKey) dtDoneSetByMod[mId].add(taskKey.toString());
    });

    const mqTotalByMod = {};
    const mqDoneByMod = {};
    modQuestions.forEach(q => {
      if (!q.moduleId) return;
      const mId = q.moduleId.toString();
      mqTotalByMod[mId] = (mqTotalByMod[mId] || 0) + 1;
      if (solvedModQuestionSet.has(q._id.toString())) {
        mqDoneByMod[mId] = (mqDoneByMod[mId] || 0) + 1;
      }
    });

    const statusMap = {};
    statuses.forEach(s => { if (s.moduleId) statusMap[s.moduleId.toString()] = s.status; });

    const modulesWithStatus = modules.map(mod => {
      const m = mod.toObject ? mod.toObject() : { ...mod };
      const mId = mod._id.toString();
      const totalModTasks = (dtTotalByMod[mId] || 0) + (mqTotalByMod[mId] || 0);
      const completedModTasks = isCompletedCourse
        ? totalModTasks
        : ((dtDoneSetByMod[mId]?.size || 0) + (mqDoneByMod[mId] || 0));

      m.totalTasks = totalModTasks;
      m.completedTasks = Math.min(totalModTasks, completedModTasks);
      m.progress = isCompletedCourse
        ? 100
        : (totalModTasks > 0 ? Math.min(100, Math.round((m.completedTasks / totalModTasks) * 100)) : 0);

      if (isCompletedCourse) {
        m.status = 'completed';
        m.isLocked = false;
      } else {
        const defaultStatus = mod.order === 1 ? 'processing' : 'not_started';
        const s = statusMap[mId] || defaultStatus;
        m.status = s;
        m.isLocked = (s === 'not_started');
      }
      return m;
    });

    return res.json({ success: true, data: modulesWithStatus });
  } catch (err) {
    console.error('getModules error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// GET /api/domain/modules/:moduleId/tasks
// Returns tasks for a module with student's progress status
// ─────────────────────────────────────────────
exports.getModuleTasks = async (req, res) => {
  try {
    const { moduleId } = req.params;
    let profile = await StudentProfile.findOne({ userId: req.user._id })
      .populate('previousCourses.courseId');
    if (!profile) {
      return res.status(404).json({ success: false, message: 'Profile not found.' });
    }

    let tasks = await DomainTask.find({ moduleId, isActive: true }).sort({ order: 1 });
    const mod = await Module.findById(moduleId);

    // Enforce authenticated student course assignment isolation
    if (mod && mod.courseId && req.user?.role === 'student') {
      const mCourseId = mod.courseId.toString();
      const assignedIds = [
        profile.courseId?._id?.toString() || profile.courseId?.toString(),
        ...(profile.enrolledCourses || []).map(c => c.courseId?._id?.toString() || c.courseId?.toString() || c.toString()),
        ...(profile.previousCourses || []).map(p => p.courseId?._id?.toString() || p.courseId?.toString())
      ].filter(Boolean);

      if (assignedIds.length > 0 && !assignedIds.includes(mCourseId)) {
        return res.status(403).json({
          success: false,
          message: 'Access denied: this module belongs to another course.'
        });
      }
    }

    const isCompletedCourse = profile.previousCourses?.some(p => {
      const pCourseId = p.courseId?._id?.toString() || p.courseId?.toString();
      const mCourseId = mod?.courseId?.toString();
      return (pCourseId && mCourseId && pCourseId === mCourseId) || (p.domain && mod?.domain && p.domain === mod.domain);
    });

    const modStatusDoc = await StudentModuleStatus.findOne({ studentId: req.user._id, moduleId });
    const modStatus = isCompletedCourse ? 'completed' : (modStatusDoc?.status || (mod?.order === 1 ? 'processing' : 'not_started'));
    const isModuleLocked = (modStatus === 'not_started');

    const progressRecords = await StudentDomainProgress.find({
      studentId: req.user._id,
      moduleId
    });

    const progressMap = {};
    progressRecords.forEach(p => { progressMap[p.taskId?.toString() || p.domainTaskId?.toString()] = p; });

    const tasksWithStatus = tasks.map(task => {
      const progress = progressMap[task._id.toString()];
      let status = 'locked';
      if (isCompletedCourse) {
        status = 'completed';
      } else if (isModuleLocked) {
        status = 'locked';
      } else {
        status = progress?.status || 'available';
      }

      return {
        _id: task._id,
        moduleId: task.moduleId,
        courseId: task.courseId,
        domain: task.domain,
        title: task.title,
        description: task.description,
        instructions: task.instructions || task.description,
        problemStatement: task.problemStatement || task.description,
        inputFormat: task.inputFormat || task.inputDescription || '',
        outputFormat: task.outputFormat || '',
        constraints: task.constraints || 'Standard memory 256MB. Execution <= 2000ms.',
        sampleInput: task.sampleInput || '',
        sampleOutput: task.sampleOutput || '',
        sampleInput2: task.sampleInput2 || '',
        sampleOutput2: task.sampleOutput2 || '',
        expectedOutput: task.expectedOutput || '',
        explanation: task.explanation || '',
        starterCode: task.starterCode || (task.domain === 'python'
          ? `# Write your Python code here\n`
          : task.domain === 'cpp'
          ? `#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your code here\n    return 0;\n}`
          : task.domain === 'react' || task.domain === 'javascript'
          ? `function solution() {\n    // Write your code here\n}`
          : `public class Main {\n    public static void main(String[] args) {\n        // Write your code here\n    }\n}`),
        timeLimit: task.timeLimit || 2000,
        difficulty: task.difficulty || 'Easy',
        points: task.points || 10,
        taskType: task.taskType || 'coding',
        subtitle: task.subtitle || '',
        questionCategory: task.questionCategory || (task.evaluationMethod === 'conceptual' ? 'NON_CODING' : task.evaluationMethod === 'database_query' || task.compiler === 'mongodb' ? 'DATABASE_QUERY' : 'CODING'),
        evaluationMethod: task.evaluationMethod || 'coding',
        executionType: task.executionType || 'COMPILER',
        workspaceType: task.workspaceType || 'CODE_COMPILER',
        questionFormat: task.questionFormat || 'PRACTICAL',
        learningObjective: task.learningObjective || '',
        evaluationCriteria: task.evaluationCriteria || [],
        maxMarks: task.maxMarks || 100,
        verificationMethod: task.verificationMethod || 'automated_compiler',
        designRequirements: task.designRequirements || [],
        expectedDeliverables: task.expectedDeliverables || [],
        requiredFigmaFeatures: task.requiredFigmaFeatures || [],
        designRubric: task.designRubric || [],
        compiler: task.compiler || '',
        technology: task.technology || '',
        practiceDatabase: task.practiceDatabase || null,
        order: task.order,
        isEnabled: !isModuleLocked,
        status,
        submittedCode: progress?.submittedCode || '',
        submittedTextAnswer: progress?.submission?.textAnswer || '',
        submittedFigmaUrl: progress?.submission?.figmaUrl || '',
        submittedScreenshot: progress?.submission?.fileUrl || '',
        creativeDraft: progress?.creativeWorkspace?.draftDocument || null,
        creativeVersion: progress?.creativeWorkspace?.version || 1,
        creativeLastSavedAt: progress?.creativeWorkspace?.lastSavedAt || null,
        creativeHistory: progress?.creativeWorkspace?.history || [],
        testCases: (task.testCases || [])
          .filter(tc => !tc.isHidden)
          .map(tc => ({
            input: tc.input,
            expectedOutput: tc.expectedOutput,
            isHidden: false,
            explanation: tc.explanation || ''
          })),
        progress: progress || (isCompletedCourse ? { status: 'completed' } : null)
      };
    });

    return res.json({
      success: true,
      data: tasksWithStatus,
      moduleStatus: modStatus,
      isLocked: isModuleLocked
    });
  } catch (err) {
    console.error('getModuleTasks error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};


// ─────────────────────────────────────────────
// POST /api/domain/tasks/:taskId/start
// Student starts a task (available → in_progress)
// ─────────────────────────────────────────────
exports.startTask = async (req, res) => {
  try {
    const { taskId } = req.params;
    const task = await DomainTask.findById(taskId);
    if (!task) return res.status(404).json({ success: false, message: 'Task not found.' });

    // Check if parent module is unlocked for this student
    const modStatusDoc = await StudentModuleStatus.findOne({ studentId: req.user._id, moduleId: task.moduleId });
    const modStatus = modStatusDoc?.status || 'not_started';
    if (modStatus === 'not_started') {
      return res.status(403).json({ success: false, message: 'This module is locked by your tutor. Wait for your tutor to start this module.' });
    }

    if (!task.isEnabled) return res.status(403).json({ success: false, message: 'Task is locked. Wait for your tutor to enable it.' });

    let progress = await StudentDomainProgress.findOne({ studentId: req.user._id, domainTaskId: taskId });
    if (!progress) {
      progress = await StudentDomainProgress.create({
        studentId: req.user._id,
        domainTaskId: taskId,
        moduleId: task.moduleId,
        courseId: task.courseId,
        domain: task.domain,
        status: 'in_progress',
        startedAt: new Date()
      });
    } else if (progress.status === 'available') {
      progress.status = 'in_progress';
      progress.startedAt = new Date();
      await progress.save();
    }

    return res.json({ success: true, data: progress });
  } catch (err) {
    console.error('startTask error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// POST /api/domain/tasks/:taskId/run
// Student runs code against visible test cases
// ─────────────────────────────────────────────
exports.runTaskCode = async (req, res) => {
  try {
    const { taskId } = req.params;
    const { code, language, customInput } = req.body;

    const task = await DomainTask.findById(taskId);
    if (!task) return res.status(404).json({ success: false, message: 'Task not found.' });

    const isDatabaseQuery = task.questionCategory === 'DATABASE_QUERY' || task.evaluationMethod === 'database_query' || task.compiler === 'mongodb' || (language || '').toLowerCase() === 'mongodb';
    const isMcqTask = task.taskType === 'mcq' || task.executionType === 'MCQ_QUIZ' || task.evaluationMethod === 'mcq' || (Array.isArray(task.options) && task.options.length === 4);
    const isNonCoding = isMcqTask || task.questionCategory === 'NON_CODING' || task.evaluationMethod === 'conceptual';

    if (isMcqTask) {
      const selectedOption = String(req.body.selectedOption || textAnswer || '').trim().toUpperCase();
      if (!['A', 'B', 'C', 'D'].includes(selectedOption)) {
        return res.status(400).json({
          success: false,
          message: 'Please select one answer option (A, B, C, or D) before submitting.'
        });
      }

      const correctOption = String(task.correctOption || 'A').trim().toUpperCase();
      const isCorrect = selectedOption === correctOption;
      const maxMarks = task.maxMarks || 100;
      const marksObtained = isCorrect ? maxMarks : 0;
      earnedPoints = isCorrect ? (task.points || 10) : 0;
      isCompleted = isCorrect;

      progress.submission = {
        textAnswer: selectedOption,
        submittedAt: new Date()
      };

      evaluation = {
        success: true,
        isMcq: true,
        allPassed: isCorrect,
        isCorrect,
        selectedOption,
        ...(isCorrect ? { correctOption, explanation: task.explanation || '' } : {}),
        passedTests: isCorrect ? 1 : 0,
        totalTests: 1,
        percentage: isCorrect ? 100 : 0,
        marksObtained,
        maxMarks,
        finalStatus: isCorrect ? 'Correct' : 'Incorrect',
        feedback: isCorrect
          ? `Correct! Option ${selectedOption} is right.`
          : 'Incorrect Answer.',
        testResults: []
      };
    } else if (isNonCoding) {
      return res.status(400).json({
        success: false,
        message: 'This is a non-coding conceptual question. Please submit your text answer directly.'
      });
    }

    // STRICT BACKEND SECURITY VALIDATION: Check if student has access to this language
    const langToValidate = isDatabaseQuery ? 'mongodb' : (language || task.domain);
    const isAllowed = isDatabaseQuery ? true : await validateStudentLanguageAccess(req.user, langToValidate);
    if (!isAllowed) {
      return res.status(403).json({
        success: false,
        message: `You are not authorized to run code in ${langToValidate.toUpperCase()}. Please complete the corresponding course domain first.`
      });
    }

    // Check module lock
    const modStatusDoc = await StudentModuleStatus.findOne({ studentId: req.user._id, moduleId: task.moduleId });
    const modStatus = modStatusDoc?.status || 'not_started';
    if (modStatus === 'not_started') {
      return res.status(403).json({ success: false, message: 'This module is locked by your tutor. Wait for your tutor to start this module.' });
    }

    const isCustomInputRun = customInput !== undefined && customInput !== null && String(customInput).trim() !== '';

    let testCasesToRun = [];
    if (isCustomInputRun) {
      testCasesToRun = [{
        input: String(customInput),
        expectedOutput: '',
        isHidden: false,
        isCustom: true
      }];
    } else {
      testCasesToRun = (task.testCases && task.testCases.length > 0)
        ? task.testCases
        : [];

      if (testCasesToRun.length === 0) {
        testCasesToRun = [{
          input: task.sampleInput || '',
          expectedOutput: task.sampleOutput || task.expectedOutput || '',
          isHidden: false
        }];
      }
    }

    let result;
    if (isDatabaseQuery) {
      const { evaluateMongoTestCases } = require('../services/mongoSandbox');
      result = evaluateMongoTestCases({
        query: code,
        practiceDatabase: task.practiceDatabase || {},
        testCases: testCasesToRun
      });
    } else {
      const { evaluatePracticalCode } = require('../services/practicalCodeRunner');
      result = await evaluatePracticalCode({
        code,
        language: language || task.domain,
        domain: task.domain,
        testCases: testCasesToRun
      });
    }

    // Save student's active code and test results in progress (skip overwriting lastRunResults on custom input runs)
    const updateSet = {
      submittedCode: code,
      language: language || task.domain
    };
    if (!isCustomInputRun) {
      updateSet.lastRunResults = result.testResults || [];
    }

    await StudentDomainProgress.findOneAndUpdate(
      { studentId: req.user._id, domainTaskId: taskId },
      {
        $set: updateSet,
        $setOnInsert: {
          studentId: req.user._id,
          domainTaskId: taskId,
          moduleId: task.moduleId,
          courseId: task.courseId,
          domain: task.domain,
          status: 'in_progress',
          startedAt: new Date()
        }
      },
      { upsert: true }
    );

    return res.json({
      success: true,
      ...result
    });
  } catch (err) {
    console.error('runTaskCode error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// POST /api/domain/tasks/:taskId/submit
// Student submits practical code solution
// ─────────────────────────────────────────────
exports.submitTask = async (req, res) => {
  try {
    const { taskId } = req.params;
    const { code, language, textAnswer, figmaUrl, githubUrl, fileUrl, studioDocument } = req.body;

    const task = await DomainTask.findById(taskId);
    if (!task) return res.status(404).json({ success: false, message: 'Task not found.' });

    const isDatabaseQuery = task.questionCategory === 'DATABASE_QUERY' || task.evaluationMethod === 'database_query' || task.compiler === 'mongodb' || (language || '').toLowerCase() === 'mongodb';
    const isMcqTask = task.taskType === 'mcq' || task.executionType === 'MCQ_QUIZ' || task.evaluationMethod === 'mcq' || (Array.isArray(task.options) && task.options.length === 4);
    const isNonCoding = isMcqTask || task.questionCategory === 'NON_CODING' || task.evaluationMethod === 'conceptual';

    // STRICT BACKEND SECURITY VALIDATION: Check if student has access to this language
    const langToValidate = isDatabaseQuery ? 'mongodb' : (isNonCoding ? 'conceptual' : (language || task.domain));
    const isAllowed = (isDatabaseQuery || isNonCoding) ? true : await validateStudentLanguageAccess(req.user, langToValidate);
    if (!isAllowed) {
      return res.status(403).json({
        success: false,
        message: `You are not authorized to submit code in ${langToValidate.toUpperCase()}. Please complete the corresponding course domain first.`
      });
    }

    // Check module lock
    const modStatusDoc = await StudentModuleStatus.findOne({ studentId: req.user._id, moduleId: task.moduleId });
    const modStatus = modStatusDoc?.status || 'not_started';
    if (modStatus === 'not_started') {
      return res.status(403).json({ success: false, message: 'This module is locked by your tutor.' });
    }

    let progress = await StudentDomainProgress.findOne({ studentId: req.user._id, domainTaskId: taskId });
    if (!progress) {
      progress = new StudentDomainProgress({
        studentId: req.user._id,
        domainTaskId: taskId,
        moduleId: task.moduleId,
        courseId: task.courseId,
        domain: task.domain,
        status: 'in_progress'
      });
    }

    progress.attemptCount = (progress.attemptCount || 0) + 1;

    let evaluation = null;
    let earnedPoints = 0;
    let isCompleted = false;

    if (isMcqTask) {
      const selectedOption = String(req.body.selectedOption || textAnswer || '').trim().toUpperCase();
      if (!['A', 'B', 'C', 'D'].includes(selectedOption)) {
        return res.status(400).json({
          success: false,
          message: 'Please select one answer option (A, B, C, or D) before submitting.'
        });
      }

      const correctOption = String(task.correctOption || 'A').trim().toUpperCase();
      const isCorrect = selectedOption === correctOption;
      const maxMarks = task.maxMarks || 100;
      const marksObtained = isCorrect ? maxMarks : 0;
      earnedPoints = isCorrect ? (task.points || 10) : 0;
      isCompleted = isCorrect;

      progress.submission = {
        textAnswer: selectedOption,
        submittedAt: new Date()
      };

      evaluation = {
        success: true,
        isMcq: true,
        allPassed: isCorrect,
        isCorrect,
        selectedOption,
        ...(isCorrect ? { correctOption, explanation: task.explanation || '' } : {}),
        passedTests: isCorrect ? 1 : 0,
        totalTests: 1,
        percentage: isCorrect ? 100 : 0,
        marksObtained,
        maxMarks,
        finalStatus: isCorrect ? 'Correct' : 'Incorrect',
        feedback: isCorrect
          ? `Correct! Option ${selectedOption} is right.`
          : 'Incorrect Answer.',
        testResults: []
      };
    } else if (isNonCoding) {
      const answerStr = String(textAnswer || code || '').trim();
      const hasExternalLink = Boolean(figmaUrl && String(figmaUrl).trim().length > 8);
      const hasAttachment = Boolean(fileUrl && String(fileUrl).trim().length > 0);
      const studioElementCount = Array.isArray(studioDocument?.pages)
        ? studioDocument.pages.reduce((sum, p) => sum + (Array.isArray(p.elements) ? p.elements.length : 0), 0)
        : 0;
      const studioSectionCount = Array.isArray(studioDocument?.sections)
        ? studioDocument.sections.filter(s => s?.content && s.content.trim().length > 5).length
        : 0;

      if ((!answerStr || answerStr.length < 10) && !hasExternalLink && !hasAttachment && studioElementCount < 1 && studioSectionCount < 1) {
        return res.status(400).json({
          success: false,
          message: 'Please add workspace elements/sections in SQ Creative Studio, write a rationale (10+ chars), or attach a project link/file before submitting.'
        });
      }

      const { evaluateCreativeSubmission } = require('../services/creativeStudioEngine');
      const studioEval = evaluateCreativeSubmission({
        task,
        studioDocument,
        textAnswer: answerStr,
        externalUrl: figmaUrl,
        attachmentUrl: fileUrl
      });

      const nextVer = (progress.creativeWorkspace?.version || 0) + 1;
      const existingHistory = Array.isArray(progress.creativeWorkspace?.history) ? progress.creativeWorkspace.history : [];
      progress.creativeWorkspace = {
        workspaceType: task.workspaceType || task.executionType || 'SQ_CREATIVE_STUDIO',
        draftDocument: studioDocument || progress.creativeWorkspace?.draftDocument || null,
        lastSavedAt: new Date(),
        version: nextVer,
        history: [
          ...existingHistory.slice(-14),
          {
            version: nextVer,
            workspaceType: task.workspaceType || task.executionType || 'SQ_CREATIVE_STUDIO',
            documentSnapshot: studioDocument || null,
            textAnswer: answerStr,
            externalUrl: figmaUrl || '',
            attachmentUrl: fileUrl || '',
            evaluation: studioEval,
            savedAt: new Date()
          }
        ]
      };
      progress.submission = {
        textAnswer: answerStr,
        fileUrl: fileUrl || '',
        githubUrl: githubUrl || '',
        figmaUrl: figmaUrl || '',
        submittedAt: new Date()
      };

      evaluation = {
        success: true,
        allPassed: studioEval.passed,
        passedTests: studioEval.passed ? 1 : 0,
        totalTests: 1,
        percentage: studioEval.percentage,
        marksObtained: studioEval.marksObtained,
        maxMarks: studioEval.maxMarks,
        criterionMarks: studioEval.criterionMarks,
        completedRequirements: studioEval.completedRequirements,
        missingRequirements: studioEval.missingRequirements,
        improvementSuggestions: studioEval.improvementSuggestions,
        finalStatus: studioEval.finalStatus,
        feedback: studioEval.feedback,
        testResults: []
      };
      if (studioEval.passed) {
        isCompleted = true;
        earnedPoints = Math.max(1, Math.round(((task.points || 10) * studioEval.percentage) / 100));
      }
    } else if (isDatabaseQuery && code && typeof code === 'string') {
      const allTestCases = (task.testCases && task.testCases.length > 0)
        ? task.testCases
        : [{ input: '', expectedOutput: task.sampleOutput || task.expectedOutput || '', isHidden: false }];
      const { evaluateMongoTestCases } = require('../services/mongoSandbox');
      evaluation = evaluateMongoTestCases({
        query: code,
        practiceDatabase: task.practiceDatabase || {},
        testCases: allTestCases
      });
      progress.submittedCode = code;
      progress.language = 'mongodb';
      progress.testCasesPassed = evaluation.passedTests;
      progress.totalTestCases = evaluation.totalTests;
      if (evaluation.allPassed) {
        isCompleted = true;
        earnedPoints = task.points;
      }
    } else if (code && typeof code === 'string') {
      const allTestCases = (task.testCases && task.testCases.length > 0)
        ? task.testCases
        : [{ input: task.sampleInput || '', expectedOutput: task.sampleOutput || task.expectedOutput || '', isHidden: false }];

      const { evaluatePracticalCode } = require('../services/practicalCodeRunner');
      evaluation = await evaluatePracticalCode({
        code,
        language: language || task.domain,
        domain: task.domain,
        testCases: allTestCases
      });

      progress.submittedCode = code;
      progress.language = language || task.domain;
      progress.testCasesPassed = evaluation.passedTests;
      progress.totalTestCases = evaluation.totalTests;

      if (evaluation.allPassed) {
        isCompleted = true;
        earnedPoints = task.points;
      }
    } else {
      isCompleted = true;
      earnedPoints = task.points;
    }

    const wasAlreadyCompleted = progress.status === 'completed';
    let xpResult = null;
    let actualXpAwarded = 0;

    if (isCompleted) {
      progress.status = 'completed';
      progress.completedAt = progress.completedAt || new Date();
      progress.pointsEarned = earnedPoints;
      if (!wasAlreadyCompleted && earnedPoints > 0) {
        xpResult = await awardQuestionXpIdempotent({
          studentUserId: req.user._id,
          questionId: task._id,
          feature: 'DOMAIN_TASK',
          amount: earnedPoints,
          reason: 'challenge_solved',
          referenceId: task._id,
          referenceModel: 'DomainTask',
          description: `Completed Domain Task: ${task.title || task._id}`
        });
        actualXpAwarded = xpResult?.xpAwarded || 0;
      }
    } else {
      progress.status = 'in_progress';
    }

    const latestProfile = xpResult && xpResult.totalXp !== undefined
      ? { totalXp: xpResult.totalXp, currentLevel: xpResult.level }
      : await StudentProfile.findOne({ userId: req.user._id }).select('totalXp currentLevel').lean();
    const alreadyCompleted = Boolean(isCompleted && (wasAlreadyCompleted || xpResult?.alreadyCompleted));

    progress.submission = {
      textAnswer: textAnswer || '',
      figmaUrl: figmaUrl || '',
      githubUrl: githubUrl || '',
      fileUrl: fileUrl || '',
      submittedAt: new Date()
    };

    if (!progress.submissions) progress.submissions = [];
    progress.attemptCount = (progress.attemptCount || progress.submissions.length || 0) + 1;
    progress.submissions.push({
      code: code || '',
      language: language || task.domain,
      score: earnedPoints,
      testCasesPassed: evaluation ? evaluation.passedTests : 0,
      totalTestCases: evaluation ? evaluation.totalTests : 0,
      status: isCompleted ? 'passed' : 'failed',
      submittedAt: new Date(),
      testResults: evaluation?.testResults || []
    });

    await progress.save();

    return res.json({
      success: true,
      message: isCompleted
        ? (alreadyCompleted ? 'Already completed! Solution verified.' : 'Challenge passed! Full points awarded.')
        : 'Some test cases failed. Please review your logic and try again.',
      xpAwarded: actualXpAwarded,
      alreadyCompleted,
      totalXp: latestProfile?.totalXp ?? 0,
      level: latestProfile?.currentLevel ?? null,
      data: {
        status: progress.status,
        pointsEarned: progress.pointsEarned,
        xpAwarded: actualXpAwarded,
        alreadyCompleted,
        totalXp: latestProfile?.totalXp ?? 0,
        level: latestProfile?.currentLevel ?? null,
        allPassed: isCompleted,
        attemptCount: progress.attemptCount,
        evaluation
      }
    });
  } catch (err) {
    console.error('submitTask error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// GET /api/domain/modules/:moduleId/questions
// Dedicated Module Practice Questions
// ─────────────────────────────────────────────
exports.getTaskById = async (req, res) => {
  try {
    const { taskId } = req.params;
    const task = await DomainTask.findById(taskId).lean();
    if (!task) {
      return res.status(404).json({ success: false, message: 'Assignment not found.' });
    }

    const mod = task.moduleId ? await Module.findById(task.moduleId).lean() : null;
    const profile = await StudentProfile.findOne({ userId: req.user._id }).lean();

    if (task.courseId && req.user?.role === 'student' && profile) {
      const mCourseId = String(task.courseId);
      const assignedIds = [
        profile.courseId?._id?.toString() || profile.courseId?.toString(),
        ...(profile.enrolledCourses || []).map(c => c.courseId?._id?.toString() || c.courseId?.toString() || c.toString()),
        ...(profile.previousCourses || []).map(p => p.courseId?._id?.toString() || p.courseId?.toString())
      ].filter(Boolean);
      if (assignedIds.length > 0 && !assignedIds.includes(mCourseId)) {
        return res.status(403).json({ success: false, message: 'Access denied: this assignment belongs to another course.' });
      }
    }

    const progress = await StudentDomainProgress.findOne({ studentId: req.user._id, domainTaskId: taskId }).lean();
    const modStatusDoc = task.moduleId ? await StudentModuleStatus.findOne({ studentId: req.user._id, moduleId: task.moduleId }).lean() : null;
    const isLocked = modStatusDoc?.status === 'not_started';

    return res.json({
      success: true,
      data: {
        ...task,
        moduleTitle: mod?.title || 'Module',
        isLocked,
        status: isLocked ? 'locked' : (progress?.status || 'available'),
        submittedTextAnswer: progress?.submission?.textAnswer || '',
        submittedScreenshot: progress?.submission?.fileUrl || '',
        creativeDraft: progress?.creativeWorkspace?.draftDocument || null,
        creativeVersion: progress?.creativeWorkspace?.version || 1,
        creativeLastSavedAt: progress?.creativeWorkspace?.lastSavedAt || null,
        creativeHistory: progress?.creativeWorkspace?.history || []
      }
    });
  } catch (err) {
    console.error('getTaskById error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.saveCreativeDraft = async (req, res) => {
  try {
    const { taskId } = req.params;
    const { studioDocument, textAnswer, figmaUrl, fileUrl } = req.body;

    const task = await DomainTask.findById(taskId);
    if (!task) return res.status(404).json({ success: false, message: 'Task not found.' });

    let progress = await StudentDomainProgress.findOne({ studentId: req.user._id, domainTaskId: taskId });
    if (!progress) {
      progress = new StudentDomainProgress({
        studentId: req.user._id,
        domainTaskId: taskId,
        moduleId: task.moduleId,
        courseId: task.courseId,
        domain: task.domain,
        status: 'in_progress'
      });
    }

    const nextVer = (progress.creativeWorkspace?.version || 0) + 1;
    const existingHistory = Array.isArray(progress.creativeWorkspace?.history) ? progress.creativeWorkspace.history : [];
    const now = new Date();

    progress.creativeWorkspace = {
      workspaceType: task.workspaceType || task.executionType || 'SQ_CREATIVE_STUDIO',
      draftDocument: studioDocument || null,
      lastSavedAt: now,
      version: nextVer,
      history: [
        ...existingHistory.slice(-14),
        {
          version: nextVer,
          workspaceType: task.workspaceType || task.executionType || 'SQ_CREATIVE_STUDIO',
          documentSnapshot: studioDocument || null,
          textAnswer: String(textAnswer || ''),
          externalUrl: String(figmaUrl || ''),
          attachmentUrl: String(fileUrl || ''),
          savedAt: now
        }
      ]
    };

    if (textAnswer !== undefined || figmaUrl !== undefined || fileUrl !== undefined) {
      progress.submission = {
        ...(progress.submission || {}),
        textAnswer: textAnswer !== undefined ? String(textAnswer) : (progress.submission?.textAnswer || ''),
        figmaUrl: figmaUrl !== undefined ? String(figmaUrl) : (progress.submission?.figmaUrl || ''),
        fileUrl: fileUrl !== undefined ? String(fileUrl) : (progress.submission?.fileUrl || '')
      };
    }

    await progress.save();
    return res.json({
      success: true,
      message: 'Draft saved to SQ Creative Studio.',
      data: {
        version: nextVer,
        lastSavedAt: now,
        history: progress.creativeWorkspace.history
      }
    });
  } catch (err) {
    console.error('saveCreativeDraft error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.getModuleQuestions = async (req, res) => {
  try {
    const { moduleId } = req.params;
    const mod = await Module.findById(moduleId);
    if (!mod) {
      return res.status(404).json({ success: false, message: 'Module not found.' });
    }

    const questions = await InterviewQuestion.find({
      moduleId: mod._id,
      $or: [
        { targetFeature: 'MODULE_QUESTIONS' },
        { targetFeature: 'MODULE' },
        { questionBankType: 'MODULE' }
      ],
      isActive: true
    }).sort({ questionNumber: 1 });

    const studentId = req.user._id;

    // Fetch test cases for these questions (visible only)
    const qIds = questions.map(q => q._id);
    const visibleCases = await InterviewTestCase.find({
      questionId: { $in: qIds },
      isHidden: false
    }).select('questionId input expectedOutput explanation');

    const casesMap = {};
    visibleCases.forEach(tc => {
      const qId = tc.questionId.toString();
      if (!casesMap[qId]) casesMap[qId] = [];
      casesMap[qId].push(tc);
    });

    // Check solved status
    const submissions = await InterviewSubmission.find({
      studentId,
      questionId: { $in: qIds }
    }).sort({ createdAt: -1 });

    const submissionMap = {};
    submissions.forEach(sub => {
      const qId = sub.questionId.toString();
      if (!submissionMap[qId]) {
        submissionMap[qId] = sub;
      }
    });

    const enriched = questions.map(q => {
      const lastSub = submissionMap[q._id.toString()];
      const isSolved = lastSub && (lastSub.status === 'Accepted' || lastSub.status === 'PASSED');
      return {
        _id: q._id,
        questionNumber: q.questionNumber,
        title: q.title,
        domain: q.domain,
        topic: q.topic,
        difficulty: q.difficulty,
        questionType: q.questionType || 'coding',
        problemStatement: q.problemStatement,
        inputFormat: q.inputFormat,
        outputFormat: q.outputFormat,
        constraints: q.constraints,
        examples: q.examples || [],
        starterCode: q.starterCode || {},
        hints: q.hints || [],
        xp: q.xp || 20,
        isSolved: !!isSolved,
        lastVerdict: lastSub ? lastSub.status : null,
        visibleTestCases: casesMap[q._id.toString()] || []
      };
    });

    return res.json({
      success: true,
      module: {
        _id: mod._id,
        title: mod.title,
        order: mod.order,
        domain: mod.domain,
        courseId: mod.courseId
      },
      questions: enriched
    });
  } catch (err) {
    console.error('getModuleQuestions error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// POST /api/domain/questions/:questionId/run
// Run Module Question against visible test cases
// ─────────────────────────────────────────────
exports.runModuleQuestionCode = async (req, res) => {
  try {
    const { questionId } = req.params;
    const { code, language, customInput } = req.body;

    const question = await InterviewQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found.' });
    }

    let testCasesToRun = [];
    if (customInput !== undefined && customInput !== null && customInput.trim() !== '') {
      testCasesToRun = [{
        input: customInput.trim(),
        expectedOutput: '',
        isHidden: false
      }];
    } else {
      testCasesToRun = await InterviewTestCase.find({
        questionId: question._id,
        isHidden: false
      }).select('input expectedOutput');
    }

    const runResult = await evaluateCode({
      language: language || 'javascript',
      code,
      testCases: testCasesToRun,
      isSubmit: false
    });

    return res.json({
      success: true,
      data: runResult
    });
  } catch (err) {
    console.error('runModuleQuestionCode error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────
// POST /api/domain/questions/:questionId/submit
// Submit Module Question (Coding or Conceptual)
// ─────────────────────────────────────────────
exports.submitModuleQuestion = async (req, res) => {
  try {
    const { questionId } = req.params;
    const { code, answer, language } = req.body;
    const studentId = req.user._id;

    const question = await InterviewQuestion.findById(questionId);
    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found.' });
    }

    const isCoding = (question.questionType || 'coding') === 'coding';
    let verdict = 'Wrong Answer';
    let allPassed = false;
    let evalResult = null;
    let xpAwarded = 0;

    if (isCoding) {
      const allTestCases = await InterviewTestCase.find({ questionId: question._id });
      evalResult = await evaluateCode({
        code: code || '',
        language: language || 'javascript',
        testCases: allTestCases,
        isSubmit: true
      });

      allPassed = evalResult.allPassed;
      verdict = evalResult.verdict || (allPassed ? 'Accepted' : 'Wrong Answer');
    } else {
      // Conceptual / Scenario question rubric evaluation
      const userText = (answer || code || '').trim();
      const minWords = 10;
      const wordCount = userText.split(/\s+/).filter(Boolean).length;

      if (wordCount >= minWords) {
        allPassed = true;
        verdict = 'Accepted';
      } else {
        allPassed = false;
        verdict = 'Needs Improvement';
      }

      evalResult = {
        allPassed,
        verdict,
        status: allPassed ? 'SUCCESS' : 'FAILED',
        passedTests: allPassed ? 1 : 0,
        totalTests: 1,
        executionTimeMs: 0,
        testResults: [
          {
            caseNumber: 1,
            passed: allPassed,
            status: allPassed ? 'PASSED' : 'FAILED',
            error: allPassed ? null : `Answer too brief (${wordCount} words). Minimum ${minWords} words required.`
          }
        ]
      };
    }

    let xpResult = null;
    let alreadySolvedBefore = false;

    if (allPassed) {
      const alreadySolved = await InterviewSubmission.findOne({
        studentId,
        questionId: question._id,
        status: { $in: ['Accepted', 'PASSED'] }
      });
      alreadySolvedBefore = Boolean(alreadySolved);

      if (!alreadySolved) {
        const plannedXp = question.xp || 20;
        const featureName = question.targetFeature || 'MODULE_QUESTIONS';
        const reasonMap = {
          DAILY_CHALLENGE: 'daily_challenge_solved',
          MOCK_INTERVIEW: 'mock_interview_solved',
          INTERVIEW_ARENA: 'interview_arena_solved',
          MODULE_QUESTIONS: 'module_question_solved'
        };
        xpResult = await awardQuestionXpIdempotent({
          studentUserId: studentId,
          questionId: question._id,
          feature: featureName,
          amount: plannedXp,
          reason: reasonMap[featureName] || 'module_question_solved',
          referenceId: question._id,
          referenceModel: 'InterviewQuestion',
          description: `Solved Module Practice Q${question.questionNumber}: ${question.title}`
        });
        xpAwarded = xpResult?.xpAwarded || 0;
      }
    }

    const latestProfile = xpResult && xpResult.totalXp !== undefined
      ? { totalXp: xpResult.totalXp, currentLevel: xpResult.level }
      : await StudentProfile.findOne({ userId: studentId }).select('totalXp currentLevel').lean();
    const alreadyCompleted = Boolean(allPassed && (alreadySolvedBefore || xpResult?.alreadyCompleted));

    const allowedLang = ['javascript', 'python', 'java'].includes((language || '').toLowerCase())
      ? (language || '').toLowerCase()
      : 'javascript';
    const submissionStatus = allPassed ? 'PASSED' : 'FAILED';

    const submission = await InterviewSubmission.create({
      studentId,
      questionId: question._id,
      questionNumber: question.questionNumber,
      language: allowedLang,
      code: (isCoding ? (code || '') : (answer || code || '')) || '// submitted',
      status: submissionStatus,
      passedTests: evalResult ? evalResult.passedTests : 0,
      totalTests: evalResult ? evalResult.totalTests : 0,
      testResults: evalResult ? evalResult.testResults : [],
      executionTimeMs: evalResult ? evalResult.executionTimeMs : 0,
      xpAwarded
    });

    const safeResults = evalResult && evalResult.testResults ? evalResult.testResults.map(tr => ({
      caseNumber: tr.caseNumber,
      passed: tr.passed,
      isHidden: tr.isHidden,
      input: tr.isHidden ? '[Hidden Test Case]' : tr.input,
      expected: tr.isHidden ? '[Hidden]' : tr.expected,
      actual: tr.isHidden ? (tr.passed ? '[Passed]' : '[Failed]') : tr.actual,
      error: tr.error
    })) : [];

    return res.json({
      success: true,
      verdict,
      allPassed,
      xpAwarded,
      alreadyCompleted,
      totalXp: latestProfile?.totalXp ?? 0,
      level: latestProfile?.currentLevel ?? null,
      data: {
        submissionId: submission._id,
        status: verdict,
        allPassed,
        xpAwarded,
        alreadyCompleted,
        totalXp: latestProfile?.totalXp ?? 0,
        level: latestProfile?.currentLevel ?? null,
        passedTests: evalResult ? evalResult.passedTests : 0,
        totalTests: evalResult ? evalResult.totalTests : 0,
        executionTimeMs: evalResult ? evalResult.executionTimeMs : 0,
        testResults: safeResults
      }
    });
  } catch (err) {
    console.error('submitModuleQuestion error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

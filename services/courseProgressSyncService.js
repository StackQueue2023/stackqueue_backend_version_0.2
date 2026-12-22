const StudentProfile = require('../models/StudentProfile');
const StudentModuleStatus = require('../models/StudentModuleStatus');
const Course = require('../models/Course');
const Module = require('../models/Module');

/**
 * Compute a student's verified module completion and course status
 * for a single course strictly from Module + StudentModuleStatus records.
 */
async function computeCourseModuleProgress(
  studentUserId,
  courseId,
  existingCompletionDate = null,
  existingStatus = null,
  tutorConfirmedCompleted = false
) {
  if (!studentUserId || !courseId) {
    return {
      totalModulesCount: 0,
      completedModulesCount: 0,
      processingModulesCount: 0,
      progressPercentage: 0,
      allModulesCompleted: false,
      courseStatus: 'Not Started',
      completionDate: null
    };
  }

  const modules = await Module.find({
    courseId,
    isArchived: { $ne: true }
  }).select('_id').lean();

  const moduleIds = modules.map(m => m._id);
  const totalModulesCount = moduleIds.length;

  let statuses = [];
  if (moduleIds.length > 0) {
    statuses = await StudentModuleStatus.find({
      studentId: studentUserId,
      $or: [
        { moduleId: { $in: moduleIds } },
        { courseId }
      ]
    }).select('moduleId status updatedAt').lean();
  }

  const statusByModuleId = new Map();
  for (const s of statuses) {
    if (s.moduleId) statusByModuleId.set(String(s.moduleId), s);
  }

  let completedModulesCount = 0;
  let processingModulesCount = 0;
  let latestCompletedAt = null;

  for (const mId of moduleIds) {
    const rec = statusByModuleId.get(String(mId));
    if (!rec) continue;
    if (rec.status === 'completed') {
      completedModulesCount += 1;
      if (rec.updatedAt && (!latestCompletedAt || new Date(rec.updatedAt) > latestCompletedAt)) {
        latestCompletedAt = new Date(rec.updatedAt);
      }
    } else if (rec.status === 'processing') {
      processingModulesCount += 1;
    }
  }

  const progressPercentage = totalModulesCount > 0
    ? Math.round((completedModulesCount / totalModulesCount) * 100)
    : 0;

  const allModulesCompleted = totalModulesCount > 0 && completedModulesCount >= totalModulesCount;
  const isTutorConfirmed = Boolean(
    tutorConfirmedCompleted ||
    existingStatus === 'Completed' ||
    existingStatus === 'Course Completed'
  );

  let courseStatus = 'Not Started';
  if (existingStatus === 'Discontinued' || existingStatus === 'Course Discontinued') {
    courseStatus = 'Discontinued';
  } else if (isTutorConfirmed) {
    courseStatus = 'Completed';
  } else if (completedModulesCount > 0 || processingModulesCount > 0) {
    // Even if all modules are completed, remain 'In Progress' until tutor explicitly confirms completion
    courseStatus = 'In Progress';
  }

  const completionDate = courseStatus === 'Completed'
    ? (existingCompletionDate || latestCompletedAt || new Date())
    : null;

  return {
    totalModulesCount,
    completedModulesCount,
    processingModulesCount,
    progressPercentage,
    allModulesCompleted,
    courseStatus,
    completionDate
  };
}

/**
 * Normalize and synchronize a student's enrolledCourses and previousCourses
 * against verified tutor module completion records in StudentModuleStatus.
 */
async function syncStudentCourseProgress(studentUserId, targetCourseId = null) {
  if (!studentUserId) return null;

  const profile = await StudentProfile.findOne({ userId: studentUserId });
  if (!profile) return null;

  if (!Array.isArray(profile.enrolledCourses)) {
    profile.enrolledCourses = [];
  }

  const byCourseId = new Map();
  for (const entry of profile.enrolledCourses) {
    if (entry?.courseId) {
      byCourseId.set(String(entry.courseId), entry);
    }
  }

  // Ensure primary enrolledCourseId is represented in enrolledCourses
  if (profile.enrolledCourseId) {
    const primaryId = String(profile.enrolledCourseId);
    if (!byCourseId.has(primaryId)) {
      const entry = {
        courseId: profile.enrolledCourseId,
        courseName: '',
        domain: profile.domain || '',
        assignedTutorId: profile.assignedTutorId || null,
        batchId: profile.batchId || null,
        enrolledAt: profile.createdAt || new Date(),
        enrollmentStatus: profile.enrollmentStatus || 'Active',
        courseStatus: 'Not Started',
        progressPercentage: 0,
        completedModulesCount: 0,
        totalModulesCount: 0,
        completionDate: null,
        completedAt: null
      };
      profile.enrolledCourses.push(entry);
      byCourseId.set(primaryId, profile.enrolledCourses[profile.enrolledCourses.length - 1]);
    }
  }

  // Migrate any courses from previousCourses into enrolledCourses so no course is lost or falsely marked completed
  if (Array.isArray(profile.previousCourses) && profile.previousCourses.length > 0) {
    for (const prev of profile.previousCourses) {
      if (!prev?.courseId) continue;
      const cid = String(prev.courseId);
      if (!byCourseId.has(cid)) {
        profile.enrolledCourses.push({
          courseId: prev.courseId,
          courseName: '',
          domain: prev.domain || '',
          assignedTutorId: profile.assignedTutorId || null,
          batchId: profile.batchId || null,
          enrolledAt: profile.createdAt || new Date(),
          enrollmentStatus: 'Active',
          courseStatus: 'Not Started',
          progressPercentage: 0,
          completedModulesCount: 0,
          totalModulesCount: 0,
          completionDate: null,
          completedAt: null
        });
        byCourseId.set(cid, profile.enrolledCourses[profile.enrolledCourses.length - 1]);
      }
    }
  }

  // Fetch course metadata for all enrolled courses
  const allCourseIds = Array.from(byCourseId.keys());
  const courses = allCourseIds.length > 0
    ? await Course.find({ _id: { $in: allCourseIds } }).select('_id title slug domain').lean()
    : [];
  const courseMap = new Map(courses.map(c => [String(c._id), c]));

  const targetIdStr = targetCourseId ? String(targetCourseId) : null;
  const verifiedCompletedCourses = [];

  for (const entry of profile.enrolledCourses) {
    if (!entry?.courseId) continue;
    const cid = String(entry.courseId);
    const courseDoc = courseMap.get(cid);

    if (courseDoc) {
      entry.courseName = courseDoc.title || entry.courseName || '';
      if (!entry.domain) {
        entry.domain = (courseDoc.slug || courseDoc.domain || '').toLowerCase().trim();
      }
    }

    if (!targetIdStr || cid === targetIdStr) {
      const stats = await computeCourseModuleProgress(
        studentUserId,
        entry.courseId,
        entry.completionDate || entry.completedAt,
        entry.enrollmentStatus === 'Course Discontinued' || entry.enrollmentStatus === 'Discontinued'
          ? 'Discontinued'
          : entry.courseStatus,
        Boolean(entry.tutorConfirmedCompleted)
      );
      entry.totalModulesCount = stats.totalModulesCount;
      entry.completedModulesCount = stats.completedModulesCount;
      entry.progressPercentage = stats.progressPercentage;
      entry.courseStatus = stats.courseStatus;
      entry.completionDate = stats.completionDate;
      entry.completedAt = stats.completionDate;

      if (stats.courseStatus === 'Discontinued') {
        entry.enrollmentStatus = 'Course Discontinued';
      } else if (stats.courseStatus === 'Completed') {
        entry.enrollmentStatus = 'Completed';
      } else {
        entry.enrollmentStatus = 'Active';
      }
    }

    if (entry.courseStatus === 'Completed') {
      verifiedCompletedCourses.push({
        courseId: entry.courseId,
        domain: entry.domain || (courseDoc?.slug || courseDoc?.domain || '').toLowerCase().trim(),
        completedAt: entry.completionDate || entry.completedAt || new Date(),
        finalPoints: 0,
        finalProgress: 100
      });
    }
  }

  // Keep previousCourses strictly synchronized with genuinely completed courses only
  profile.previousCourses = verifiedCompletedCourses;

  // Keep top-level enrollmentStatus accurate for the primary enrolledCourseId
  if (profile.enrolledCourseId) {
    const primaryEntry = byCourseId.get(String(profile.enrolledCourseId));
    if (primaryEntry && profile.enrollmentStatus !== 'Course Discontinued' && profile.enrollmentStatus !== 'Discontinued') {
      profile.enrollmentStatus = primaryEntry.courseStatus === 'Completed' ? 'Completed' : 'Active';
    }
  }

  await profile.save();
  return profile;
}

module.exports = {
  computeCourseModuleProgress,
  syncStudentCourseProgress
};

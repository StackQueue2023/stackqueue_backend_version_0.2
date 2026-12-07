const StudentProfile = require('../models/StudentProfile');
const StudentBadge = require('../models/StudentBadge');
const InternshipStudent = require('../models/InternshipStudent');
const CollegeTrainingEnrollment = require('../models/CollegeTrainingEnrollment');
const User = require('../models/User');
require('../models/Batch');
require('../models/College');
require('../models/Course');

// GET /api/leaderboard
// Strictly isolates Leaderboard by student track:
//   - Course (LMS) students see ONLY Course (LMS) students' XP
//   - Internship students see ONLY Internship students' XP
//   - College Training batch students see ONLY their College Training batch students' XP
exports.getLeaderboard = async (req, res) => {
  try {
    const { type = 'global', batchId, courseId, track } = req.query;
    const reqUser = req.user;
    const isAdminOrTutor = reqUser && (reqUser.role === 'admin' || reqUser.role === 'tutor');

    // Determine caller's active track
    let callerTrack = 'LMS';
    let callerProfile = null;
    let callerInternship = null;
    let callerCollegeEnr = null;

    if (reqUser && !isAdminOrTutor) {
      [callerProfile, callerInternship, callerCollegeEnr] = await Promise.all([
        StudentProfile.findOne({ userId: reqUser._id }).lean(),
        InternshipStudent.findOne({ userId: reqUser._id }).lean(),
        CollegeTrainingEnrollment.findOne({ studentId: reqUser._id, status: { $ne: 'CANCELLED' } }).lean()
      ]);

      const uType = reqUser.studentType;
      const hasLmsCourse = Boolean(callerProfile?.enrolledCourseId);
      if (uType === 'INTERNSHIP' && !hasLmsCourse) {
        callerTrack = 'INTERNSHIP';
      } else if (uType === 'COLLEGE_TRAINING' || (callerCollegeEnr && !hasLmsCourse && uType !== 'LMS')) {
        callerTrack = 'COLLEGE_TRAINING';
      } else if (callerInternship && !hasLmsCourse && uType !== 'LMS') {
        callerTrack = 'INTERNSHIP';
      } else {
        callerTrack = 'LMS';
      }
    } else if (isAdminOrTutor && track && ['LMS', 'INTERNSHIP', 'COLLEGE_TRAINING'].includes(String(track).toUpperCase())) {
      callerTrack = String(track).toUpperCase();
    }

    let leaderboard = [];
    let trackLabel = 'Course Students';

    if (callerTrack === 'INTERNSHIP') {
      trackLabel = 'Internship Students';
      const intFilter = { status: { $nin: ['Dropped', 'Cancelled'] } };
      if (type === 'batch' && (batchId || callerInternship?.batchId)) {
        intFilter.batchId = batchId || callerInternship.batchId;
      } else if (type === 'course' && callerInternship?.courseName) {
        intFilter.courseName = callerInternship.courseName;
      }

      const intDocs = await InternshipStudent.find(intFilter)
        .populate('userId', 'name email avatar isActive')
        .lean();

      const uniqueUsersMap = new Map();
      for (const d of intDocs) {
        if (!d.userId || d.userId.isActive === false) continue;
        const uid = d.userId._id.toString();
        if (!uniqueUsersMap.has(uid)) {
          uniqueUsersMap.set(uid, d);
        }
      }

      const userIds = Array.from(uniqueUsersMap.keys());
      const [profiles, badgesCounts] = await Promise.all([
        StudentProfile.find({ userId: { $in: userIds } }).lean(),
        StudentBadge.aggregate([
          { $match: { studentId: { $in: Array.from(uniqueUsersMap.values()).map(v => v.userId._id) } } },
          { $group: { _id: '$studentId', count: { $sum: 1 } } }
        ])
      ]);

      const profileMap = new Map(profiles.map(p => [p.userId.toString(), p]));
      const badgeMap = new Map(badgesCounts.map(b => [b._id.toString(), b.count]));

      leaderboard = Array.from(uniqueUsersMap.values())
        .map(d => {
          const uid = d.userId._id.toString();
          const prof = profileMap.get(uid);
          return {
            studentId: d.userId._id,
            name: d.userId.name || d.studentName,
            avatar: d.userId.avatar,
            college: 'STACK QUEUE Internship',
            batch: d.batchName || d.batchCode || 'Internship Batch',
            course: d.courseName || 'Internship Track',
            xp: prof?.totalXp ?? 100,
            level: prof?.currentLevel ?? 1,
            challengesSolved: prof?.stats?.challengesSolved || 0,
            accuracyRate: prof?.stats?.accuracyRate || 100,
            badgesCount: badgeMap.get(uid) || 0
          };
        })
        .sort((a, b) => b.xp - a.xp || b.challengesSolved - a.challengesSolved)
        .slice(0, 50)
        .map((row, idx) => ({ rank: idx + 1, ...row }));
    } else if (callerTrack === 'COLLEGE_TRAINING') {
      trackLabel = 'College Training Batch';
      const targetBatchId = batchId || callerCollegeEnr?.collegeTrainingBatchId || callerProfile?.batchId;
      const targetCollegeId = callerCollegeEnr?.collegeId || callerProfile?.collegeId;

      const enrFilter = { status: { $ne: 'CANCELLED' } };
      if (type === 'batch' && targetBatchId) {
        enrFilter.collegeTrainingBatchId = targetBatchId;
      } else if (targetBatchId) {
        enrFilter.collegeTrainingBatchId = targetBatchId;
      } else if (targetCollegeId) {
        enrFilter.collegeId = targetCollegeId;
      }

      const enrs = await CollegeTrainingEnrollment.find(enrFilter)
        .populate('studentId', 'name email avatar isActive')
        .populate('collegeTrainingBatchId', 'name code')
        .populate('collegeId', 'name code')
        .populate('courseId', 'title')
        .lean();

      const uniqueUsersMap = new Map();
      for (const e of enrs) {
        if (!e.studentId || e.studentId.isActive === false) continue;
        const uid = e.studentId._id.toString();
        if (!uniqueUsersMap.has(uid)) {
          uniqueUsersMap.set(uid, e);
        }
      }

      const userIds = Array.from(uniqueUsersMap.keys());
      const [profiles, badgesCounts] = await Promise.all([
        StudentProfile.find({ userId: { $in: userIds } }).lean(),
        StudentBadge.aggregate([
          { $match: { studentId: { $in: Array.from(uniqueUsersMap.values()).map(v => v.studentId._id) } } },
          { $group: { _id: '$studentId', count: { $sum: 1 } } }
        ])
      ]);

      const profileMap = new Map(profiles.map(p => [p.userId.toString(), p]));
      const badgeMap = new Map(badgesCounts.map(b => [b._id.toString(), b.count]));

      leaderboard = Array.from(uniqueUsersMap.values())
        .map(e => {
          const uid = e.studentId._id.toString();
          const prof = profileMap.get(uid);
          return {
            studentId: e.studentId._id,
            name: e.studentId.name,
            avatar: e.studentId.avatar,
            college: e.collegeId ? e.collegeId.code || e.collegeId.name : 'College Partner',
            batch: e.collegeTrainingBatchId ? e.collegeTrainingBatchId.name : 'College Batch',
            course: e.courseId ? e.courseId.title : 'College Training',
            xp: prof?.totalXp ?? 100,
            level: prof?.currentLevel ?? 1,
            challengesSolved: prof?.stats?.challengesSolved || 0,
            accuracyRate: prof?.stats?.accuracyRate || 100,
            badgesCount: badgeMap.get(uid) || 0
          };
        })
        .sort((a, b) => b.xp - a.xp || b.challengesSolved - a.challengesSolved)
        .slice(0, 50)
        .map((row, idx) => ({ rank: idx + 1, ...row }));
    } else {
      // LMS / Course Students ONLY (strictly exclude Internship-only and College-Training-only students)
      trackLabel = 'Course Students';
      const filter = { studentType: 'LMS' };
      if (type === 'batch' && (batchId || callerProfile?.batchId)) {
        filter.batchId = batchId || callerProfile.batchId;
      } else if (type === 'course' && (courseId || callerProfile?.enrolledCourseId)) {
        filter.enrolledCourseId = courseId || callerProfile.enrolledCourseId;
      }

      const profiles = await StudentProfile.find(filter)
        .sort({ totalXp: -1 })
        .limit(100)
        .populate('userId', 'name email avatar studentType isActive')
        .populate('batchId', 'name code')
        .populate('collegeId', 'name code')
        .populate('enrolledCourseId', 'title');

      const lmsOnlyProfiles = profiles.filter(p => {
        if (!p.userId || p.userId.isActive === false) return false;
        const uType = p.userId.studentType;
        const hasLmsCourse = Boolean(p.enrolledCourseId);
        if (uType === 'INTERNSHIP' && !hasLmsCourse) return false;
        if (uType === 'COLLEGE_TRAINING' && !hasLmsCourse) return false;
        return true;
      }).slice(0, 50);

      const studentUserIds = lmsOnlyProfiles.map(p => p.userId._id);
      const badgesCounts = await StudentBadge.aggregate([
        { $match: { studentId: { $in: studentUserIds } } },
        { $group: { _id: '$studentId', count: { $sum: 1 } } }
      ]);

      const badgeMap = {};
      badgesCounts.forEach(b => {
        badgeMap[b._id.toString()] = b.count;
      });

      leaderboard = lmsOnlyProfiles.map((p, index) => ({
        rank: index + 1,
        studentId: p.userId._id,
        name: p.userId.name,
        avatar: p.userId.avatar,
        college: p.collegeId ? p.collegeId.code || p.collegeId.name : 'STACK QUEUE',
        batch: p.batchId ? p.batchId.name : 'General',
        course: p.enrolledCourseId ? p.enrolledCourseId.title : 'Course Track',
        xp: p.totalXp,
        level: p.currentLevel,
        challengesSolved: p.stats?.challengesSolved || 0,
        accuracyRate: p.stats?.accuracyRate || 100,
        badgesCount: badgeMap[p.userId._id.toString()] || 0
      }));
    }

    return res.json({
      success: true,
      track: callerTrack,
      trackLabel,
      data: leaderboard
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

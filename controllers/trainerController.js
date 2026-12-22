const TrainerProfile = require('../models/TrainerProfile');
const StudentProfile = require('../models/StudentProfile');
const Attempt = require('../models/Attempt');
const TrainerFeedback = require('../models/TrainerFeedback');
const DailyReport = require('../models/DailyReport');
const Attendance = require('../models/Attendance');
const Batch = require('../models/Batch');
const Module = require('../models/Module');
const Session = require('../models/Session');
const StudentAttendance = require('../models/StudentAttendance');
const StudentModuleStatus = require('../models/StudentModuleStatus');

// GET /api/trainer/dashboard
exports.getTrainerDashboard = async (req, res) => {
  try {
    const trainerUserId = req.user._id;
    const trainerProfile = await TrainerProfile.findOne({ userId: trainerUserId })
      .populate('assignedColleges')
      .populate('assignedBatches');

    const batchIds = trainerProfile ? trainerProfile.assignedBatches.map(b => b._id) : [];

    // Students in trainer's batches
    const studentProfiles = await StudentProfile.find({ batchId: { $in: batchIds } })
      .populate('userId', 'name email avatar')
      .populate('batchId', 'name code')
      .populate('enrolledCourseId', 'title');

    const studentUserIds = studentProfiles.map(sp => sp.userId._id);

    // Recent attempts across assigned students
    const recentAttempts = await Attempt.find({ studentId: { $in: studentUserIds } })
      .sort({ createdAt: -1 })
      .limit(10)
      .populate('studentId', 'name avatar')
      .populate('challengeId', 'title gameSlug difficulty');

    // Failed challenges needing trainer review
    const failedAttempts = await Attempt.find({
      studentId: { $in: studentUserIds },
      passed: false
    })
      .sort({ createdAt: -1 })
      .limit(8)
      .populate('studentId', 'name email')
      .populate('challengeId', 'title gameSlug');

    // Top performers and students needing support
    const sortedByXp = [...studentProfiles].sort((a, b) => b.totalXp - a.totalXp);
    const topPerformers = sortedByXp.slice(0, 5);
    const studentsNeedingHelp = studentProfiles.filter(sp => sp.stats.accuracyRate < 80 || sp.stats.challengesSolved < 5);

    // Today's attendance summary
    const todayStr = new Date().toISOString().split('T')[0];
    const todayAttendance = await Attendance.find({
      batchId: { $in: batchIds },
      date: todayStr
    });

    return res.json({
      success: true,
      data: {
        trainerProfile,
        totalAssignedStudents: studentProfiles.length,
        activeBatchesCount: batchIds.length,
        topPerformers,
        studentsNeedingHelp,
        recentAttempts,
        failedAttempts,
        todayAttendanceCount: {
          marked: todayAttendance.length,
          present: todayAttendance.filter(a => a.status === 'Present').length,
          absent: todayAttendance.filter(a => a.status === 'Absent').length
        }
      }
    });
  } catch (error) {
    console.error('trainerDashboard error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/trainer/students
exports.getAssignedStudents = async (req, res) => {
  try {
    const trainerUserId = req.user._id;

    // 1. Batches where this user is assigned as trainer
    const tutorBatches = await Batch.find({ trainerId: trainerUserId })
      .populate('courseId', 'title slug category code')
      .populate('collegeId', 'name city code')
      .sort({ createdAt: -1 });

    let tutorBatchIds = tutorBatches.map(b => b._id);

    // Also include any batches assigned in TrainerProfile
    const trainerProfile = await TrainerProfile.findOne({ userId: trainerUserId });
    if (trainerProfile?.assignedBatches) {
      for (const bId of trainerProfile.assignedBatches) {
        if (!tutorBatchIds.some(id => id.toString() === bId.toString())) {
          tutorBatchIds.push(bId);
        }
      }
    }

    // 2. Query students assigned to this tutor via batch, primary assignedTutorId, or per-course enrolledCourses.assignedTutorId
    const query = {
      $or: [
        { batchId: { $in: tutorBatchIds } },
        { assignedTutorId: trainerUserId },
        { 'enrolledCourses.assignedTutorId': trainerUserId }
      ]
    };

    const rawStudents = await StudentProfile.find(query)
      .populate('userId', 'name email username avatar isActive studentId phone')
      .populate('batchId', 'name code batchType department academicYear courseId trainerId')
      .populate('collegeId', 'name city code')
      .populate('studentCollegeId', 'name city code')
      .populate('enrolledCourseId', 'title slug category code')
      .populate('enrolledCourses.courseId', 'title slug category code')
      .populate('enrolledCourses.assignedTutorId', 'name email')
      .populate('assignedTutorId', 'name email')
      .sort({ createdAt: -1 });

    // Exclude inactive or missing user records
    const students = rawStudents.filter(st => st.userId && st.userId.isActive !== false);

    const tutorBatchIdSet = new Set(tutorBatchIds.map(id => id.toString()));
    const trainerIdStr = trainerUserId.toString();

    // Collect all relevant studentUserIds and courseIds for batch queries
    const studentUserIds = Array.from(new Set(students.map(st => st.userId._id.toString())));
    const courseIdSet = new Set();
    students.forEach(st => {
      if (st.enrolledCourseId?._id) courseIdSet.add(st.enrolledCourseId._id.toString());
      if (Array.isArray(st.enrolledCourses)) {
        st.enrolledCourses.forEach(ec => {
          const cid = ec.courseId?._id || ec.courseId;
          if (cid) courseIdSet.add(cid.toString());
        });
      }
    });
    const allCourseIds = Array.from(courseIdSet);

    const [allModules, allModuleStatuses, allSessions, allDailyAttendances] = await Promise.all([
      allCourseIds.length > 0
        ? Module.find({ courseId: { $in: allCourseIds }, isArchived: { $ne: true }, isPublished: { $ne: false } }).sort({ order: 1 }).lean()
        : [],
      studentUserIds.length > 0
        ? StudentModuleStatus.find({ studentId: { $in: studentUserIds } }).lean()
        : [],
      studentUserIds.length > 0
        ? Session.find({ studentIds: { $in: studentUserIds } }).select('courseId studentIds attendance').lean()
        : [],
      studentUserIds.length > 0
        ? StudentAttendance.find({ studentId: { $in: studentUserIds } }).select('studentId courseId status').lean()
        : []
    ]);

    const modulesByCourse = new Map();
    allModules.forEach(m => {
      const cid = String(m.courseId);
      if (!modulesByCourse.has(cid)) modulesByCourse.set(cid, []);
      modulesByCourse.get(cid).push(m);
    });

    const statusByStudentMod = new Map();
    allModuleStatuses.forEach(ms => {
      statusByStudentMod.set(`${String(ms.studentId)}::${String(ms.moduleId)}`, ms.status);
    });

    const computeCourseMetrics = (uIdStr, courseIdStr, enrollmentItem = null) => {
      const modules = modulesByCourse.get(courseIdStr) || [];
      const totalModules = modules.length;
      let completedModules = 0;
      let processingModules = 0;
      let currentModuleName = 'Not Started';

      for (const m of modules) {
        const s = statusByStudentMod.get(`${uIdStr}::${String(m._id)}`) || 'not_started';
        if (s === 'completed') {
          completedModules++;
        } else if (s === 'processing') {
          processingModules++;
          if (currentModuleName === 'Not Started') currentModuleName = m.title;
        }
      }

      if (currentModuleName === 'Not Started' && modules.length > 0) {
        currentModuleName = modules[0].title;
      }

      const pendingModules = Math.max(0, totalModules - completedModules);
      const progressPercent = totalModules > 0 ? Math.round((completedModules / totalModules) * 100) : 0;

      // Course-scoped attendance
      let present = 0;
      let marked = 0;
      allSessions.forEach(sess => {
        if (sess.courseId && String(sess.courseId) !== courseIdStr) return;
        const att = (sess.attendance || []).find(a => String(a.studentId) === uIdStr);
        if (att && att.status && att.status !== 'PENDING') {
          marked++;
          if (att.status === 'PRESENT' || att.status === 'LATE') present++;
        }
      });
      allDailyAttendances.forEach(da => {
        if (String(da.studentId) !== uIdStr) return;
        if (da.courseId && String(da.courseId) !== courseIdStr) return;
        marked++;
        if (da.status === 'Present') present++;
      });
      const attendancePercentage = marked > 0 ? Math.round((present / marked) * 100) : 0;

      const rawEnrollStatus = enrollmentItem?.enrollmentStatus || 'Active';
      const rawCourseStatus = enrollmentItem?.courseStatus || '';
      const allModulesCompleted = totalModules > 0 && completedModules >= totalModules;
      const tutorConfirmedCompleted = Boolean(
        enrollmentItem?.tutorConfirmedCompleted ||
        rawCourseStatus === 'Completed' ||
        rawEnrollStatus === 'Completed' ||
        rawEnrollStatus === 'Course Completed'
      );

      let learningStatus = 'Not Started';
      if (rawCourseStatus === 'Discontinued' || rawEnrollStatus === 'Discontinued' || rawEnrollStatus === 'Course Discontinued') {
        learningStatus = 'Discontinued';
      } else if (tutorConfirmedCompleted) {
        learningStatus = 'Completed';
      } else if (completedModules > 0 || processingModules > 0) {
        // Remain 'In Progress' until tutor explicitly confirms course completion
        learningStatus = 'In Progress';
      }

      return {
        totalModules,
        completedModules,
        pendingModules,
        processingModules,
        progressPercent,
        currentModuleName,
        attendancePercentage,
        allModulesCompleted,
        tutorConfirmedCompleted,
        completionDate: enrollmentItem?.completionDate || enrollmentItem?.completedAt || null,
        completedByTutorName: enrollmentItem?.completedByTutorName || '',
        learningStatus
      };
    };

    // 3. Build backward-compatible enrichedStudents AND course-wise aggregation scoped strictly to this tutor
    const courseCardMap = new Map();
    const enrichedStudents = [];

    for (const st of students) {
      const studentObj = st.toObject();
      const u = st.userId;
      const uIdStr = String(u._id);
      const hasBatch = Boolean(st.batchId && st.batchId.name);
      const batchBelongsToTutor = hasBatch && tutorBatchIdSet.has(String(st.batchId._id));
      const primaryTutorMatch = st.assignedTutorId && String(st.assignedTutorId._id || st.assignedTutorId) === trainerIdStr;
      const collegeName = st.studentCollegeId?.name || st.collegeName || st.collegeId?.name || '—';

      // Build list of this student's courses assigned to THIS tutor
      const tutorCourseEntries = [];
      const seenCourseIds = new Set();

      if (Array.isArray(st.enrolledCourses) && st.enrolledCourses.length > 0) {
        for (const ec of st.enrolledCourses) {
          const cObj = ec.courseId && typeof ec.courseId === 'object' ? ec.courseId : null;
          const cid = cObj ? String(cObj._id) : (ec.courseId ? String(ec.courseId) : null);
          if (!cid || seenCourseIds.has(cid)) continue;

          const ecTutorId = ec.assignedTutorId
            ? String(ec.assignedTutorId._id || ec.assignedTutorId)
            : (st.assignedTutorId ? String(st.assignedTutorId._id || st.assignedTutorId) : null);
          const isBatchCourseMatch = batchBelongsToTutor && (!st.batchId.courseId || String(st.batchId.courseId) === cid);

          if (ecTutorId === trainerIdStr || isBatchCourseMatch) {
            seenCourseIds.add(cid);
            tutorCourseEntries.push({
              courseId: cid,
              courseObj: cObj,
              courseName: cObj?.title || ec.courseName || 'Course',
              courseCode: cObj?.code || '',
              category: cObj?.category || '',
              slug: cObj?.slug || ec.domain || '',
              enrollmentItem: ec
            });
          }
        }
      } else if (st.enrolledCourseId) {
        const cObj = st.enrolledCourseId;
        const cid = String(cObj._id);
        if (primaryTutorMatch || batchBelongsToTutor) {
          seenCourseIds.add(cid);
          tutorCourseEntries.push({
            courseId: cid,
            courseObj: cObj,
            courseName: cObj.title || 'Course',
            courseCode: cObj.code || '',
            category: cObj.category || '',
            slug: cObj.slug || st.domain || '',
            enrollmentItem: { enrollmentStatus: st.enrollmentStatus }
          });
        }
      }

      if (tutorCourseEntries.length === 0) continue;

      // Primary metrics for backward-compatible enrichedStudents list
      const primaryEntry = tutorCourseEntries[0];
      const primaryMetrics = computeCourseMetrics(uIdStr, primaryEntry.courseId, primaryEntry.enrollmentItem);
      enrichedStudents.push({
        ...studentObj,
        hasBatch,
        isIndividual: !hasBatch,
        actualBatchName: hasBatch ? st.batchId.name : null,
        actualBatchCode: hasBatch ? st.batchId.code : null,
        collegeName,
        assignedTutorName: st.assignedTutorId?.name || req.user.name || 'Tutor',
        courseTitle: primaryEntry.courseName,
        progress: primaryMetrics
      });

      // Add each course independently to courseCardMap
      for (const ce of tutorCourseEntries) {
        const metrics = computeCourseMetrics(uIdStr, ce.courseId, ce.enrollmentItem);
        if (!courseCardMap.has(ce.courseId)) {
          courseCardMap.set(ce.courseId, {
            courseId: ce.courseId,
            courseName: ce.courseName,
            courseCode: ce.courseCode,
            category: ce.category,
            slug: ce.slug,
            status: 'Active',
            studentIdsSet: new Set(),
            students: []
          });
        }

        const card = courseCardMap.get(ce.courseId);
        if (!card.studentIdsSet.has(uIdStr)) {
          card.studentIdsSet.add(uIdStr);
          card.students.push({
            _id: `${st._id}_${ce.courseId}`,
            profileId: st._id,
            userId: u,
            studentName: u.name || 'Student',
            studentId: ce.enrollmentItem?.studentId || st.studentId || u.studentId || '—',
            username: u.username || '—',
            email: u.email || '—',
            collegeName,
            batchName: hasBatch ? st.batchId.name : 'Individual Assignment',
            batchCode: hasBatch ? st.batchId.code : null,
            hasBatch,
            courseId: ce.courseId,
            courseName: ce.courseName,
            courseProgress: metrics.progressPercent,
            completedModules: metrics.completedModules,
            pendingModules: metrics.pendingModules,
            totalModules: metrics.totalModules,
            attendancePercentage: metrics.attendancePercentage,
            learningStatus: metrics.learningStatus,
            allModulesCompleted: metrics.allModulesCompleted,
            tutorConfirmedCompleted: metrics.tutorConfirmedCompleted,
            completionDate: metrics.completionDate,
            completedByTutorName: metrics.completedByTutorName,
            progress: metrics
          });
        }
      }
    }

    const coursesData = Array.from(courseCardMap.values()).map(c => ({
      courseId: c.courseId,
      courseName: c.courseName,
      courseCode: c.courseCode,
      category: c.category,
      slug: c.slug,
      status: c.status,
      assignedStudentCount: c.students.length,
      activeStudentCount: c.students.filter(s => s.learningStatus !== 'Completed' && s.learningStatus !== 'Discontinued').length,
      completedStudentCount: c.students.filter(s => s.learningStatus === 'Completed').length,
      students: c.students
    }));

    // 4. Group batches with their enrolled students
    const batchesData = tutorBatches.map(b => {
      const bStudents = enrichedStudents.filter(s => s.batchId?._id?.toString() === b._id.toString());
      return {
        _id: b._id,
        name: b.name,
        code: b.code,
        batchType: b.batchType,
        department: b.department,
        academicYear: b.academicYear,
        course: b.courseId,
        college: b.collegeId,
        studentCount: bStudents.length,
        students: bStudents
      };
    });

    const individualStudents = enrichedStudents.filter(s => !s.hasBatch);

    return res.json({
      success: true,
      courses: coursesData,
      data: enrichedStudents,
      batches: batchesData,
      individualStudents,
      totalCount: enrichedStudents.length
    });
  } catch (error) {
    console.error('getAssignedStudents error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/trainer/feedback
exports.addFeedback = async (req, res) => {
  try {
    const { studentId, targetType = 'general_performance', referenceId, title, comments, rating = 5, actionItems = [] } = req.body;
    if (!studentId || !title || !comments) {
      return res.status(400).json({ success: false, message: 'Student, title, and comments are required.' });
    }

    const feedback = await TrainerFeedback.create({
      trainerId: req.user._id,
      studentId,
      targetType,
      referenceId: referenceId || null,
      title,
      comments,
      rating,
      actionItems
    });

    return res.status(201).json({ success: true, data: feedback });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/trainer/daily-report
exports.submitDailyReport = async (req, res) => {
  try {
    const { collegeId, batchId, date, topicCovered, practicalActivity, studentAttendanceCount, studentPerformanceSummary, assignmentsGiven, trainerRemarks } = req.body;
    if (!collegeId || !batchId || !topicCovered || !practicalActivity) {
      return res.status(400).json({ success: false, message: 'All required report fields must be filled.' });
    }

    const reportDate = date || new Date().toISOString().split('T')[0];

    const report = await DailyReport.findOneAndUpdate(
      { date: reportDate, batchId },
      {
        trainerId: req.user._id,
        collegeId,
        batchId,
        date: reportDate,
        topicCovered,
        practicalActivity,
        studentAttendanceCount: studentAttendanceCount || { present: 0, absent: 0, total: 0 },
        studentPerformanceSummary: studentPerformanceSummary || '',
        assignmentsGiven: assignmentsGiven || '',
        trainerRemarks: trainerRemarks || ''
      },
      { upsert: true, new: true }
    );

    return res.status(201).json({ success: true, data: report });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/trainer/daily-reports
exports.getDailyReports = async (req, res) => {
  try {
    const reports = await DailyReport.find({ trainerId: req.user._id })
      .sort({ date: -1 })
      .populate('collegeId', 'name')
      .populate('batchId', 'name code');

    return res.json({ success: true, data: reports });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

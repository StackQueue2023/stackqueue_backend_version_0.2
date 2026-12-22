const StudentProfile = require('../models/StudentProfile');
const Course = require('../models/Course');
const Progress = require('../models/Progress');
const StudentBadge = require('../models/StudentBadge');
const Badge = require('../models/Badge');
const DailyChallenge = require('../models/DailyChallenge');
const Project = require('../models/Project');
const Attendance = require('../models/Attendance');
const TrainerFeedback = require('../models/TrainerFeedback');
const XPTransaction = require('../models/XPTransaction');
const Module = require('../models/Module');
const DomainTask = require('../models/DomainTask');
const StudentModuleStatus = require('../models/StudentModuleStatus');
const StudentDomainProgress = require('../models/StudentDomainProgress');
const InterviewSubmission = require('../models/InterviewSubmission');
const ProjectSubmission = require('../models/ProjectSubmission');
const { autoGenerateSyllabusModules } = require('../services/autoSyllabusService');
const cache = require('../services/cacheService');


// GET /api/student/dashboard
exports.getDashboard = async (req, res) => {
  try {
    const studentUserId = req.user._id;
    const cacheKey = `student:dashboard:${studentUserId.toString()}`;

    const dashboardData = await cache.getOrSet(cacheKey, 20, async () => {
      const todayStr = new Date().toISOString().split('T')[0];

      const [
        existingProfile,
        dailyChallenge,
        recentBadges,
        activeProject,
        todayAttendance,
        recentFeedback,
        recentXp
      ] = await Promise.all([
        StudentProfile.findOne({ userId: studentUserId })
          .populate('collegeId', 'name code city')
          .populate('batchId', 'name code department academicYear')
          .populate('enrolledCourseId', 'title slug category domain icon color durationWeeks totalHours')
          .lean(),
        DailyChallenge.findOne({ date: todayStr })
          .populate('challenges.challengeId', 'title difficulty domain xpReward')
          .lean(),
        StudentBadge.find({ studentId: studentUserId })
          .sort({ earnedAt: -1 })
          .limit(4)
          .populate('badgeId', 'name icon description')
          .lean(),
        Project.findOne({
          $or: [{ assignedStudentId: studentUserId }, { teamMembers: studentUserId }]
        }).select('title status domain deadline progressPercentage').lean(),
        Attendance.findOne({
          userId: studentUserId,
          date: todayStr
        }).select('status').lean(),
        TrainerFeedback.find({ studentId: studentUserId })
          .sort({ createdAt: -1 })
          .limit(3)
          .populate('trainerId', 'name avatar')
          .lean(),
        XPTransaction.find({ studentId: studentUserId })
          .sort({ createdAt: -1 })
          .limit(5)
          .select('amount reason feature createdAt')
          .lean()
      ]);

      let profile = existingProfile;
      if (!profile) {
        const created = await StudentProfile.create({ userId: studentUserId });
        profile = created.toObject();
      }

      return {
        profile,
        dailyChallenge,
        recentBadges,
        activeProject,
        todayAttendance: todayAttendance ? todayAttendance.status : 'Not Marked',
        recentFeedback,
        recentXp
      };
    });

    return res.json({
      success: true,
      data: dashboardData
    });
  } catch (error) {
    console.error('getDashboard error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/student/progress
exports.getProgress = async (req, res) => {
  try {
    const studentUserId = req.user._id;
    const profile = await StudentProfile.findOne({ userId: studentUserId })
      .populate('enrolledCourseId', 'title slug description icon color durationWeeks totalHours')
      .populate('enrolledCourses.courseId', 'title slug description icon color durationWeeks totalHours')
      .populate('previousCourses.courseId', 'title slug description icon color durationWeeks totalHours');

    const requestedDomain = req.query.domain;
    const requestedCourseId = req.query.courseId;

    let activeDomain = profile?.domain || 'java';
    let activeCourse = profile?.enrolledCourseId;
    let isCompletedCourse = false;

    if (requestedDomain || requestedCourseId) {
      const matchedEc = profile?.enrolledCourses?.find(c => {
        const cId = c.courseId?._id?.toString() || c.courseId?.toString();
        if (requestedCourseId && cId === requestedCourseId) return true;
        if (requestedDomain && c.domain === requestedDomain) return true;
        return false;
      });
      if (matchedEc) {
        activeDomain = matchedEc.domain;
        activeCourse = matchedEc.courseId;
        isCompletedCourse = matchedEc.courseStatus === 'Completed';
      } else {
        const prev = profile?.previousCourses?.find(p => {
          const pId = p.courseId?._id?.toString() || p.courseId?.toString();
          if (requestedCourseId && pId === requestedCourseId) return true;
          if (requestedDomain && p.domain === requestedDomain) return true;
          return false;
        });
        if (prev) {
          activeDomain = prev.domain;
          activeCourse = prev.courseId;
          isCompletedCourse = true;
        }
      }
    }

    // Build available courses list for selector
    const availableCourses = [];
    const seenIds = new Set();
    if (Array.isArray(profile?.enrolledCourses) && profile.enrolledCourses.length > 0) {
      profile.enrolledCourses.forEach(c => {
        const cid = c.courseId?._id?.toString() || c.courseId?.toString();
        if (cid && !seenIds.has(cid)) {
          seenIds.add(cid);
          availableCourses.push({
            domain: c.domain,
            course: c.courseId,
            courseStatus: c.courseStatus,
            isCurrent: c.courseStatus !== 'Completed',
            isCompleted: c.courseStatus === 'Completed'
          });
        }
      });
    } else if (profile?.enrolledCourseId) {
      const cid = profile.enrolledCourseId._id?.toString() || profile.enrolledCourseId.toString();
      seenIds.add(cid);
      availableCourses.push({
        domain: profile.domain,
        course: profile.enrolledCourseId,
        isCurrent: true
      });
    }
    if (Array.isArray(profile?.previousCourses)) {
      profile.previousCourses.forEach(p => {
        const cid = p.courseId?._id?.toString() || p.courseId?.toString();
        if (cid && !seenIds.has(cid)) {
          seenIds.add(cid);
          availableCourses.push({
            domain: p.domain,
            course: p.courseId,
            isCompleted: true
          });
        }
      });
    }

    const activeCourseId = activeCourse?._id?.toString() || (typeof activeCourse === 'string' ? activeCourse : null);
    const activeDomainLower = String(activeDomain || '').toLowerCase().trim();

    // 1. Fetch course-scoped Domain Task progress records
    const sdpFilter = { studentId: studentUserId };
    if (activeCourseId) {
      sdpFilter.$or = [
        { courseId: activeCourseId },
        { courseId: { $exists: false }, domain: activeDomainLower }
      ];
    } else if (activeDomainLower) {
      sdpFilter.domain = activeDomainLower;
    }

    const [domainProgressDocs, allInterviewSubs, approvedProjectSubs] = await Promise.all([
      StudentDomainProgress.find(sdpFilter)
        .populate('domainTaskId', 'title topic moduleId difficulty')
        .populate('moduleId', 'title order')
        .lean(),
      InterviewSubmission.find({ studentId: studentUserId })
        .populate('questionId', 'title domain courseId moduleId topic tags targetFeature')
        .lean(),
      ProjectSubmission.find({ studentId: studentUserId, status: 'Approved' })
        .populate('assignmentId', 'courseId domain')
        .lean()
    ]);

    // Filter InterviewSubmissions strictly to the selected course/domain
    const courseInterviewSubs = allInterviewSubs.filter((sub) => {
      const q = sub.questionId;
      if (!q) return false;
      if (activeCourseId && q.courseId) {
        return String(q.courseId) === String(activeCourseId);
      }
      return String(q.domain || '').toLowerCase().trim() === activeDomainLower;
    });

    // Filter Approved ProjectSubmissions to the selected course when courseId is available
    const courseProjects = approvedProjectSubs.filter((ps) => {
      const a = ps.assignmentId;
      if (!a) return true;
      if (activeCourseId && a.courseId) {
        return String(a.courseId) === String(activeCourseId);
      }
      if (a.domain && activeDomainLower) {
        return String(a.domain).toLowerCase().trim() === activeDomainLower;
      }
      return true;
    });

    // 2. Compute genuine metrics from real database records
    let solvedDomainTasks = 0;
    let totalAttempts = 0;
    let passedAttempts = 0;
    let totalMinutes = 0;
    const topicStatsMap = new Map(); // topicName -> { attempts, passed }

    const recordTopicAttempt = (topicName, isPass, attemptWeight = 1, passWeight = isPass ? 1 : 0) => {
      const cleanTopic = String(topicName || '').trim();
      if (!cleanTopic) return;
      if (!topicStatsMap.has(cleanTopic)) {
        topicStatsMap.set(cleanTopic, { attempts: 0, passed: 0 });
      }
      const entry = topicStatsMap.get(cleanTopic);
      entry.attempts += attemptWeight;
      entry.passed += passWeight;
    };

    for (const doc of domainProgressDocs) {
      const subs = Array.isArray(doc.submissions) ? doc.submissions : [];
      const docAttempts = Math.max(subs.length, doc.attemptCount || 0, doc.status === 'completed' ? 1 : 0);
      const docPassed = subs.length > 0
        ? subs.filter((s) => s.status === 'passed').length
        : (doc.status === 'completed' ? 1 : 0);

      if (doc.status === 'completed') {
        solvedDomainTasks++;
      }
      totalAttempts += docAttempts;
      passedAttempts += docPassed;

      if (docAttempts > 0) {
        const startMs = doc.startedAt ? new Date(doc.startedAt).getTime() : null;
        const endMs = doc.completedAt
          ? new Date(doc.completedAt).getTime()
          : (doc.updatedAt ? new Date(doc.updatedAt).getTime() : null);
        if (startMs && endMs && endMs >= startMs) {
          const diffMins = Math.round((endMs - startMs) / 60000);
          totalMinutes += Math.max(1, Math.min(120, diffMins));
        } else {
          totalMinutes += 1;
        }
      }

      const topicLabel = doc.domainTaskId?.topic || doc.moduleId?.title || doc.domainTaskId?.title;
      if (docAttempts > 0 && topicLabel) {
        recordTopicAttempt(topicLabel, docPassed > 0, docAttempts, docPassed);
      }
    }

    const solvedInterviewQuestionIds = new Set();
    for (const sub of courseInterviewSubs) {
      const isPass = sub.status === 'PASSED' || sub.status === 'Accepted';
      totalAttempts += 1;
      if (isPass) {
        passedAttempts += 1;
        if (sub.questionId?._id) {
          solvedInterviewQuestionIds.add(String(sub.questionId._id));
        }
      }
      // Each genuine submission represents at least 1 minute of active problem solving if no separate timer
      totalMinutes += 1;

      const qTopic = sub.questionId?.topic || (Array.isArray(sub.questionId?.tags) && sub.questionId.tags[0]) || sub.questionId?.title;
      if (qTopic) {
        recordTopicAttempt(qTopic, isPass, 1, isPass ? 1 : 0);
      }
    }

    const challengesSolved = solvedDomainTasks + solvedInterviewQuestionIds.size;
    const accuracyRate = totalAttempts > 0 ? Math.min(100, Math.round((passedAttempts / totalAttempts) * 100)) : 0;
    const projectsSubmitted = courseProjects.length;

    const strongTopics = [];
    const weakTopics = [];
    for (const [topicName, tStat] of topicStatsMap.entries()) {
      if (tStat.attempts < 1) continue;
      const tAcc = (tStat.passed / tStat.attempts) * 100;
      if (tAcc >= 70 && tStat.passed >= 1) {
        strongTopics.push(topicName);
      } else if (tAcc < 70) {
        weakTopics.push(topicName);
      }
    }

    return res.json({
      success: true,
      data: {
        domain: activeDomain,
        course: activeCourse,
        isCompletedCourse,
        availableCourses,
        stats: {
          challengesSolved,
          totalAttempts,
          passedAttempts,
          accuracyRate,
          timeSpentMinutes: totalMinutes,
          projectsSubmitted
        },
        strongTopics,
        weakTopics
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/student/achievements
exports.getAchievements = async (req, res) => {
  try {
    const studentUserId = req.user._id;
    const allBadges = await Badge.find().sort({ createdAt: 1 });
    const earnedStudentBadges = await StudentBadge.find({ studentId: studentUserId }).populate('badgeId');

    const earnedBadgeIds = new Set(earnedStudentBadges.map(sb => sb.badgeId._id.toString()));
    const earnedAtMap = {};
    earnedStudentBadges.forEach(sb => {
      earnedAtMap[sb.badgeId._id.toString()] = sb.earnedAt;
    });

    const badges = allBadges.map(b => ({
      id: b._id,
      name: b.name,
      slug: b.slug,
      description: b.description,
      category: b.category,
      icon: b.icon,
      color: b.color,
      xpBonus: b.xpBonus,
      isUnlocked: earnedBadgeIds.has(b._id.toString()),
      earnedAt: earnedAtMap[b._id.toString()] || null
    }));

    const xpHistory = await XPTransaction.find({ studentId: studentUserId }).sort({ createdAt: -1 }).limit(20);

    return res.json({
      success: true,
      data: {
        badges,
        unlockedCount: earnedStudentBadges.length,
        totalBadges: allBadges.length,
        xpHistory
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/student/daily-challenge
exports.getDailyChallenge = async (req, res) => {
  try {
    const studentUserId = req.user._id;
    const todayStr = new Date().toISOString().split('T')[0];
    let dc = await DailyChallenge.findOne({ date: todayStr }).populate('challenges.challengeId');

    if (!dc) {
      return res.status(404).json({ success: false, message: 'No daily challenge scheduled for today.' });
    }

    const studentCompletion = dc.completions.find(c => c.studentId && c.studentId.toString() === studentUserId.toString());
    const completedSlots = studentCompletion ? studentCompletion.completedSlots : [];
    const completedAll = studentCompletion ? studentCompletion.completedAll : false;

    return res.json({
      success: true,
      data: {
        date: dc.date,
        bonusXp: dc.bonusXp,
        challenges: dc.challenges,
        completedSlots,
        completedAll
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/student/learning-path
exports.getLearningPath = async (req, res) => {
  try {
    const studentUserId = req.user._id;
    let profile = await StudentProfile.findOne({ userId: studentUserId }).populate('enrolledCourseId');

    let course = profile ? profile.enrolledCourseId : null;
    if (!course) {
      if (profile && profile.domain) {
        course = await Course.findOne({
          $or: [
            { slug: profile.domain },
            { slug: new RegExp(`^${profile.domain}$`, 'i') },
            { title: new RegExp(profile.domain, 'i') }
          ]
        });
      }
      if (!course) {
        course = await Course.findOne({ isActive: true }).sort({ createdAt: -1 });
      }
      if (!course) {
        course = await Course.findOne().sort({ createdAt: -1 });
      }
      if (course && profile) {
        profile.enrolledCourseId = course._id;
        await profile.save().catch(() => {});
      }
    }

    let modules = [];
    if (course) {
      const domainSlug = (course.slug || course.domain || course.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const slugs = [course.slug, course.domain, domainSlug, profile?.domain].filter(Boolean);

      const query = {
        isPublished: { $ne: false },
        $or: [
          { courseId: course._id },
          { domain: { $in: slugs } }
        ]
      };

      modules = await Module.find(query).sort({ order: 1 });
    }

    const statuses = await StudentModuleStatus.find({ studentId: studentUserId });
    const statusMap = {};
    statuses.forEach(s => { statusMap[s.moduleId.toString()] = s.status; });

    const populatedModules = await Promise.all(modules.map(async (mod, idx) => {
      const tasks = await DomainTask.find({ moduleId: mod._id, isActive: true }).sort({ order: 1 });
      const completedTasks = await StudentDomainProgress.countDocuments({
        studentId: studentUserId,
        moduleId: mod._id,
        status: 'completed'
      });
      const defaultStatus = idx === 0 ? 'processing' : 'not_started';
      const status = statusMap[mod._id.toString()] || defaultStatus;

      return {
        id: mod._id,
        _id: mod._id,
        order: mod.order,
        title: mod.title,
        description: mod.description,
        status,
        isCompleted: status === 'completed',
        isCurrent: status === 'processing',
        isLocked: status === 'not_started',
        totalTasks: tasks.length,
        completedTasks,
        topics: tasks.map(t => t.title)
      };
    }));

    return res.json({
      success: true,
      data: {
        course,
        modules: populatedModules,
        currentLevel: profile ? profile.currentLevel : { level: 1, title: 'Beginner' }
      }
    });
  } catch (error) {
    console.error('getLearningPath error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
};

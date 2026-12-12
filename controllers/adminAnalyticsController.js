const Course = require('../models/Course');
const College = require('../models/College');
const Batch = require('../models/Batch');
const StudentProfile = require('../models/StudentProfile');
const CollegeTrainingEnrollment = require('../models/CollegeTrainingEnrollment');
const User = require('../models/User');
const Internship = require('../models/Internship');
const Project = require('../models/Project');
const ProjectAssignment = require('../models/ProjectAssignment');

/**
 * Core Database Aggregation Engine:
 * Aggregates all actual students from StudentProfile, CollegeTrainingEnrollment, and User.
 * Strictly avoids duplicate student counting by indexing by permanent student ID / user ID.
 * Distinguishes LMS students from College Training students without data corruption.
 */
async function buildDatabaseStudentAnalytics() {
  // 1. Fetch live records from database
  const [profiles, collegeEnrollments, allCourses, allColleges, allBatches] = await Promise.all([
    StudentProfile.find()
      .select('userId studentId studentType collegeId batchId enrolledCourseId domain previousCourses department enrollmentStatus createdAt')
      .populate('userId', 'name email username studentId isActive role studentType createdAt')
      .populate('enrolledCourseId', 'title category slug level')
      .populate('collegeId', 'name code city')
      .populate('batchId', 'name code department academicYear')
      .lean(),
    CollegeTrainingEnrollment.find()
      .select('studentId permanentStudentId courseId collegeId collegeTrainingBatchId status createdAt')
      .populate('studentId', 'name email username studentId isActive createdAt')
      .populate('courseId', 'title category slug level')
      .populate('collegeId', 'name code city')
      .populate('collegeTrainingBatchId', 'name code department academicYear')
      .lean(),
    Course.find({ isActive: true }).select('title category level durationText durationWeeks slug').lean(),
    College.find({ isActive: { $ne: false } }).select('name code city').lean(),
    Batch.find().select('name code batchType collegeId department academicYear studentIds').lean()
  ]);

  // Unified student registry keyed by unique permanent identifier
  const studentMap = new Map();

  // Helper to get consistent permanent identifier
  const getStudentKey = (userDoc, profileDoc, enrDoc) => {
    const rawId = (profileDoc && profileDoc.studentId) ||
                  (userDoc && userDoc.studentId) ||
                  (enrDoc && enrDoc.permanentStudentId) ||
                  (userDoc && userDoc._id && userDoc._id.toString()) ||
                  (profileDoc && profileDoc._id && profileDoc._id.toString());
    return (rawId || 'UNKNOWN').trim().toUpperCase();
  };

  // A. Ingest StudentProfile records (LMS and registered profiles)
  profiles.forEach(p => {
    if (!p.userId) return; // Skip orphaned profiles
    const key = getStudentKey(p.userId, p, null);

    const userType = p.userId.studentType;
    const hasExplicitCourseEnrollment = Boolean(p.enrolledCourseId) || (Array.isArray(p.previousCourses) && p.previousCourses.length > 0);
    const isInternshipOnly = userType === 'INTERNSHIP' && !hasExplicitCourseEnrollment;
    const isLmsStudent = !isInternshipOnly && (
      userType === 'LMS' ||
      userType === 'BOTH' ||
      p.studentType === 'LMS' ||
      (!p.batchId && !p.collegeId && userType !== 'COLLEGE_TRAINING')
    );
    const resolvedStudentType = isInternshipOnly
      ? 'INTERNSHIP'
      : isLmsStudent
      ? (userType === 'BOTH' ? 'BOTH' : 'LMS')
      : (p.studentType || userType || 'COLLEGE_TRAINING');

    if (!studentMap.has(key)) {
      studentMap.set(key, {
        permanentStudentId: p.studentId || p.userId.studentId || key,
        userId: p.userId._id,
        name: p.userId.name || 'Unnamed Student',
        email: p.userId.email || 'N/A',
        username: p.userId.username || '',
        isActive: p.userId.isActive !== false,
        enrollmentStatus: p.enrollmentStatus || 'Active',
        studentType: resolvedStudentType,
        college: p.collegeId ? { id: p.collegeId._id, name: p.collegeId.name, code: p.collegeId.code } : null,
        batch: p.batchId ? { id: p.batchId._id, name: p.batchId.name, code: p.batchId.code } : null,
        department: p.department || (p.batchId && p.batchId.department) || '',
        courses: [],
        domains: new Set(),
        enrolledAt: p.createdAt || p.userId.createdAt
      });
    }

    const s = studentMap.get(key);

    // Active LMS course (Strictly for LMS students only; College students have their batch course in CollegeTrainingEnrollment)
    if (isLmsStudent && p.enrolledCourseId) {
      const c = p.enrolledCourseId;
      let domain = 'Software Engineering';
      const cTitle = (c.title || '').trim().toUpperCase();
      const pDom = (p.domain || '').trim().toLowerCase();
      if (cTitle === 'JAVA' || pDom === 'java') domain = 'Java';
      else if (cTitle === 'PYTHON' || pDom === 'python') domain = 'Python';
      else if (cTitle.includes('FEMN') || cTitle.includes('STACK') || pDom.includes('fullstack') || pDom.includes('web')) domain = 'Full Stack Development';
      else if (cTitle.includes('SELENIUM') || pDom.includes('testing')) domain = 'Testing & Automation';
      else if (c.domain) domain = c.domain;
      else if (c.category) domain = c.category;

      s.domains.add(domain);
      const alreadyHas = s.courses.some(item => item.courseId.toString() === c._id.toString() && item.type === 'LMS');
      if (!alreadyHas) {
        s.courses.push({
          courseId: c._id,
          courseTitle: c.title,
          domain,
          type: 'LMS',
          status: 'ACTIVE'
        });
      }
    }

    // Historical completed courses (Strictly for LMS students; College student history is in college lifecycle)
    if (isLmsStudent && p.previousCourses && p.previousCourses.length > 0) {
      p.previousCourses.forEach(pc => {
        if (!pc.courseId) return;
        const domain = pc.domain || 'Software Development';
        s.domains.add(domain);
        const alreadyHas = s.courses.some(item => item.courseId.toString() === pc.courseId.toString());
        if (!alreadyHas) {
          s.courses.push({
            courseId: pc.courseId,
            courseTitle: pc.domain || 'Completed Course',
            domain,
            type: 'LMS',
            status: 'COMPLETED',
            completedAt: pc.completedAt
          });
        }
      });
    }
  });

  // B. Ingest CollegeTrainingEnrollment records without duplicating student profiles
  collegeEnrollments.forEach(enr => {
    if (!enr.studentId) return;
    const key = getStudentKey(enr.studentId, null, enr);

    if (!studentMap.has(key)) {
      studentMap.set(key, {
        permanentStudentId: enr.permanentStudentId || enr.studentId.studentId || key,
        userId: enr.studentId._id,
        name: enr.studentId.name || 'Unnamed Student',
        email: enr.studentId.email || 'N/A',
        username: enr.studentId.username || '',
        isActive: enr.studentId.isActive !== false,
        studentType: 'COLLEGE_TRAINING',
        college: enr.collegeId ? { id: enr.collegeId._id, name: enr.collegeId.name, code: enr.collegeId.code } : null,
        batch: enr.collegeTrainingBatchId ? { id: enr.collegeTrainingBatchId._id, name: enr.collegeTrainingBatchId.name, code: enr.collegeTrainingBatchId.code } : null,
        department: enr.collegeTrainingBatchId ? enr.collegeTrainingBatchId.department : '',
        courses: [],
        domains: new Set(),
        enrolledAt: enr.createdAt || enr.studentId.createdAt
      });
    }

    const s = studentMap.get(key);

    // If student was already LMS and now also has college training, classify as BOTH
    if (s.studentType === 'LMS') {
      s.studentType = 'BOTH';
    }
    if (!s.college && enr.collegeId) {
      s.college = { id: enr.collegeId._id, name: enr.collegeId.name, code: enr.collegeId.code };
    }
    if (!s.batch && enr.collegeTrainingBatchId) {
      s.batch = { id: enr.collegeTrainingBatchId._id, name: enr.collegeTrainingBatchId.name, code: enr.collegeTrainingBatchId.code };
    }

    if (enr.courseId) {
      const c = enr.courseId;
      let domain = 'Software Engineering';
      const cTitle = (c.title || '').trim().toUpperCase();
      if (cTitle === 'JAVA') domain = 'Java';
      else if (cTitle === 'PYTHON') domain = 'Python';
      else if (cTitle.includes('FEMN') || cTitle.includes('STACK')) domain = 'Full Stack Development';
      else if (cTitle.includes('SELENIUM')) domain = 'Testing & Automation';
      else if (c.domain) domain = c.domain;
      else if (c.category) domain = c.category;

      s.domains.add(domain);
      const alreadyHas = s.courses.some(
        item => item.courseId.toString() === c._id.toString() && item.type === 'COLLEGE_TRAINING'
      );
      if (!alreadyHas) {
        s.courses.push({
          courseId: c._id,
          courseTitle: c.title,
          domain,
          type: 'COLLEGE_TRAINING',
          status: enr.status === 'COMPLETED' ? 'COMPLETED' : 'ACTIVE',
          enrollmentId: enr._id,
          completionDate: enr.completionDate
        });
      }
    }
  });

  const uniqueStudents = Array.from(studentMap.values()).map(s => ({
    ...s,
    domains: Array.from(s.domains)
  }));

  const totalUniqueStudents = uniqueStudents.length;

  // 1. Course-wise Student Distribution (Count of actual unique students per course)
  const courseDistributionMap = new Map();
  allCourses.forEach(c => {
    courseDistributionMap.set(c._id.toString(), {
      courseId: c._id,
      title: c.title,
      domain: c.category || 'General',
      totalStudents: 0,
      lmsCount: 0,
      collegeCount: 0,
      activeCount: 0,
      completedCount: 0
    });
  });

  uniqueStudents.forEach(stu => {
    stu.courses.forEach(c => {
      const cId = c.courseId.toString();
      let record = courseDistributionMap.get(cId);
      if (!record) {
        record = {
          courseId: c.courseId,
          title: c.courseTitle,
          domain: c.domain || 'General',
          totalStudents: 0,
          lmsCount: 0,
          collegeCount: 0,
          activeCount: 0,
          completedCount: 0
        };
        courseDistributionMap.set(cId, record);
      }
      if (c.type === 'LMS') {
        record.lmsCount += 1;
        record.totalStudents += 1; // Course counts represent LMS regular enrollments
        if (c.status === 'ACTIVE' && stu.isActive !== false) record.activeCount += 1;
        if (c.status === 'COMPLETED') record.completedCount += 1;
      } else if (c.type === 'COLLEGE_TRAINING') {
        record.collegeCount += 1;
      }
    });
  });

  const courseDistribution = Array.from(courseDistributionMap.values())
    .filter(c => c.totalStudents > 0)
    .sort((a, b) => b.totalStudents - a.totalStudents);

  // 2. Domain-wise Distribution (Unique students per technical domain)
  const domainMap = new Map();
  uniqueStudents.forEach(stu => {
    stu.domains.forEach(d => {
      const dName = (d || 'General').trim();
      domainMap.set(dName, (domainMap.get(dName) || 0) + 1);
    });
  });
  const totalDomainStudents = Array.from(domainMap.values()).reduce((sum, count) => sum + count, 0);

  const domainDistribution = Array.from(domainMap.entries()).map(([domain, count], idx) => ({
    id: `domain-${idx}`,
    name: domain,
    domain,
    count,
    percentage: totalDomainStudents > 0 ? Math.round((count / totalDomainStudents) * 100) : 0,
    overallPercentage: totalUniqueStudents > 0 ? Math.round((count / totalUniqueStudents) * 100) : 0,
    color: ['#10B981', '#8B2BE2', '#3B82F6', '#EC4899', '#F59E0B', '#06B6D4', '#6366F1'][idx % 7]
  })).sort((a, b) => b.count - a.count);

  // 3. College-wise Distribution
  const collegeMap = new Map();
  uniqueStudents.forEach(stu => {
    if (stu.college && stu.college.name) {
      const cName = stu.college.name;
      collegeMap.set(cName, (collegeMap.get(cName) || 0) + 1);
    }
  });
  const collegeDistribution = Array.from(collegeMap.entries()).map(([collegeName, count], idx) => ({
    id: `college-${idx}`,
    name: collegeName,
    collegeName,
    count,
    percentage: totalUniqueStudents > 0 ? Math.round((count / totalUniqueStudents) * 100) : 0,
    color: ['#8B2BE2', '#3B82F6', '#10B981', '#EC4899', '#F59E0B'][idx % 5]
  })).sort((a, b) => b.count - a.count);

  // 4. Batch-wise Distribution
  const batchMap = new Map();
  uniqueStudents.forEach(stu => {
    if (stu.batch && stu.batch.name) {
      const bName = stu.batch.name;
      batchMap.set(bName, (batchMap.get(bName) || 0) + 1);
    }
  });
  const batchDistribution = Array.from(batchMap.entries()).map(([batchName, count], idx) => ({
    id: `batch-${idx}`,
    name: batchName,
    batchName,
    count,
    color: ['#8B2BE2', '#3B82F6', '#10B981', '#EC4899', '#F59E0B'][idx % 5]
  })).sort((a, b) => b.count - a.count);

  // 5. Student Enrollment Summary
  let totalActiveEnrollments = 0;
  let totalCompletedEnrollments = 0;
  let lmsStudentsCount = 0;
  let collegeStudentsCount = 0;

  uniqueStudents.forEach(stu => {
    const isLms = stu.studentType === 'LMS' || stu.courses.some(c => c.type === 'LMS');
    const isCollege = stu.studentType === 'COLLEGE_TRAINING' || stu.courses.some(c => c.type === 'COLLEGE_TRAINING') || Boolean(stu.college);

    if (isLms) lmsStudentsCount++;
    if (isCollege) collegeStudentsCount++;

    stu.courses.forEach(c => {
      // Active Enrollments must strictly be COUNT of valid ACTIVE LMS student-course enrollment records
      if (c.type === 'LMS') {
        if (c.status === 'ACTIVE' && stu.isActive !== false) totalActiveEnrollments++;
        if (c.status === 'COMPLETED') totalCompletedEnrollments++;
      }
    });
  });

  const totalEnrollmentsRecorded = totalActiveEnrollments + totalCompletedEnrollments;
  const enrollmentSummary = {
    totalUniqueStudents,
    totalActiveEnrollments,
    totalCompletedEnrollments,
    lmsStudentsCount,
    collegeStudentsCount,
    activePercentage: totalEnrollmentsRecorded > 0 ? Math.round((totalActiveEnrollments / totalEnrollmentsRecorded) * 100) : 100
  };

  // 6. Top Courses (Ranked by actual LMS unique students)
  const topCourses = courseDistribution
    .filter(c => c.totalStudents > 0)
    .sort((a, b) => b.totalStudents - a.totalStudents)
    .map((c, idx) => ({
      id: c.courseId,
      name: c.title,
      count: c.totalStudents,
      domain: c.domain,
      lmsCount: c.lmsCount,
      collegeCount: c.collegeCount,
      activeCount: c.activeCount,
      completedCount: c.completedCount,
      color: ['#8B2BE2', '#3B82F6', '#10B981', '#EC4899', '#F59E0B', '#06B6D4', '#6366F1', '#14B8A6'][idx % 8]
    }));

  // 7. Filter Options from actual records
  const availableCourses = courseDistribution.map(c => ({ id: c.courseId, title: c.title }));
  const availableDomains = domainDistribution.map(d => d.domain);
  const availableColleges = collegeDistribution.map(c => c.collegeName);
  const availableBatches = batchDistribution.map(b => b.batchName);

  return {
    totalStudents: totalUniqueStudents,
    totalUniqueStudents,
    totalDomainStudents,
    courseDistribution,
    domainDistribution,
    collegeDistribution,
    batchDistribution,
    enrollmentSummary,
    topCourses,
    students: uniqueStudents,
    filters: {
      courses: availableCourses,
      domains: availableDomains,
      colleges: availableColleges,
      batches: availableBatches,
      types: ['All', 'LMS', 'COLLEGE_TRAINING', 'BOTH'],
      statuses: ['All', 'Active', 'Completed']
    }
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. MAIN STUDENT ANALYTICS (Live Database Only)
// ═══════════════════════════════════════════════════════════════════════════
exports.getMainOverviewAnalytics = async (req, res) => {
  try {
    const analytics = await buildDatabaseStudentAnalytics();

    // Empty state safety: If 0 students, return clean empty payload
    if (analytics.totalUniqueStudents === 0) {
      return res.json({
        success: true,
        data: {
          isEmpty: true,
          totalStudents: 0,
          totalUniqueStudents: 0,
          courseDistribution: [],
          domainDistribution: [],
          collegeDistribution: [],
          batchDistribution: [],
          topCourses: [],
          enrollmentSummary: {
            totalUniqueStudents: 0,
            totalActiveEnrollments: 0,
            totalCompletedEnrollments: 0,
            lmsStudentsCount: 0,
            collegeStudentsCount: 0,
            activePercentage: 0
          },
          students: [],
          filters: {
            courses: [],
            domains: [],
            colleges: [],
            batches: [],
            types: ['All'],
            statuses: ['All']
          }
        }
      });
    }

    return res.json({
      success: true,
      data: {
        isEmpty: false,
        ...analytics
      }
    });
  } catch (err) {
    console.error('getMainOverviewAnalytics error:', err);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve database student analytics: ' + err.message
    });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// 2. COURSE-SPECIFIC ANALYTICS (Live Student Enrollments & Financials)
// ═══════════════════════════════════════════════════════════════════════════
exports.getCourseAnalytics = async (req, res) => {
  try {
    const { courseId } = req.query;
    const analytics = await buildDatabaseStudentAnalytics();

    const FeePlan = require('../models/FeePlan');
    const PaymentTransaction = require('../models/PaymentTransaction');
    const Module = require('../models/Module');
    const StudentModuleStatus = require('../models/StudentModuleStatus');

    // 1. Fetch live courses, fee plans, verified transactions, LMS batches, and course modules
    const [allCourses, feePlans, verifiedTxns, lmsBatches, allModules] = await Promise.all([
      Course.find({ isActive: { $ne: false } }).select('title category domain slug level').lean(),
      FeePlan.find({ category: 'Courses' }).lean(),
      PaymentTransaction.find({ category: 'Courses', status: 'Verified' }).lean(),
      Batch.find({ batchType: 'LMS', collegeId: null }).populate('studentIds', 'studentId name email').lean(),
      Module.find({ isArchived: { $ne: true } }).select('_id courseId domain').lean()
    ]);

    // 2. Filter students if courseId provided
    // STRICT REQUIREMENT: Only active, verified LMS / Course Management students belong to regular Course Analytics!
    // Internship-only and College Training-only students must NEVER appear here unless they have an actual LMS course enrollment.
    let filteredStudents = analytics.students.filter(
      s =>
        s.studentType !== 'INTERNSHIP' &&
        (s.studentType === 'LMS' || s.studentType === 'BOTH' || (s.courses && s.courses.some(c => c.type === 'LMS')))
    );
    if (courseId) {
      filteredStudents = filteredStudents.filter(s =>
        s.courses.some(c => c.courseId.toString() === courseId && c.type === 'LMS')
      );
    }

    // 3. Strictly isolate eligible LMS students and filter financial records
    // Exclude any college training students or payments from regular course analytics
    const lmsUserIdSet = new Set(filteredStudents.map(s => s.userId ? s.userId.toString() : ''));
    const lmsStudentCodeSet = new Set(filteredStudents.map(s => (s.permanentStudentId || '').trim().toUpperCase()).filter(Boolean));

    // Strictly filter fee plans to eligible LMS course students only
    const lmsFeePlans = feePlans.filter(f => {
      const uid = f.studentId ? f.studentId.toString() : '';
      const code = (f.studentCode || '').trim().toUpperCase();
      return lmsUserIdSet.has(uid) || lmsStudentCodeSet.has(code);
    });

    // Strictly filter verified transactions to eligible LMS course students only
    const lmsVerifiedTxns = verifiedTxns.filter(t => {
      const uid = t.studentId ? t.studentId.toString() : '';
      return lmsUserIdSet.has(uid);
    });

    // Build course -> moduleIds map and fetch completed StudentModuleStatus records for LMS students
    const courseModulesMap = new Map();
    const domainModulesMap = new Map();
    allModules.forEach(m => {
      const mId = m._id.toString();
      if (m.courseId) {
        const cKey = m.courseId.toString();
        if (!courseModulesMap.has(cKey)) courseModulesMap.set(cKey, new Set());
        courseModulesMap.get(cKey).add(mId);
      }
      if (m.domain) {
        const dKey = m.domain.trim().toLowerCase();
        if (!domainModulesMap.has(dKey)) domainModulesMap.set(dKey, new Set());
        domainModulesMap.get(dKey).add(mId);
      }
    });

    const lmsUserObjectIds = filteredStudents.map(s => s.userId).filter(Boolean);
    const completedModuleStatuses = lmsUserObjectIds.length > 0
      ? await StudentModuleStatus.find({ studentId: { $in: lmsUserObjectIds }, status: 'completed' })
          .select('studentId moduleId courseId')
          .lean()
      : [];

    const completedModulesByStudent = new Map();
    completedModuleStatuses.forEach(st => {
      const uid = st.studentId ? st.studentId.toString() : '';
      if (!uid || !st.moduleId) return;
      if (!completedModulesByStudent.has(uid)) completedModulesByStudent.set(uid, new Set());
      completedModulesByStudent.get(uid).add(st.moduleId.toString());
    });

    // Deduplicate FeePlans by (studentCode/studentId + programName/courseId) so students who switched courses keep each course's plan separate
    const uniquePlansMap = new Map();
    lmsFeePlans.forEach(f => {
      const code = (f.studentCode || (f.studentId ? f.studentId.toString() : '')).trim().toUpperCase();
      const progKey = (f.courseId ? f.courseId.toString() : (f.programName || f.domain || '')).trim().toLowerCase();
      if (!code) return;
      const compositeKey = `${code}::${progKey}`;
      if (!uniquePlansMap.has(compositeKey) || (f.totalPaid > 0 && !uniquePlansMap.get(compositeKey).totalPaid)) {
        uniquePlansMap.set(compositeKey, f);
      }
    });

    // 4. Build dynamic Course-Wise Performance Map
    // STRICT REQUIREMENT: Only actual admin-created courses from database!
    // No dummy or hardcoded course rows (C / C++, JavaScript, React, Data Science, AI / ML, Cloud Computing, etc.)
    const coursePerformanceMap = new Map();

    allCourses.forEach(c => {
      const cId = c._id.toString();
      const courseTitle = c.title || 'Course';
      coursePerformanceMap.set(cId, {
        id: cId,
        courseId: cId,
        domain: courseTitle,
        courseTitle: courseTitle,
        domainCategory: c.domain || c.category || courseTitle,
        enrolled: 0,
        active: 0,
        completed: 0,
        pending: 0,
        totalFees: 0,
        collected: 0,
        pendingReceivables: 0,
        completionRate: 0,
        studentList: []
      });
    });

    // Populate enrolled & active students per course from filteredStudents
    filteredStudents.forEach(stu => {
      const primaryCourse = stu.courses?.[0];
      let matchedCId = primaryCourse ? primaryCourse.courseId?.toString() : null;

      if (!matchedCId || !coursePerformanceMap.has(matchedCId)) {
        const found = allCourses.find(c =>
          c.title.toLowerCase() === (primaryCourse?.courseTitle || '').toLowerCase() ||
          (primaryCourse?.domain && c.title.toLowerCase().includes(primaryCourse.domain.toLowerCase()))
        );
        if (found) matchedCId = found._id.toString();
      }

      if (matchedCId && coursePerformanceMap.has(matchedCId)) {
        const rec = coursePerformanceMap.get(matchedCId);
        rec.enrolled += 1;
        const isCompleted = primaryCourse
          ? primaryCourse.status === 'COMPLETED'
          : (!stu.courses?.some(c => c.status === 'ACTIVE') && stu.courses?.some(c => c.status === 'COMPLETED'));
        if (isCompleted) {
          rec.completed += 1;
        } else {
          rec.active += 1;
        }
        rec.pending = rec.enrolled - rec.completed;
        rec.studentList.push({
          id: stu.userId,
          name: stu.name,
          studentId: stu.permanentStudentId,
          email: stu.email
        });
      }
    });

    // Compute fee totals strictly from eligible LMS unique FeePlans
    uniquePlansMap.forEach(plan => {
      let matchedCId = plan.courseId ? plan.courseId.toString() : null;
      if (!matchedCId || !coursePerformanceMap.has(matchedCId)) {
        const pName = (plan.programName || plan.domain || '').toLowerCase();
        const found = allCourses.find(c =>
          pName.includes(c.title.toLowerCase()) || c.title.toLowerCase().includes(pName)
        );
        if (found) matchedCId = found._id.toString();
      }

      if (matchedCId && coursePerformanceMap.has(matchedCId)) {
        coursePerformanceMap.get(matchedCId).totalFees += (plan.totalAgreedFee || 0);
      }
    });

    // Compute collected totals strictly from verified LMS transactions
    lmsVerifiedTxns.forEach(txn => {
      let matchedCId = txn.courseId ? txn.courseId.toString() : null;
      if (!matchedCId || !coursePerformanceMap.has(matchedCId)) {
        const pName = (txn.programName || txn.domain || '').toLowerCase();
        const found = allCourses.find(c =>
          pName.includes(c.title.toLowerCase()) || c.title.toLowerCase().includes(pName)
        );
        if (found) matchedCId = found._id.toString();
      }

      if (matchedCId && coursePerformanceMap.has(matchedCId)) {
        coursePerformanceMap.get(matchedCId).collected += (txn.amount || 0);
      }
    });

    // Calculate pending receivables & completion rate for each actual course
    let grandTotalFees = 0;
    let grandCollected = 0;
    let grandPending = 0;
    let grandEnrolled = 0;
    let grandActive = 0;
    let grandCompleted = 0;

    coursePerformanceMap.forEach(rec => {
      rec.pendingReceivables = Math.max(0, rec.totalFees - rec.collected);
      rec.completionRate = rec.enrolled > 0 ? Math.round((rec.completed / rec.enrolled) * 100) : 0;

      grandTotalFees += rec.totalFees;
      grandCollected += rec.collected;
      grandPending += rec.pendingReceivables;
      grandEnrolled += rec.enrolled;
      grandActive += rec.active;
      grandCompleted += rec.completed;
    });

    // Sort by enrolled count descending
    const domainWisePerformance = Array.from(coursePerformanceMap.values()).sort((a, b) => {
      if (b.enrolled !== a.enrolled) return b.enrolled - a.enrolled;
      return b.totalFees - a.totalFees;
    });

    // 6. DYNAMIC PEAK COURSE CALCULATION (Highest active enrollment)
    const activeDomains = domainWisePerformance.filter(d => d.enrolled > 0);
    const topPerformer = activeDomains.length > 0 ? activeDomains[0] : domainWisePerformance[0];

    const peakCourse = {
      title: topPerformer?.courseTitle || topPerformer?.domain || 'JAVA',
      domain: topPerformer?.domain || 'Java',
      enrolledCount: topPerformer?.enrolled || 0,
      activeCount: topPerformer?.active || 0,
      totalFees: topPerformer?.totalFees || 0,
      collectedAmount: topPerformer?.collected || 0,
      pendingAmount: topPerformer?.pendingReceivables || 0,
      completionRate: topPerformer?.completionRate || 0,
      status: 'Active Program'
    };

    // 7. Construct detailed studentRows (single source of truth for active LMS enrollments & fees)
    const studentRows = filteredStudents.map(s => {
      const primaryCourse = s.courses?.[0];
      const activeCourseIdStr = primaryCourse?.courseId?.toString() || '';
      const activeCourseTitleLower = (primaryCourse?.courseTitle || '').trim().toLowerCase();
      const sCodeUpper = (s.permanentStudentId || '').trim().toUpperCase();

      const studentPlans = Array.from(uniquePlansMap.values()).filter(f =>
        (sCodeUpper && (f.studentCode || '').trim().toUpperCase() === sCodeUpper) ||
        (f.studentId && s.userId && f.studentId.toString() === s.userId.toString()) ||
        (f.studentName && s.name && f.studentName.toLowerCase() === s.name.toLowerCase())
      );

      // Prefer the FeePlan matching the student's current active course
      const matchingPlan = studentPlans.find(f =>
        (activeCourseIdStr && f.courseId && f.courseId.toString() === activeCourseIdStr) ||
        (activeCourseTitleLower && (f.programName || '').trim().toLowerCase() === activeCourseTitleLower)
      ) || studentPlans[studentPlans.length - 1] || null;

      let courseTitle = primaryCourse?.courseTitle || matchingPlan?.programName;
      const matchedCourse = allCourses.find(c =>
        c._id.toString() === activeCourseIdStr ||
        c.title.toLowerCase() === (courseTitle || '').toLowerCase()
      );
      courseTitle = matchedCourse?.title || courseTitle || 'JAVA';
      const dName = courseTitle;
      const sAgreed = matchingPlan ? matchingPlan.totalAgreedFee : (dName.toLowerCase().includes('python') ? 11999 : 24000);
      
      // Calculate verified collections strictly for this LMS student's active course / matched FeePlan
      const studentTxns = lmsVerifiedTxns.filter(t => {
        if (t.studentId?.toString() !== s.userId?.toString()) return false;
        if (matchingPlan && t.feePlanId) {
          return t.feePlanId.toString() === matchingPlan._id.toString();
        }
        if (activeCourseIdStr && t.courseId) {
          return t.courseId.toString() === activeCourseIdStr;
        }
        if (activeCourseTitleLower && t.programName) {
          return t.programName.trim().toLowerCase() === activeCourseTitleLower;
        }
        return true;
      });
      const txnCollected = studentTxns.reduce((sum, t) => sum + (t.amount || 0), 0);
      const isPlanMarkedPaid = matchingPlan?.paymentStatus === 'Paid';
      const sCollected = isPlanMarkedPaid ? Math.max(txnCollected, sAgreed) : txnCollected;
      const sPending = isPlanMarkedPaid ? 0 : Math.max(0, sAgreed - sCollected);
      const pStatus = sPending === 0 && sAgreed > 0 ? 'Paid' : sCollected > 0 ? 'Partial' : 'Pending';

      const isBatch = Boolean(s.batch && s.batch.name);
      const batchName = isBatch ? s.batch.name : 'Individual Assignment';
      const assignmentType = isBatch ? 'Batch Cohort' : 'Individual Assignment';
      const isRowCompleted = primaryCourse
        ? primaryCourse.status === 'COMPLETED'
        : (!s.courses?.some(c => c.status === 'ACTIVE') && s.courses?.some(c => c.status === 'COMPLETED'));

      // Real module-completion progress (0% for new students; fills to 100% as course modules are completed)
      const courseDomainKey = (matchedCourse?.domain || matchedCourse?.slug || dName || '').trim().toLowerCase();
      const courseModuleSet = (activeCourseIdStr && courseModulesMap.get(activeCourseIdStr)) ||
        (courseDomainKey && domainModulesMap.get(courseDomainKey)) ||
        new Set();
      const studentCompletedSet = completedModulesByStudent.get(s.userId?.toString() || '') || new Set();
      let completedModuleCount = 0;
      courseModuleSet.forEach(mId => {
        if (studentCompletedSet.has(mId)) completedModuleCount += 1;
      });
      const allCourseModulesCompleted = courseModuleSet.size > 0 && completedModuleCount >= courseModuleSet.size;
      const planCourseStatus = matchingPlan?.courseStatus || '';
      const isDiscontinued = s.isActive === false ||
        s.enrollmentStatus === 'Discontinued' ||
        s.enrollmentStatus === 'Course Discontinued' ||
        planCourseStatus === 'Course Discontinued' ||
        matchingPlan?.status === 'Discontinued';
      const isStudentCompleted = !isDiscontinued && (
        allCourseModulesCompleted ||
        isRowCompleted ||
        s.enrollmentStatus === 'Completed' ||
        s.enrollmentStatus === 'Course Completed' ||
        planCourseStatus === 'Course Completed'
      );
      const resolvedRowStatus = isDiscontinued ? 'Discontinued' : (isStudentCompleted ? 'Completed' : 'Active');

      const realProgressPercentage = courseModuleSet.size > 0
        ? Math.min(100, Math.round((completedModuleCount / courseModuleSet.size) * 100))
        : (isStudentCompleted ? 100 : 0);

      return {
        id: s.userId || s._id,
        name: s.name,
        studentName: s.name,
        studentId: s.permanentStudentId || 'STU',
        email: s.email,
        courseTitle: primaryCourse?.courseTitle || matchingPlan?.programName || dName,
        courseId: activeCourseIdStr,
        domain: dName,
        college: 'Stack Queue Institute',
        batchName,
        assignmentType,
        status: resolvedRowStatus,
        paymentStatus: pStatus,
        totalFee: sAgreed,
        collectedFee: sCollected,
        pendingFee: sPending,
        progressPercentage: realProgressPercentage
      };
    });

    // Synchronize coursePerformanceMap financial & completion totals directly from active studentRows
    // so Course Analytics, Completion Rate, and Payment Analytics match to the exact rupee and student
    coursePerformanceMap.forEach(rec => {
      rec.totalFees = 0;
      rec.collected = 0;
      rec.active = 0;
      rec.completed = 0;
      rec.discontinued = 0;
      rec.pending = 0;
      rec.paidStudentsCount = 0;
      rec.partiallyPaidStudentsCount = 0;
      rec.pendingPaymentStudentsCount = 0;
    });
    studentRows.forEach(sr => {
      let matchedCId = sr.courseId && coursePerformanceMap.has(sr.courseId) ? sr.courseId : null;
      if (!matchedCId) {
        const found = allCourses.find(c => c.title.toLowerCase() === (sr.courseTitle || '').toLowerCase());
        if (found) matchedCId = found._id.toString();
      }
      if (matchedCId && coursePerformanceMap.has(matchedCId)) {
        const rec = coursePerformanceMap.get(matchedCId);
        rec.totalFees += (sr.totalFee || 0);
        rec.collected += (sr.collectedFee || 0);
        if (sr.status === 'Completed') rec.completed += 1;
        else if (sr.status === 'Discontinued') rec.discontinued += 1;
        else rec.active += 1;

        if (sr.paymentStatus === 'Paid') rec.paidStudentsCount += 1;
        else if (sr.paymentStatus === 'Partial') rec.partiallyPaidStudentsCount += 1;
        else rec.pendingPaymentStudentsCount += 1;
      }
    });

    grandTotalFees = 0;
    grandCollected = 0;
    grandPending = 0;
    grandActive = 0;
    grandCompleted = 0;
    coursePerformanceMap.forEach(rec => {
      rec.pending = Math.max(0, rec.enrolled - rec.completed - rec.discontinued);
      rec.completionRate = rec.enrolled > 0 ? Math.round((rec.completed / rec.enrolled) * 100) : 0;
      rec.pendingReceivables = Math.max(0, rec.totalFees - rec.collected);
      rec.paymentCollectionRate = rec.totalFees > 0 ? Math.round((rec.collected / rec.totalFees) * 100) : 0;
      grandTotalFees += rec.totalFees;
      grandCollected += rec.collected;
      grandPending += rec.pendingReceivables;
      grandActive += rec.active;
      grandCompleted += rec.completed;
    });
    const grandDiscontinued = studentRows.filter(s => s.status === 'Discontinued').length;
    const paidStudentsCount = studentRows.filter(s => s.paymentStatus === 'Paid').length;
    const partiallyPaidStudentsCount = studentRows.filter(s => s.paymentStatus === 'Partial').length;
    const unpaidStudentsCount = studentRows.filter(s => s.paymentStatus === 'Pending').length;
    const paymentCollectionRate = grandTotalFees > 0 ? Math.round((grandCollected / grandTotalFees) * 100) : 0;

    // 8. Financial Comparison Array for 3-Bar Chart
    const domainComparison = activeDomains.map(d => ({
      name: d.courseTitle || d.domain,
      domain: d.courseTitle || d.domain,
      totalAgreed: d.totalFees,
      collected: d.collected,
      pending: d.pendingReceivables,
      studentCount: d.enrolled,
      students: studentRows.filter(s => s.domain === d.domain || s.courseTitle === d.courseTitle)
    }));

    // Status distributions (Academic Completion independent of Payment Status)
    const statusDistribution = [
      { name: 'Active', count: grandActive, color: '#8B2BE2' },
      { name: 'Completed', count: grandCompleted, color: '#10B981' },
      { name: 'Discontinued', count: grandDiscontinued, color: '#F43F5E' }
    ];

    const paymentStatusDistribution = [
      { name: 'Paid in Full', count: studentRows.filter(s => s.paymentStatus === 'Paid').length, color: '#10B981' },
      { name: 'Partial Payment', count: studentRows.filter(s => s.paymentStatus === 'Partial').length, color: '#3B82F6' },
      { name: 'Payment Pending', count: studentRows.filter(s => s.paymentStatus === 'Pending').length, color: '#F59E0B' }
    ];

    const domainDistribution = activeDomains.map((d, i) => ({
      id: `domain-${i}`,
      name: d.courseTitle || d.domain,
      domain: d.courseTitle || d.domain,
      count: d.enrolled,
      percentage: grandEnrolled > 0 ? Math.round((d.enrolled / grandEnrolled) * 100) : 0,
      color: ['#2563EB', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899', '#06B6D4'][i % 6]
    }));

    const courseDistribution = allCourses.map(c => {
      const cId = c._id.toString();
      const courseBatches = lmsBatches.filter(b => b.courseId?.toString() === cId);
      const batchStudentUserIds = new Set();
      const batchesList = courseBatches.map(b => {
        const bStudents = b.studentIds || [];
        bStudents.forEach(stu => batchStudentUserIds.add(stu._id?.toString() || stu.toString()));
        return {
          id: b._id.toString(),
          batchId: b._id.toString(),
          name: b.name,
          batchName: b.name,
          code: b.code,
          batchCode: b.code,
          studentCount: bStudents.length
        };
      });

      // Individual assignments: students whose active primary course is c without an LMS batch (or not part of courseBatches)
      const individualStudents = filteredStudents.filter(s =>
        s.courses?.[0]?.courseId?.toString() === cId &&
        s.courses?.[0]?.type === 'LMS' &&
        (!s.batch || !courseBatches.some(b => b._id.toString() === s.batch?.id?.toString()))
      );

      const allUniqueStudentIds = new Set([
        ...Array.from(batchStudentUserIds),
        ...individualStudents.map(s => s.userId.toString())
      ]);
      const totalUniqueCount = allUniqueStudentIds.size;

      const matchingDomain = domainWisePerformance.find(d =>
        d.courseId === cId ||
        (d.courseTitle && d.courseTitle.toLowerCase() === c.title.toLowerCase()) ||
        (d.domain && d.domain.toLowerCase() === c.title.toLowerCase())
      );

      return {
        id: cId,
        courseId: cId,
        title: c.title,
        domain: c.domain || c.category || c.title,
        count: totalUniqueCount,
        totalStudents: totalUniqueCount,
        batchCount: batchesList.length,
        batches: batchesList,
        batchStudentCount: batchStudentUserIds.size,
        individualStudentCount: individualStudents.length,
        individualStudents: individualStudents.map(s => ({
          id: s.userId,
          studentId: s.permanentStudentId,
          name: s.name,
          email: s.email
        })),
        totalAgreed: matchingDomain ? matchingDomain.totalFees : 0,
        collected: matchingDomain ? matchingDomain.collected : 0,
        pending: matchingDomain ? matchingDomain.pendingReceivables : 0
      };
    }).sort((a, b) => b.count - a.count);

    return res.json({
      success: true,
      data: {
        totalCourses: allCourses.length,
        totalCatalogCourses: allCourses.length,
        totalStudents: grandEnrolled,
        totalEnrolled: grandEnrolled,
        activeLearners: grandActive,
        completedLearners: grandCompleted,
        completionRate: grandEnrolled > 0 ? Math.round((grandCompleted / grandEnrolled) * 100) : 0,
        peakCourse,
        domainWisePerformance,
        domainStats: domainWisePerformance,
        courseDistribution,
        domainDistribution,
        domainComparison,
        statusDistribution,
        enrollmentStatusDistribution: statusDistribution,
        paymentStatusDistribution,
        financials: {
          totalFees: grandTotalFees,
          totalAgreed: grandTotalFees,
          collectedAmount: grandCollected,
          totalCollected: grandCollected,
          pendingAmount: grandPending,
          totalPending: grandPending,
          paymentCollectionRate
        },
        paymentAnalytics: {
          totalStudents: grandEnrolled,
          paidStudentsCount,
          partiallyPaidStudentsCount,
          pendingStudentsCount: unpaidStudentsCount,
          totalExpectedFees: grandTotalFees,
          totalFeesCollected: grandCollected,
          totalPendingFees: grandPending,
          paymentCollectionRate
        },
        academicAnalytics: {
          enrolled: grandEnrolled,
          active: grandActive,
          completed: grandCompleted,
          discontinued: grandDiscontinued,
          completionRate: grandEnrolled > 0 ? Math.round((grandCompleted / grandEnrolled) * 100) : 0
        },
        students: filteredStudents,
        studentRows,
        filters: {
          courses: allCourses.map(c => ({ id: c._id, title: c.title })),
          domains: domainWisePerformance.map(d => d.domain),
          paymentStatuses: ['All', 'Paid', 'Partial', 'Pending']
        }
      }
    });
  } catch (err) {
    console.error('getCourseAnalytics error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// 3. COLLEGE TRAINING ANALYTICS (Live Partner Batches & Colleges)
// ═══════════════════════════════════════════════════════════════════════════
exports.getCollegeTrainingAnalytics = async (req, res) => {
  try {
    const { collegeName, batchName } = req.query;
    const analytics = await buildDatabaseStudentAnalytics();

    let collegeStudents = analytics.students.filter(
      s => s.studentType === 'COLLEGE_TRAINING' || s.studentType === 'BOTH'
    );

    if (collegeName) {
      collegeStudents = collegeStudents.filter(s => s.college && s.college.name === collegeName);
    }
    if (batchName) {
      collegeStudents = collegeStudents.filter(s => s.batch && s.batch.name === batchName);
    }

    // Fetch batches with college and trainer info to populate real table rows
    const batches = await Batch.find({ collegeId: { $ne: null } })
      .populate('collegeId', 'name city code')
      .populate('courseId', 'title category')
      .populate('trainerId', 'name email')
      .lean();

    const tableRows = batches.map(b => {
      const batchStudentCount = (b.studentIds && b.studentIds.length) || 0;
      return {
        id: b._id,
        collegeName: b.collegeId?.name || 'Partner College',
        city: b.collegeId?.city || 'Tamil Nadu',
        programName: b.courseId?.title || b.department || 'College Training',
        batchName: b.name,
        department: b.department || 'Engineering',
        assignedTutor: b.trainerId?.name || 'Assigned Trainer',
        startDate: b.startDate || b.createdAt,
        endDate: b.endDate || b.createdAt,
        enrolledStudents: batchStudentCount,
        attendanceRate: 0,
        agreedFee: 0,
        paidFee: 0,
        status: b.status || 'Active'
      };
    });

    const totalColleges = analytics.collegeDistribution.length;
    const totalBatches = analytics.batchDistribution.length;
    const totalStudents = collegeStudents.length;

    const studentRows = collegeStudents.map(s => {
      const primaryCourse = s.courses.find(c => c.type === 'COLLEGE_TRAINING') || s.courses[0];
      return {
        id: s.userId,
        studentId: s.permanentStudentId,
        name: s.name,
        email: s.email,
        username: s.username,
        collegeName: s.college?.name || 'Partner College',
        collegeCode: s.college?.code || '',
        trainingName: primaryCourse?.courseTitle || s.batch?.name || 'College Training',
        batchName: s.batch?.name || 'College Batch',
        department: s.department || 'Engineering',
        trainingProgress: primaryCourse?.progressPercentage || 0,
        moduleCompletion: primaryCourse?.status === 'COMPLETED' ? 'Completed' : 'In Progress',
        attendance: 0,
        status: primaryCourse?.status === 'COMPLETED' ? 'Completed' : 'Active'
      };
    });

    return res.json({
      success: true,
      data: {
        totalColleges,
        totalBatches,
        totalStudents,
        attendanceRate: 0,
        financials: { totalAgreed: 0, totalPaid: 0, totalPending: 0 },
        collegeDistribution: analytics.collegeDistribution.map(c => ({
          name: c.collegeName,
          studentCount: c.count
        })),
        batchDistribution: analytics.batchDistribution.map(b => ({
          name: b.batchName,
          studentCount: b.count
        })),
        programDistribution: analytics.courseDistribution.map(c => ({
          name: c.title,
          studentCount: c.collegeCount || c.totalStudents
        })),
        statusDistribution: [
          { name: 'Active Cohort', count: totalStudents, color: '#EC4899' }
        ],
        tableRows,
        students: studentRows,
        filters: analytics.filters
      }
    });
  } catch (err) {
    console.error('getCollegeTrainingAnalytics error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// 4. INTERNSHIP ANALYTICS (Actual Database Records)
// ═══════════════════════════════════════════════════════════════════════════
exports.getInternshipAnalytics = async (req, res) => {
  try {
    const InternshipBatch = require('../models/InternshipBatch');
    const InternshipStudent = require('../models/InternshipStudent');
    const { courseName, domain, college, batchName, status } = req.query;

    const [internships, batches, allIntStudents] = await Promise.all([
      Internship.find({ isActive: true }).select('title domain stipend durationWeeks durationText').lean(),
      InternshipBatch.find().sort({ createdAt: -1 }).lean(),
      InternshipStudent.find()
        .populate('batchId', 'batchName batchCode courseName internshipDomain collegeName duration internshipStartDate internshipEndDate')
        .sort({ createdAt: -1 })
        .lean()
    ]);

    let studentRows = allIntStudents.map(s => {
      const b = s.batchId && typeof s.batchId === 'object' ? s.batchId : null;
      const resolvedCourse = s.courseName || b?.courseName || 'Internship';
      const resolvedDomain = s.internshipDomain || b?.internshipDomain || resolvedCourse;
      const resolvedBatch = s.batchName || b?.batchName || s.batchCode || 'Internship Batch';
      const resolvedCollege = s.college || b?.collegeName || 'Not Available';
      const resolvedDuration =
        (s.internshipStartDate && s.internshipEndDate ? `${s.internshipStartDate} - ${s.internshipEndDate}` : '') ||
        b?.duration ||
        '15 Days';
      const fee = Number(s.fee || 0);
      const collected = Number(s.paidAmount || 0);
      const pending = Number(s.pendingAmount ?? Math.max(0, fee - collected));
      const payStatus =
        s.paymentStatus === 'Fully Paid'
          ? 'Paid'
          : s.paymentStatus === 'Partially Paid'
          ? 'Partially Paid'
          : 'Unpaid';

      return {
        id: String(s._id),
        studentId: s.username || String(s._id).slice(-8).toUpperCase(),
        name: s.studentName,
        studentName: s.studentName,
        email: s.email,
        collegeName: resolvedCollege,
        courseName: resolvedCourse,
        internshipTitle: resolvedCourse,
        internshipDomain: resolvedDomain,
        domain: resolvedDomain,
        batchId: b?._id ? String(b._id) : (s.batchId ? String(s.batchId) : ''),
        batchName: resolvedBatch,
        duration: resolvedDuration,
        fee,
        totalAgreed: fee,
        collected,
        pending,
        paymentStatus: payStatus,
        status: payStatus,
        completion: Number(s.overallProgress || 0)
      };
    });

    // Collect filter options before applying query filters
    const filterCourses = Array.from(new Set(studentRows.map(r => r.courseName).filter(Boolean)));
    const filterDomains = Array.from(new Set(studentRows.map(r => r.internshipDomain).filter(Boolean)));
    const filterColleges = Array.from(new Set(studentRows.map(r => r.collegeName).filter(Boolean)));
    const filterBatches = Array.from(new Set(studentRows.map(r => r.batchName).filter(Boolean)));

    if (courseName && courseName !== 'All') {
      studentRows = studentRows.filter(r => r.courseName.toLowerCase() === courseName.toLowerCase());
    }
    if (domain && domain !== 'All') {
      studentRows = studentRows.filter(r => r.internshipDomain.toLowerCase() === domain.toLowerCase());
    }
    if (college && college !== 'All') {
      studentRows = studentRows.filter(r => r.collegeName.toLowerCase() === college.toLowerCase());
    }
    if (batchName && batchName !== 'All') {
      studentRows = studentRows.filter(r => r.batchName.toLowerCase() === batchName.toLowerCase());
    }
    if (status && status !== 'All') {
      studentRows = studentRows.filter(r => r.paymentStatus.toLowerCase() === status.toLowerCase());
    }

    const totalAgreed = studentRows.reduce((s, r) => s + r.fee, 0);
    const totalPaid = studentRows.reduce((s, r) => s + (r.paymentStatus === 'Paid' ? r.fee : r.collected), 0);
    const totalPending = Math.max(0, totalAgreed - totalPaid);

    // Course / Track distribution
    const courseMap = new Map();
    studentRows.forEach(r => {
      const entry = courseMap.get(r.courseName) || {
        internshipId: r.courseName,
        title: r.courseName,
        name: r.courseName,
        domain: r.internshipDomain,
        enrolledCount: 0,
        studentCount: 0,
        totalAgreed: 0,
        collected: 0,
        pending: 0
      };
      entry.enrolledCount += 1;
      entry.studentCount += 1;
      entry.totalAgreed += r.fee;
      entry.collected += (r.paymentStatus === 'Paid' ? r.fee : r.collected);
      entry.pending = Math.max(0, entry.totalAgreed - entry.collected);
      courseMap.set(r.courseName, entry);
    });
    const internshipDistribution = Array.from(courseMap.values()).sort((a, b) => b.enrolledCount - a.enrolledCount);

    // Domain distribution
    const domMap = new Map();
    studentRows.forEach(r => {
      const entry = domMap.get(r.internshipDomain) || { name: r.internshipDomain, count: 0 };
      entry.count += 1;
      domMap.set(r.internshipDomain, entry);
    });
    const domainPalette = ['#10B981', '#3B82F6', '#8B2BE2', '#EC4899', '#F59E0B', '#06B6D4'];
    const domainDistribution = Array.from(domMap.values()).map((d, idx) => ({
      ...d,
      color: domainPalette[idx % domainPalette.length]
    }));

    const statusDistribution = [
      { name: 'Paid', count: studentRows.filter(r => r.paymentStatus === 'Paid').length, color: '#10B981' },
      { name: 'Unpaid', count: studentRows.filter(r => r.paymentStatus === 'Unpaid').length, color: '#64748B' },
      { name: 'Partially Paid', count: studentRows.filter(r => r.paymentStatus === 'Partially Paid').length, color: '#F59E0B' }
    ].filter(s => s.count > 0);

    const topCourse = internshipDistribution[0];
    const peakInternship = topCourse
      ? {
          title: topCourse.title,
          domain: topCourse.domain,
          enrolledCount: topCourse.enrolledCount,
          stipend: studentRows.find(r => r.courseName === topCourse.title)?.fee || 0
        }
      : { title: 'No Internship Batches', domain: '—', enrolledCount: 0, stipend: 0 };

    return res.json({
      success: true,
      data: {
        totalInternships: Math.max(internshipDistribution.length, batches.length),
        totalBatches: batches.length,
        totalFellows: studentRows.length,
        financials: {
          totalAgreed,
          totalFees: totalAgreed,
          collectedAmount: totalPaid,
          totalPaid,
          pendingAmount: totalPending,
          totalPending
        },
        peakInternship,
        internships,
        internshipDistribution,
        trackDistribution: internshipDistribution,
        domainDistribution,
        statusDistribution,
        studentRows,
        filters: {
          courses: filterCourses,
          domains: filterDomains,
          colleges: filterColleges,
          batches: filterBatches,
          paymentStatuses: ['All', 'Paid', 'Unpaid', 'Partially Paid']
        }
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// 5. PRODUCT & PROJECT ANALYTICS (Actual Database Records)
// ═══════════════════════════════════════════════════════════════════════════
exports.getProductAnalytics = async (req, res) => {
  try {
    const products = await Project.find().select('title category technologies difficulty xpReward progressPercentage status liveUrl githubUrl').lean();
    const productRows = products.map(p => ({
      id: p._id,
      title: p.title,
      category: p.category || 'Enterprise Software',
      technologies: p.technologies || [],
      difficulty: p.difficulty || 'Intermediate',
      xpReward: p.xpReward || 300,
      progressPercentage: p.progressPercentage || 100,
      status: p.status || 'Available',
      liveUrl: p.liveUrl || '',
      githubUrl: p.githubUrl || ''
    }));

    const catMap = {};
    const diffMap = {};
    const statusMap = {};
    productRows.forEach(p => {
      catMap[p.category] = (catMap[p.category] || 0) + 1;
      diffMap[p.difficulty] = (diffMap[p.difficulty] || 0) + 1;
      statusMap[p.status] = (statusMap[p.status] || 0) + 1;
    });

    const categoryDistribution = Object.entries(catMap).map(([name, count], i) => ({
      name,
      count,
      color: ['#F59E0B', '#8B2BE2', '#3B82F6', '#10B981'][i % 4]
    }));
    const difficultyDistribution = Object.entries(diffMap).map(([name, count], i) => ({
      name,
      count,
      color: ['#10B981', '#F59E0B', '#EF4444'][i % 3]
    }));
    const statusDistribution = Object.entries(statusMap).map(([name, count], i) => ({
      name,
      count,
      color: ['#10B981', '#3B82F6', '#8B2BE2'][i % 3]
    }));

    const FeePlan = require('../models/FeePlan');
    const PaymentTransaction = require('../models/PaymentTransaction');

    const [feePlans, verifiedTxns] = await Promise.all([
      FeePlan.find({ category: 'Products' }).lean(),
      PaymentTransaction.find({ category: 'Products', status: 'Verified' }).lean()
    ]);

    let totalRevenue = feePlans.reduce((s, f) => s + (f.totalAgreedFee || 0), 0);
    let collectedAmount = feePlans.reduce((s, f) => s + (f.totalPaid || 0), 0);
    verifiedTxns.forEach(t => {
      if (collectedAmount === 0) collectedAmount += (t.amount || 0);
    });
    let pendingAmount = Math.max(0, totalRevenue - collectedAmount);

    const productComparison = productRows.map(p => {
      const matchingPlans = feePlans.filter(f => f.programName?.toLowerCase() === p.title.toLowerCase());
      const pAgreed = matchingPlans.reduce((s, f) => s + (f.totalAgreedFee || 0), 0);
      const pColl = matchingPlans.reduce((s, f) => s + (f.totalPaid || 0), 0);
      return {
        name: p.title,
        title: p.title,
        category: p.category,
        totalAgreed: pAgreed,
        collected: pColl,
        pending: Math.max(0, pAgreed - pColl),
        studentCount: matchingPlans.length
      };
    });

    return res.json({
      success: true,
      data: {
        totalProducts: products.length,
        products: productRows,
        productRows,
        financials: {
          totalAgreed: totalRevenue,
          totalRevenue,
          totalFees: totalRevenue,
          collectedAmount,
          totalPaid: collectedAmount,
          pendingAmount,
          totalPending: pendingAmount
        },
        productComparison,
        categoryDistribution,
        difficultyDistribution,
        statusDistribution,
        students: []
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.getCollegeProjectAnalytics = async (req, res) => {
  try {
    const [assignments, projects] = await Promise.all([
      ProjectAssignment.find()
        .populate('studentId', 'name email studentId')
        .populate('tutorId', 'name email')
        .populate('projectRequirementId', 'title projectId category difficulty')
        .sort({ updatedAt: -1 })
        .lean(),
      Project.find().select('title category').lean()
    ]);

    const tableRows = assignments.map(a => ({
      id: a.projectRequirementId?.projectId || (a._id ? a._id.toString().slice(-6).toUpperCase() : 'PRJ'),
      assignmentId: a._id,
      title: a.projectRequirementId?.title || 'Capstone Project',
      domain: a.projectRequirementId?.category || 'Enterprise Software',
      studentName: a.studentId?.name || 'Student',
      studentId: a.studentId?.studentId || (a.studentId?._id ? a.studentId._id.toString().slice(-6) : 'N/A'),
      tutorName: a.tutorId?.name || 'Tutor Reviewer',
      completion: a.status === 'Approved' ? 100 : a.status === 'Submitted' ? 80 : 25,
      remarks: a.tutorInstructions || 'Project specifications assigned.',
      updatedAt: a.updatedAt || a.createdAt,
      status: a.status || 'Assigned'
    }));

    // Dynamic distributions
    const statusMap = {};
    const domainMap = {};
    const projectMap = {};

    assignments.forEach(a => {
      const s = a.status || 'Assigned';
      statusMap[s] = (statusMap[s] || 0) + 1;

      const d = a.projectRequirementId?.category || 'Enterprise Software';
      domainMap[d] = (domainMap[d] || 0) + 1;

      const pTitle = a.projectRequirementId?.title || 'Capstone Project';
      projectMap[pTitle] = (projectMap[pTitle] || 0) + 1;
    });

    const statusDistribution = Object.entries(statusMap).map(([name, count], i) => ({
      name,
      count,
      color: ['#06B6D4', '#8B2BE2', '#10B981', '#EC4899'][i % 4]
    }));

    const domainDistribution = Object.entries(domainMap).map(([name, count], i) => ({
      name,
      count,
      color: ['#3B82F6', '#8B2BE2', '#10B981', '#F59E0B'][i % 4]
    }));

    const projectDistribution = Object.entries(projectMap).map(([title, assignedCount]) => ({
      title,
      assignedCount
    }));

    // Financial calculations for Projects
    let totalAgreed = 0;
    let totalPaid = 0;
    let totalPending = 0;
    const FeePlan = require('../models/FeePlan');
    const PaymentTransaction = require('../models/PaymentTransaction');

    const [projectPlans, verifiedTxns] = await Promise.all([
      FeePlan.find({ category: 'Projects' }).lean(),
      PaymentTransaction.find({ category: 'Projects', status: 'Verified' }).lean()
    ]);

    projectPlans.forEach(p => {
      totalAgreed += (p.totalAgreedFee || 0);
      totalPaid += (p.totalPaid || 0);
    });
    verifiedTxns.forEach(t => {
      if (totalPaid === 0) totalPaid += (t.amount || 0);
    });
    totalPending = Math.max(0, totalAgreed - totalPaid);

    const projectComparison = projects.map(p => {
      const matchingPlans = projectPlans.filter(fp => fp.programName?.toLowerCase() === p.title.toLowerCase());
      const pAgreed = matchingPlans.reduce((s, fp) => s + (fp.totalAgreedFee || 0), 0);
      const pColl = matchingPlans.reduce((s, fp) => s + (fp.totalPaid || 0), 0);
      return {
        name: p.title,
        title: p.title,
        category: p.category,
        totalAgreed: pAgreed,
        collected: pColl,
        pending: Math.max(0, pAgreed - pColl),
        studentCount: matchingPlans.length
      };
    });

    return res.json({
      success: true,
      data: {
        totalProjects: projects.length,
        totalAssignments: assignments.length,
        financials: {
          totalAgreed,
          totalFees: totalAgreed,
          collectedAmount: totalPaid,
          totalPaid,
          pendingAmount: totalPending,
          totalPending
        },
        projectComparison,
        projectDistribution,
        domainDistribution,
        statusDistribution,
        completionDistribution: [
          { name: 'Completed & Approved', count: assignments.filter(a => a.status === 'Approved').length, color: '#10B981' },
          { name: 'Under Review', count: assignments.filter(a => a.status === 'Submitted').length, color: '#3B82F6' },
          { name: 'In Development', count: assignments.filter(a => a.status === 'Assigned' || a.status === 'Changes Requested').length, color: '#06B6D4' }
        ],
        tableRows,
        assignments
      }
    });
  } catch (err) {
    console.error('getCollegeProjectAnalytics error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

exports.buildDatabaseStudentAnalytics = buildDatabaseStudentAnalytics;

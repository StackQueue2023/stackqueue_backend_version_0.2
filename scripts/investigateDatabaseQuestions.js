const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { connectDB } = require('../config/db');

const Course = require('../models/Course');
const Module = require('../models/Module');
const DomainTask = require('../models/DomainTask');
const InterviewQuestion = require('../models/InterviewQuestion');

async function investigate() {
  await connectDB();
  console.log('=== DATABASE INVESTIGATION ===\n');

  // 1. Courses
  const allCourses = await Course.find({}).lean();
  console.log(`[1] Total Course Documents in DB: ${allCourses.length}`);
  allCourses.forEach(c => {
    console.log(`  - Course: "${c.title}" | _id: ${c._id} | isActive: ${c.isActive} | slug: ${c.slug}`);
  });

  // 2. Modules
  const allModules = await Module.find({}).lean();
  console.log(`\n[2] Total Module Documents in DB: ${allModules.length}`);
  const modulesWithValidCourse = allModules.filter(m => m.courseId && allCourses.some(c => c._id.toString() === m.courseId.toString()));
  console.log(`  - Modules with existing valid courseId: ${modulesWithValidCourse.length}`);
  console.log(`  - Orphaned Modules (no existing course): ${allModules.length - modulesWithValidCourse.length}`);

  // 3. InterviewQuestion Collection
  const totalInterviewQuestions = await InterviewQuestion.countDocuments({});
  console.log(`\n[3] Total InterviewQuestion Documents in DB: ${totalInterviewQuestions}`);

  const arenaCount = await InterviewQuestion.countDocuments({ targetFeature: { $in: ['INTERVIEW_ARENA', 'interview'] } });
  const mockCount = await InterviewQuestion.countDocuments({ targetFeature: { $in: ['MOCK_INTERVIEW', 'mock'] } });
  const flaggedInterview = await InterviewQuestion.countDocuments({ verificationStatus: 'flagged' });
  console.log(`  - Arena Target: ${arenaCount}`);
  console.log(`  - Mock Target: ${mockCount}`);
  console.log(`  - Flagged in InterviewQuestion: ${flaggedInterview}`);

  // Sample distinct courseIds in InterviewQuestion
  const distinctCourseIdsIQ = await InterviewQuestion.distinct('courseId');
  console.log(`  - Distinct courseIds in InterviewQuestion:`, distinctCourseIdsIQ);
  for (const cid of distinctCourseIdsIQ) {
    const exists = cid ? allCourses.some(c => c._id.toString() === cid.toString()) : false;
    const cnt = await InterviewQuestion.countDocuments({ courseId: cid });
    console.log(`    * courseId: "${cid}" | Exists in Course collection: ${exists} | Count: ${cnt}`);
  }

  // 4. DomainTask Collection
  const totalDomainTasks = await DomainTask.countDocuments({});
  console.log(`\n[4] Total DomainTask Documents in DB: ${totalDomainTasks}`);
  const distinctCourseIdsDT = await DomainTask.distinct('courseId');
  console.log(`  - Distinct courseIds in DomainTask:`, distinctCourseIdsDT);
  for (const cid of distinctCourseIdsDT) {
    const exists = cid ? allCourses.some(c => c._id.toString() === cid.toString()) : false;
    const cnt = await DomainTask.countDocuments({ courseId: cid });
    console.log(`    * courseId: "${cid}" | Exists in Course collection: ${exists} | Count: ${cnt}`);
  }
  const flaggedTasks = await DomainTask.countDocuments({ verificationStatus: 'flagged' });
  console.log(`  - Flagged in DomainTask: ${flaggedTasks}`);
  console.log(`  - Total Flagged across both (InterviewQuestion + DomainTask): ${flaggedInterview + flaggedTasks}`);

  // 5. Check if there are other question collections
  const collections = await mongoose.connection.db.listCollections().toArray();
  console.log('\n[5] All Collections in DB:');
  for (const col of collections) {
    const cCount = await mongoose.connection.db.collection(col.name).countDocuments();
    if (cCount > 0) {
      console.log(`  - ${col.name}: ${cCount} documents`);
    }
  }

  await mongoose.disconnect();
}

investigate().catch(err => {
  console.error('Error during investigation:', err);
  process.exit(1);
});

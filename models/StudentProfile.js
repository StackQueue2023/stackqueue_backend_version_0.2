const mongoose = require('mongoose');

const studentProfileSchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  studentId: {
    type: String,
    uppercase: true,
    trim: true,
    index: true
  },
  collegeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'College'
  },
  studentCollegeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'College',
    default: null,
    index: true
  },
  collegeName: {
    type: String,
    trim: true,
    default: ''
  },
  batchId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Batch'
  },
  studentType: {
    type: String,
    enum: ['LMS', 'COLLEGE_TRAINING', 'INSTITUTE_TRAINING', 'BOTH', 'TRAINING_TEMPORARY'],
    default: 'LMS',
    index: true
  },
  studentCategory: {
    type: String,
    enum: ['REGULAR', 'TRAINING_TEMPORARY'],
    default: 'REGULAR',
    index: true
  },
  trainingName: {
    type: String,
    trim: true,
    default: ''
  },
  trainingDomain: {
    type: String,
    trim: true,
    default: ''
  },
  trainingStartDate: {
    type: Date
  },
  trainingEndDate: {
    type: Date
  },
  enrolledCourseId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Course'
  },
  domain: {
    type: String,
    lowercase: true,
    trim: true,
    default: null,
    index: true
  },
  assignedTutorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  learningMode: {
    type: String,
    enum: ['ONLINE', 'OFFLINE'],
    default: 'ONLINE'
  },
  monthlyFee: {
    type: Number,
    default: 2000,
    min: 0
  },
  courseDuration: {
    type: String,
    default: '12 Weeks'
  },
  courseDurationWeeks: {
    type: Number,
    default: 12
  },
  totalHours: {
    type: Number,
    default: 120
  },
  totalCourseFee: {
    type: Number,
    default: 24000,
    min: 0
  },
  downPaymentCollected: {
    type: Number,
    default: 0,
    min: 0
  },
  remainingPrincipal: {
    type: Number,
    default: 24000,
    min: 0
  },
  feePaymentStatus: {
    type: String,
    enum: ['Paid', 'Pending', 'Partially Paid'],
    default: 'Pending',
    index: true
  },
  enrollmentStatus: {
    type: String,
    enum: ['Active', 'Course Completed', 'Course Discontinued', 'Completed', 'Discontinued'],
    default: 'Active'
  },
  discontinuedDate: {
    type: Date,
    default: null
  },
  lastPaymentDate: {
    type: Date
  },
  department: {
    type: String,
    trim: true,
    default: ''
  },
  academicYear: {
    type: String,
    trim: true,
    default: ''
  },
  learningJourney: {
    currentSubjectTitle: { type: String, default: 'Core Java & OOP' },
    currentTopic: { type: String, default: 'Classes & Objects' },
    nextSuggestedTopic: { type: String, default: 'Inheritance & Polymorphism' },
    completedTopics: [{
      topicTitle: { type: String, required: true },
      completedAt: { type: Date, default: Date.now },
      sessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'Session' }
    }]
  },
  totalXp: {
    type: Number,
    default: 0
  },
  currentLevel: {
    level: { type: Number, default: 1 },
    title: { type: String, default: 'Beginner' },
    icon: { type: String, default: '🌱' }
  },
  lastActiveDate: {
    type: Date,
    default: Date.now
  },
  stats: {
    challengesSolved: { type: Number, default: 0 },
    totalAttempts: { type: Number, default: 0 },
    accuracyRate: { type: Number, default: 0 },
    timeSpentMinutes: { type: Number, default: 0 },
    dailyChallengesCompleted: { type: Number, default: 0 },
    projectsSubmitted: { type: Number, default: 0 }
  },
  strongTopics: [{ type: String }],
  weakTopics: [{ type: String }],
  githubUrl: { type: String, default: '' },
  linkedinUrl: { type: String, default: '' },
  bio: { type: String, default: 'Aspiring IT Specialist' },
  previousCourses: [{
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course' },
    domain: { type: String },
    completedAt: { type: Date, default: Date.now },
    finalPoints: { type: Number, default: 0 },
    finalProgress: { type: Number, default: 0 }
  }],
  enrolledCourses: [{
    studentId: { type: String, trim: true, uppercase: true, default: '' },
    feePlanId: { type: mongoose.Schema.Types.ObjectId, ref: 'FeePlan', default: null },
    courseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Course', required: true },
    courseName: { type: String, default: '' },
    domain: { type: String, lowercase: true, trim: true, default: '' },
    assignedTutorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    batchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Batch', default: null },
    enrolledAt: { type: Date, default: Date.now },
    enrollmentStatus: {
      type: String,
      enum: ['Active', 'In Progress', 'Not Started', 'Completed', 'Course Completed', 'Discontinued', 'Course Discontinued'],
      default: 'Active'
    },
    courseStatus: {
      type: String,
      enum: ['Not Started', 'In Progress', 'Completed', 'Discontinued'],
      default: 'Not Started'
    },
    progressPercentage: { type: Number, default: 0, min: 0, max: 100 },
    completedModulesCount: { type: Number, default: 0, min: 0 },
    totalModulesCount: { type: Number, default: 0, min: 0 },
    completionDate: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    discontinuedDate: { type: Date, default: null },
    tutorConfirmedCompleted: { type: Boolean, default: false },
    completedByTutorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    completedByTutorName: { type: String, default: '' }
  }]
}, { timestamps: true });

studentProfileSchema.index({ batchId: 1 });
studentProfileSchema.index({ collegeId: 1 });
studentProfileSchema.index({ enrolledCourseId: 1 });
studentProfileSchema.index({ assignedTutorId: 1 });
studentProfileSchema.index({ studentType: 1, createdAt: -1 });
studentProfileSchema.index({ 'enrolledCourses.studentId': 1 });
studentProfileSchema.index({ 'enrolledCourses.courseId': 1 });

module.exports = mongoose.model('StudentProfile', studentProfileSchema);

const mongoose = require('mongoose');

/**
 * DomainTask — A single task inside a module for a domain (course).
 * Tutor can enable/disable tasks sequentially.
 */
const domainTaskSchema = new mongoose.Schema({
  moduleId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Module',
    required: true,
    index: true
  },
  courseId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Course',
    required: true,
    index: true
  },
  domain: {
    type: String,
    lowercase: true,
    trim: true,
    required: true,
    index: true
  },
  topic: {
    type: String,
    default: ''
  },
  topicId: {
    type: String,
    default: '',
    index: true
  },
  title: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    required: true
  },
  instructions: {
    type: String,
    default: ''
  },
  inputDescription: {
    type: String,
    default: ''
  },
  sampleInput: {
    type: String,
    default: ''
  },
  sampleOutput: {
    type: String,
    default: ''
  },
  expectedOutput: {
    type: String,
    default: ''
  },
  constraints: {
    type: String,
    default: ''
  },
  starterCode: {
    type: String,
    default: ''
  },
  timeLimit: {
    type: Number,
    default: 2000
  },
  testCases: [{
    input: { type: String, default: '' },
    expectedOutput: { type: String, default: '' },
    isHidden: { type: Boolean, default: false },
    explanation: { type: String, default: '' }
  }],
  taskType: {
    type: String,
    enum: ['coding', 'mcq', 'quiz', 'debugging', 'challenge', 'practical', 'game', 'reading', 'exercise', 'project'],
    default: 'coding'
  },
  difficulty: {
    type: String,
    enum: ['Easy', 'Medium', 'Hard'],
    default: 'Easy'
  },
  estimatedTime: {
    type: String,
    default: '20 mins'
  },
  points: {
    type: Number,
    default: 10
  },
  order: {
    type: Number,
    required: true,
    default: 1
  },
  problemStatement: {
    type: String,
    default: ''
  },
  inputFormat: {
    type: String,
    default: ''
  },
  outputFormat: {
    type: String,
    default: ''
  },
  referenceSolution: {
    type: String,
    default: ''
  },
  testingSolution: {
    type: String,
    default: ''
  },
  explanation: {
    type: String,
    default: ''
  },
  targetFeature: {
    type: String,
    default: 'TESTING_PRACTICE',
    index: true
  },
  technology: {
    type: String,
    default: '',
    index: true
  },
  compiler: {
    type: String,
    default: ''
  },
  subtitle: {
    type: String,
    default: ''
  },
  questionCategory: {
    type: String,
    enum: ['CODING', 'NON_CODING', 'DATABASE_QUERY'],
    default: 'CODING',
    index: true
  },
  evaluationMethod: {
    type: String,
    enum: ['coding', 'preview', 'query', 'database_query', 'scenario', 'conceptual', 'mcq'],
    default: 'coding',
    index: true
  },
  executionType: {
    type: String,
    enum: [
      'COMPILER',
      'QUERY_PLAYGROUND',
      'DESIGN_WORKSPACE',
      'MCQ_QUIZ',
      'SPREADSHEET_EDITOR',
      'PRESENTATION_EDITOR',
      'DIAGRAM_BUILDER',
      'CAMPAIGN_WORKSPACE',
      'QA_WORKSPACE',
      'CLOUD_SANDBOX',
      'DEVOPS_PIPELINE',
      'CAD_WORKSPACE',
      'AI_ML_NOTEBOOK',
      'TEXT_EDITOR',
      'UNSUPPORTED'
    ],
    default: 'COMPILER'
  },
  options: [{
    key: { type: String, enum: ['A', 'B', 'C', 'D'], required: true },
    text: { type: String, required: true }
  }],
  correctOption: {
    type: String,
    enum: ['A', 'B', 'C', 'D', ''],
    default: ''
  },
  workspaceType: {
    type: String,
    default: 'CODE_COMPILER'
  },
  questionFormat: {
    type: String,
    enum: [
      'CONCEPTUAL',
      'PRACTICAL',
      'PROBLEM_SOLVING',
      'SCENARIO_BASED',
      'REAL_WORLD_APPLICATION',
      'PROJECT_BASED',
      'ANALYSIS',
      'TROUBLESHOOTING'
    ],
    default: 'PRACTICAL'
  },
  learningObjective: {
    type: String,
    default: ''
  },
  instructions: {
    type: String,
    default: ''
  },
  evaluationCriteria: [{
    type: String
  }],
  maxMarks: {
    type: Number,
    default: 100
  },
  verificationMethod: {
    type: String,
    default: 'automated_compiler'
  },
  semanticFingerprint: {
    type: String,
    default: '',
    index: true
  },
  isApproved: {
    type: Boolean,
    default: false
  },
  approvedAt: {
    type: Date,
    default: null
  },
  isPublished: {
    type: Boolean,
    default: false
  },
  publishedAt: {
    type: Date,
    default: null
  },
  designRequirements: [{ type: String }],
  expectedDeliverables: [{ type: String }],
  requiredFigmaFeatures: [{ type: String }],
  designRubric: [{
    criterion: { type: String, default: '' },
    maxMarks: { type: Number, default: 0 },
    description: { type: String, default: '' }
  }],
  evaluationRubric: {
    type: mongoose.Schema.Types.Mixed,
    default: null
  },
  practiceDatabase: {
    type: mongoose.Schema.Types.Mixed,
    default: null
  },
  isPublished: {
    type: Boolean,
    default: true,
    index: true
  },
  approvedByAdmin: {
    type: Boolean,
    default: false
  },
  verificationStatus: {
    type: String,
    enum: ['verified', 'tested', 'flagged', 'pending', 'ready', 'Ready', 'needs_review', 'Needs Review', 'validating', 'failed'],
    default: 'pending',
    index: true
  },
  status: {
    type: String,
    enum: ['Ready', 'ready', 'Generating', 'generating', 'Validating', 'validating', 'Failed', 'failed', 'Needs Review', 'needs_review', 'verified', 'tested', 'flagged', 'pending', 'Pending', 'Extracting', 'extracting'],
    default: 'Ready',
    index: true
  },
  isArchived: {
    type: Boolean,
    default: false,
    index: true
  },
  flagged: {
    type: Boolean,
    default: false,
    index: true
  },
  flagReason: {
    type: String,
    default: ''
  },
  flaggedAt: {
    type: Date,
    default: null
  },
  recoveredAt: {
    type: Date,
    default: null
  },
  lastValidatedAt: {
    type: Date,
    default: null
  },
  compilerError: {
    type: String,
    default: null
  },
  failedTestCases: [{
    input: { type: String, default: '' },
    expectedOutput: { type: String, default: '' },
    actualOutput: { type: String, default: '' },
    error: { type: String, default: '' }
  }],
  manualReviewStatus: {
    type: String,
    enum: ['NONE', 'OVERRIDDEN', 'APPROVED', 'REJECTED'],
    default: 'NONE'
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  auditHistory: [{
    action: {
      type: String,
      enum: ['EDIT', 'DELETE', 'FLAG', 'RECOVER', 'REVALIDATE', 'ADMIN_OVERRIDE'],
      required: true
    },
    performedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    performedByName: {
      type: String,
      default: 'Admin'
    },
    timestamp: {
      type: Date,
      default: Date.now
    },
    reason: {
      type: String,
      default: ''
    },
    previousStatus: {
      type: String,
      default: ''
    },
    newStatus: {
      type: String,
      default: ''
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    }
  }],
  isTested: {
    type: Boolean,
    default: false
  },
  testingResult: {
    passed: { type: Boolean, default: false },
    actualOutput: { type: String, default: '' },
    executionTimeMs: { type: Number, default: 0 },
    error: { type: String, default: null },
    executedAt: { type: Date, default: null }
  },
  // Tutor-controlled unlock: globally enabled for all students in this module
  isEnabled: {
    type: Boolean,
    default: false
  },
  enabledBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  enabledAt: {
    type: Date,
    default: null
  },
  isActive: {
    type: Boolean,
    default: true
  }
}, { timestamps: true });

domainTaskSchema.index({ moduleId: 1, order: 1 });
domainTaskSchema.index({ courseId: 1, domain: 1, order: 1 });

module.exports = mongoose.model('DomainTask', domainTaskSchema);

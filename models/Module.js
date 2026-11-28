const mongoose = require('mongoose');

const moduleSchema = new mongoose.Schema({
  courseId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Course',
    required: false,
    index: true
  },
  domain: {
    type: String,
    lowercase: true,
    trim: true,
    required: true,
    index: true
  },
  title: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    default: ''
  },
  order: {
    type: Number,
    default: 1
  },
  duration: {
    type: String,
    default: ''
  },
  topics: [{
    type: String,
    trim: true
  }],
  topicsSignature: {
    type: String,
    default: ''
  },
  isPublished: {
    type: Boolean,
    default: true
  },
  isArchived: {
    type: Boolean,
    default: false,
    index: true
  },
  syllabusVersion: {
    type: Number,
    default: 1
  },
  technology: {
    type: String,
    default: ''
  },
  compiler: {
    type: String,
    default: ''
  }
}, { timestamps: true });

moduleSchema.index({ courseId: 1, order: 1 });
moduleSchema.index({ courseId: 1, isArchived: 1, isPublished: 1 });

module.exports = mongoose.model('Module', moduleSchema);

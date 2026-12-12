const mongoose = require('mongoose');

const internshipSheetImportSchema = new mongoose.Schema({
  importId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    index: true
  },
  sourceSheetUrl: {
    type: String,
    required: true,
    trim: true
  },
  sourceSheetId: {
    type: String,
    required: true,
    trim: true,
    index: true
  },
  sheetName: {
    type: String,
    trim: true,
    default: 'Internship Batches Sheet'
  },
  generatedSheetUrl: {
    type: String,
    trim: true,
    default: ''
  },
  googleSheetId: {
    type: String,
    trim: true,
    default: ''
  },
  sheetMode: {
    type: String,
    enum: ['api_created', 'source_linked'],
    default: 'source_linked'
  },
  batchesCreatedCount: {
    type: Number,
    default: 0,
    min: 0
  },
  studentsImportedCount: {
    type: Number,
    default: 0,
    min: 0
  },
  batchIds: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'InternshipBatch'
  }],
  groupsSummary: [{
    groupKey: { type: String, trim: true },
    collegeName: { type: String, trim: true },
    courseName: { type: String, trim: true },
    batchSession: { type: String, trim: true, default: '' },
    batchId: { type: mongoose.Schema.Types.ObjectId, ref: 'InternshipBatch' },
    batchName: { type: String, trim: true },
    batchCode: { type: String, trim: true },
    tabName: { type: String, trim: true, default: '' },
    studentCount: { type: Number, default: 0 }
  }],
  importStatus: {
    type: String,
    enum: ['Pending', 'Completed', 'Failed'],
    default: 'Pending',
    index: true
  },
  errorMessage: {
    type: String,
    default: ''
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  }
}, { timestamps: true });

internshipSheetImportSchema.index({ createdAt: -1 });
internshipSheetImportSchema.index({ sourceSheetId: 1, importStatus: 1 });

module.exports = mongoose.model('InternshipSheetImport', internshipSheetImportSchema);

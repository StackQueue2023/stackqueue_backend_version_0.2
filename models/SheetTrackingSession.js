const mongoose = require('mongoose');

const sheetImportRecordSchema = new mongoose.Schema({
  sheetUrl: { type: String, default: '' },
  sheetId: { type: String, default: '' },
  sheetTitle: { type: String, default: 'Google Sheet' },
  importedAt: { type: Date, default: Date.now },
  totalRows: { type: Number, default: 0 },
  newRecords: { type: Number, default: 0 },
  updatedRecords: { type: Number, default: 0 },
  duplicatesPrevented: { type: Number, default: 0 },
  skippedRecords: { type: Number, default: 0 },
  status: { type: String, enum: ['Success', 'Failed'], default: 'Success' },
  batchIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'InternshipBatch' }]
}, { _id: true });

const sheetTrackingSessionSchema = new mongoose.Schema({
  sessionId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  status: {
    type: String,
    enum: ['Active', 'Completed', 'Failed'],
    default: 'Active',
    index: true
  },
  startedAt: {
    type: Date,
    required: true,
    default: Date.now
  },
  endedAt: {
    type: Date,
    default: null
  },
  durationMs: {
    type: Number,
    default: 0
  },
  startedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  imports: [sheetImportRecordSchema],
  batchIds: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'InternshipBatch'
  }],
  // Immutable finalized snapshot created on End Tracking
  snapshot: {
    type: mongoose.Schema.Types.Mixed,
    default: null
  },
  // Persisted consolidated PDF report binary (base64)
  pdfReport: {
    filename: { type: String, default: '' },
    mimeType: { type: String, default: 'application/pdf' },
    sizeBytes: { type: Number, default: 0 },
    pdfBase64: { type: String, default: '' },
    generatedAt: { type: Date, default: null },
    error: { type: String, default: '' }
  }
}, { timestamps: true });

sheetTrackingSessionSchema.index({ status: 1, startedAt: -1 });

module.exports = mongoose.model('SheetTrackingSession', sheetTrackingSessionSchema);

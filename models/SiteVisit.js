const mongoose = require('mongoose');

const siteVisitSchema = new mongoose.Schema({
  sessionId: {
    type: String,
    required: true,
    index: true
  },
  ipAddress: {
    type: String,
    default: 'Unknown'
  },
  pagePath: {
    type: String,
    default: '/'
  },
  pageTitle: {
    type: String,
    default: ''
  },
  referrer: {
    type: String,
    default: 'Direct'
  },
  browser: {
    type: String,
    default: 'Unknown'
  },
  os: {
    type: String,
    default: 'Unknown'
  },
  deviceType: {
    type: String,
    enum: ['Desktop', 'Mobile', 'Tablet', 'Bot', 'Unknown'],
    default: 'Desktop'
  },
  userAgent: {
    type: String,
    default: ''
  },
  country: {
    type: String,
    default: ''
  },
  city: {
    type: String,
    default: ''
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null
  },
  userName: {
    type: String,
    default: ''
  },
  userEmail: {
    type: String,
    default: ''
  },
  userRole: {
    type: String,
    default: 'guest'
  },
  pageViews: {
    type: Number,
    default: 1
  },
  pagesVisited: {
    type: [String],
    default: []
  },
  lastActiveAt: {
    type: Date,
    default: Date.now,
    index: true
  }
}, { timestamps: true });

siteVisitSchema.index({ createdAt: -1 });
siteVisitSchema.index({ lastActiveAt: -1 });

module.exports = mongoose.model('SiteVisit', siteVisitSchema);

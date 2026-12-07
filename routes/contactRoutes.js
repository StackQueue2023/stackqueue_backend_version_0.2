const express = require('express');
const router = express.Router();
const contactController = require('../controllers/contactController');
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/rbac');

// Public routes to submit inquiries & track site visits
router.post('/', contactController.submitContactMessage);
router.post('/visit', contactController.trackSiteVisit);

// Admin routes to review inquiries & live site visitors
router.get('/admin/messages', protect, authorize('admin'), contactController.getContactMessages);
router.patch('/admin/messages/:id', protect, authorize('admin'), contactController.updateContactMessage);
router.delete('/admin/messages/:id', protect, authorize('admin'), contactController.deleteContactMessage);
router.get('/admin/visitors', protect, authorize('admin'), contactController.getSiteVisitors);

module.exports = router;

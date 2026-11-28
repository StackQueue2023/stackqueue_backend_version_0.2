const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const managementController = require('../controllers/adminManagementController');

const multer = require('multer');

// Configure memory storage for PDF syllabus processing
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 } // 25MB max
});

// Ensure only authenticated Admin can access
const isAdmin = (req, res, next) => {
  if (req.user && req.user.role === 'admin') {
    return next();
  }
  return res.status(403).json({ success: false, message: 'Admin access required.' });
};

router.use(protect);
router.use(isAdmin);

// Combined data
router.get('/all', managementController.getAllDomainData);

// Courses
router.get('/courses', managementController.getCourses);
router.post('/courses', upload.single('syllabusFile'), managementController.createCourse);
router.get('/courses/:courseId/details', managementController.getCourseDetail);
router.put('/courses/:courseId', managementController.updateCourse);
router.delete('/courses/:courseId', managementController.deleteCourse);

// Internships
router.get('/internships', managementController.getInternships);
router.post('/internships', upload.single('syllabusFile'), managementController.createInternship);
router.get('/internships/:internshipId/details', managementController.getInternshipDetail);
router.put('/internships/:internshipId', managementController.updateInternship);
router.delete('/internships/:internshipId', managementController.deleteInternship);

// Projects
router.get('/projects', managementController.getProjects);
router.post('/projects', managementController.createProject);
router.get('/projects/:projectId/details', managementController.getProjectDetail);
router.put('/projects/:projectId', managementController.updateProject);
router.delete('/projects/:projectId', managementController.deleteProject);

// Course Categories
router.get('/categories', managementController.getCourseCategories);
router.post('/categories', managementController.createCourseCategory);
router.put('/categories/:categoryId', managementController.updateCourseCategory);
router.patch('/categories/:categoryId/status', managementController.toggleCourseCategoryStatus);
router.delete('/categories/:categoryId', managementController.deleteCourseCategory);

// Technical Domains (Dynamic Add & Rename Domains)
router.get('/domains', managementController.getTechnicalDomains);
router.post('/domains', managementController.createTechnicalDomain);
router.put('/domains/:domainId', managementController.updateTechnicalDomain);
router.delete('/domains/:domainId', managementController.deleteTechnicalDomain);

module.exports = router;

const mongoose = require('mongoose');
const Module = require('../models/Module');
const DomainTask = require('../models/DomainTask');
const Course = require('../models/Course');
const StudentDomainProgress = require('../models/StudentDomainProgress');
const InterviewQuestion = require('../models/InterviewQuestion');
const InterviewTestCase = require('../models/InterviewTestCase');
const Challenge = require('../models/Challenge');
const SyllabusGenerationJob = require('../models/SyllabusGenerationJob');
const {
  extractTextFromPdf,
  splitTextIntoModules,
  generateTasksForModule,
  generateDomainSyllabusText
} = require('../services/syllabusGeneratorService');
const {
  generateSyllabusQuestions,
  generateModuleQuestions,
  regenerateTopicQuestions,
  normalizeDomainKey
} = require('../services/syllabusQuestionGeneratorService');
const { computeModuleSignature } = require('../services/moduleScopeEngine');
const {
  generateAllSyllabusQuestionBanks,
  generateSyllabusCoverageReport
} = require('../services/syllabusQuestionSeederService');
const { extractCourseSyllabusTopics } = require('../services/syllabusTopicExtractorService');
const {
  createAndStartSyllabusJob,
  resumeSyllabusJob,
  autoRecoverStalledJobs
} = require('../services/syllabusBackgroundJobService');
const {
  validateQuestionContent,
  calculateCourseQuestionCounts,
  getOverallPlatformQuestionStats,
  invalidateCourseCountsCache
} = require('../services/questionManagementService');
const { applyAuthoritativeStatus } = require('../services/questionCountService');

// Standard domains configuration
const DOMAIN_CONFIG = {
  java: {
    key: 'java',
    label: 'Java',
    slug: 'java-full-stack',
    title: 'Java Full Stack',
    icon: '☕',
    color: 'from-orange-500 to-red-500',
    badgeColor: 'orange'
  },
  python: {
    key: 'python',
    label: 'Python',
    slug: 'python-full-stack',
    title: 'Python Full Stack',
    icon: '🐍',
    color: 'from-blue-500 to-cyan-500',
    badgeColor: 'blue'
  },
  cpp: {
    key: 'cpp',
    label: 'C++',
    slug: 'cpp-mastery',
    title: 'C++ Systems & DSA Mastery',
    icon: '⚡',
    color: 'from-purple-500 to-indigo-500',
    badgeColor: 'purple'
  },
  react: {
    key: 'react',
    label: 'React',
    slug: 'react-frontend-mastery',
    title: 'React Modern Web Engineering',
    icon: '⚛️',
    color: 'from-cyan-500 to-teal-500',
    badgeColor: 'cyan'
  }
};

// Helper: Find existing Course record in DB without creating fake/dummy records
async function findDomainCourse(domainKey, courseId = null, courseTitle = null) {
  if (courseId) {
    return await Course.findById(courseId);
  }

  const dKey = (domainKey || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  if (courseTitle) {
    const matchedByTitle = await Course.findOne({
      $or: [
        { title: { $regex: new RegExp('^' + courseTitle.trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&') + '$', 'i') } },
        { slug: courseTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') }
      ]
    });
    if (matchedByTitle) return matchedByTitle;
  }

  if (DOMAIN_CONFIG[dKey]) {
    const conf = DOMAIN_CONFIG[dKey];
    const course = await Course.findOne({
      $or: [{ slug: conf.slug }, { title: conf.title }]
    });
    if (course) return course;
  }

  // Search by slug or title match
  return await Course.findOne({
    $or: [
      { slug: dKey },
      { title: { $regex: new RegExp('^' + (courseTitle || dKey).trim().replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&') + '$', 'i') } }
    ]
  });
}

// Helper: Ensure domain has a Course record in DB (explicit creation on upload/save only)
async function ensureDomainCourse(domainKey, courseId = null, courseTitle = null) {
  const existing = await findDomainCourse(domainKey, courseId, courseTitle);
  if (existing) return existing;

  const dKey = (domainKey || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (DOMAIN_CONFIG[dKey]) {
    const conf = DOMAIN_CONFIG[dKey];
    return await Course.create({
      title: conf.title,
      slug: conf.slug,
      description: `Comprehensive syllabus and practical project training for ${conf.label}.`,
      category: 'Software Development',
      icon: conf.icon,
      color: conf.color,
      durationWeeks: 12,
      totalHours: 120,
      isActive: true
    });
  }

  const titleToUse = courseTitle || domainKey.toUpperCase();
  return await Course.create({
    title: titleToUse,
    slug: dKey || 'custom-course',
    description: `Comprehensive syllabus training for ${titleToUse}.`,
    category: 'Software Development',
    durationWeeks: 12,
    totalHours: 120,
    isActive: true
  });
}

// ─────────────────────────────────────────────────────────
// 1. GET /api/admin/syllabus/domains
// Returns active domains with their course info & syllabus counts
// ─────────────────────────────────────────────────────────
exports.getDomainsOverview = async (req, res) => {
  try {
    const courses = await Course.find({ isActive: true });
    const result = [];
    const processedDomains = new Set();

    for (const course of courses) {
      const dKey = (course.slug || course.title).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (processedDomains.has(dKey)) continue;
      processedDomains.add(dKey);

      const conf = DOMAIN_CONFIG[dKey] || {
        key: dKey,
        label: course.title,
        icon: course.icon || '📖',
        color: course.color || 'from-blue-600 to-indigo-600',
        badgeColor: 'blue'
      };

      const totalModules = await Module.countDocuments({
        courseId: course._id,
        isPublished: { $ne: false }
      });

      const totalTasks = await DomainTask.countDocuments({
        courseId: course._id
      });
      const activeTasks = await DomainTask.countDocuments({
        courseId: course._id,
        isActive: true
      });

      result.push({
        key: dKey,
        label: conf.label || course.title,
        icon: conf.icon || '📖',
        color: conf.color || 'from-blue-600 to-indigo-600',
        badgeColor: conf.badgeColor || 'blue',
        courseId: course._id,
        courseTitle: course.title,
        totalModules,
        totalTasks,
        activeTasks
      });
    }

    return res.json({ success: true, data: result });
  } catch (err) {
    console.error('getDomainsOverview error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 2. GET /api/admin/syllabus/stats?domain=java
// Returns top-level metrics for dashboard cards
// ─────────────────────────────────────────────────────────
exports.getSyllabusStats = async (req, res) => {
  try {
    const { domain, courseId } = req.query;

    if (courseId || domain) {
      const course = courseId ? await Course.findById(courseId) : await findDomainCourse(domain);
      if (!course) {
        return res.json({
          success: true,
          data: {
            domain: domain || 'course',
            domainLabel: domain ? (DOMAIN_CONFIG[domain]?.label || domain) : 'Course',
            totalDomains: await Course.countDocuments({ isActive: true }),
            totalModules: 0,
            totalTasks: 0,
            activeTasks: 0
          }
        });
      }

      const totalModules = await Module.countDocuments({
        courseId: course._id,
        isPublished: { $ne: false }
      });
      const totalTasks = await DomainTask.countDocuments({
        courseId: course._id
      });
      const activeTasks = await DomainTask.countDocuments({
        courseId: course._id,
        isActive: true
      });
      const totalDomains = await Course.countDocuments({ isActive: true });

      return res.json({
        success: true,
        data: {
          domain: (course.slug || domain || '').toLowerCase(),
          domainLabel: course.title || domain,
          courseId: course._id,
          totalDomains,
          totalModules,
          totalTasks,
          activeTasks
        }
      });
    }

    // Overall across all active courses
    const activeCourses = await Course.find({ isActive: true }).select('_id');
    const validCourseIds = activeCourses.map(c => c._id);
    const totalDomains = activeCourses.length;

    if (totalDomains === 0) {
      return res.json({
        success: true,
        data: {
          totalDomains: 0,
          totalModules: 0,
          totalTasks: 0,
          activeTasks: 0
        }
      });
    }

    const totalModules = await Module.countDocuments({ courseId: { $in: validCourseIds } });
    const totalTasks = await DomainTask.countDocuments({ courseId: { $in: validCourseIds } });
    const activeTasks = await DomainTask.countDocuments({ courseId: { $in: validCourseIds }, isActive: true });

    return res.json({
      success: true,
      data: {
        totalDomains,
        totalModules,
        totalTasks,
        activeTasks
      }
    });
  } catch (err) {
    console.error('getSyllabusStats error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 3. GET /api/admin/syllabus/modules?domain=java&search=...
// Returns modules for a domain with tasks under each module
// ─────────────────────────────────────────────────────────
exports.getModulesWithTasks = async (req, res) => {
  try {
    const domain = (req.query.domain || 'java').toLowerCase();
    const search = (req.query.search || '').trim().toLowerCase();
    const courseId = req.query.courseId;

    let course = null;
    if (courseId) {
      course = await Course.findById(courseId);
    }
    if (!course) {
      course = await findDomainCourse(domain);
    }

    if (!course) {
      return res.json({
        success: true,
        domain,
        domainLabel: DOMAIN_CONFIG[domain]?.label || domain,
        data: []
      });
    }

    const moduleFilter = {
      courseId: course._id,
      isPublished: { $ne: false },
      isArchived: { $ne: true }
    };

    let modules = await Module.find(moduleFilter).sort({ order: 1 });

    // Fetch all active, non-archived domain tasks for this course
    let tasks = await DomainTask.find({
      courseId: course._id,
      isActive: { $ne: false },
      isArchived: { $ne: true }
    }).sort({ order: 1 });

    // Filter by search if provided
    if (search) {
      const matchingTaskModuleIds = new Set();
      tasks.forEach(t => {
        if (t.title.toLowerCase().includes(search) || t.description?.toLowerCase().includes(search)) {
          matchingTaskModuleIds.add(t.moduleId.toString());
        }
      });

      modules = modules.filter(m =>
        m.title.toLowerCase().includes(search) ||
        m.description?.toLowerCase().includes(search) ||
        matchingTaskModuleIds.has(m._id.toString())
      );
    }

    // Group tasks under modules
    const tasksByModule = {};
    tasks.forEach(t => {
      const mId = t.moduleId.toString();
      if (!tasksByModule[mId]) tasksByModule[mId] = [];
      tasksByModule[mId].push(t);
    });

    const populatedModules = modules.map(m => {
      const mTasks = tasksByModule[m._id.toString()] || [];
      return {
        _id: m._id,
        courseId: m.courseId || course._id,
        domain: m.domain || domain,
        title: m.title,
        description: m.description,
        order: m.order,
        isPublished: m.isPublished !== false,
        tasksCount: mTasks.length,
        activeTasksCount: mTasks.filter(t => t.isActive).length,
        tasks: mTasks
      };
    });

    return res.json({
      success: true,
      domain,
      domainLabel: DOMAIN_CONFIG[domain]?.label || domain,
      data: populatedModules
    });
  } catch (err) {
    console.error('getModulesWithTasks error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 4. POST /api/admin/syllabus/modules
// Creates a new module under a domain
// ─────────────────────────────────────────────────────────
exports.createModule = async (req, res) => {
  try {
    const { domain, title, description, order, isPublished, courseId, topics } = req.body;

    if (!domain || !domain.trim()) {
      return res.status(400).json({ success: false, message: 'Domain is required.' });
    }
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Module title is required.' });
    }

    const domainKey = domain.toLowerCase().trim();
    const course = await ensureDomainCourse(domainKey, courseId);

    let moduleOrder = Number(order);
    if (!moduleOrder || isNaN(moduleOrder)) {
      const lastMod = await Module.findOne({
        courseId: course._id
      }).sort({ order: -1 });
      moduleOrder = lastMod ? lastMod.order + 1 : 1;
    }

    const cleanTopics = Array.isArray(topics)
      ? topics.map(t => String(t).trim()).filter(Boolean)
      : [];

    const newModule = await Module.create({
      courseId: course._id,
      domain: domainKey,
      title: title.trim(),
      description: description ? description.trim() : '',
      topics: cleanTopics,
      topicsSignature: '',
      order: moduleOrder,
      isPublished: isPublished !== false
    });

    if (newModule.isPublished !== false) {
      setImmediate(async () => {
        try {
          await generateModuleQuestions(newModule._id, { forceRegenerate: false });
        } catch (bgErr) {
          console.error(`[AdminSyllabus] Auto-generation on new module ${newModule._id} error:`, bgErr.message);
        }
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Module created successfully.',
      data: {
        ...newModule.toObject(),
        tasksCount: 0,
        activeTasksCount: 0,
        tasks: []
      }
    });
  } catch (err) {
    console.error('createModule error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 5. PUT /api/admin/syllabus/modules/:moduleId
// Updates a module
// ─────────────────────────────────────────────────────────
exports.updateModule = async (req, res) => {
  try {
    const { moduleId } = req.params;
    const { title, description, order, isPublished, topics } = req.body;

    const mod = await Module.findById(moduleId);
    if (!mod) {
      return res.status(404).json({ success: false, message: 'Module not found.' });
    }

    const prevSignature = mod.topicsSignature || computeModuleSignature(mod);

    if (title !== undefined) mod.title = title.trim();
    if (description !== undefined) mod.description = description.trim();
    if (order !== undefined) mod.order = Number(order);
    if (isPublished !== undefined) mod.isPublished = Boolean(isPublished);
    if (Array.isArray(topics)) {
      mod.topics = topics.map(t => String(t).trim()).filter(t => t.length > 0);
    }

    const nextSignature = computeModuleSignature(mod);
    const syllabusChanged = prevSignature !== nextSignature;
    if (syllabusChanged) {
      mod.topicsSignature = '';
    }

    await mod.save();

    if (syllabusChanged && mod.courseId) {
      // Regenerate ONLY this affected module asynchronously when syllabus topics/description change
      setImmediate(async () => {
        try {
          await generateModuleQuestions(mod._id, { forceRegenerate: true });
          console.log(`[AdminSyllabus] Regenerated module ${mod._id} (${mod.title}) after syllabus update.`);
        } catch (bgErr) {
          console.error(`[AdminSyllabus] Background module regeneration error for ${mod._id}:`, bgErr.message);
        }
      });
    }

    return res.json({
      success: true,
      message: syllabusChanged
        ? 'Module updated successfully. Questions for this module are regenerating.'
        : 'Module updated successfully.',
      regenerationTriggered: Boolean(syllabusChanged && mod.courseId),
      data: mod
    });
  } catch (err) {
    console.error('updateModule error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 6. DELETE /api/admin/syllabus/modules/:moduleId
// Deletes or soft-deletes a module
// ─────────────────────────────────────────────────────────
exports.deleteModule = async (req, res) => {
  try {
    const { moduleId } = req.params;

    const mod = await Module.findById(moduleId);
    if (!mod) {
      return res.status(404).json({ success: false, message: 'Module not found.' });
    }

    // Check if any student has completed or in-progress tasks in this module
    const studentProgressCount = await StudentDomainProgress.countDocuments({
      moduleId,
      status: { $in: ['in_progress', 'completed'] }
    });

    if (studentProgressCount > 0) {
      // Soft-delete to preserve historical progress!
      mod.isPublished = false;
      await mod.save();
      await DomainTask.updateMany({ moduleId }, { $set: { isActive: false } });

      return res.json({
        success: true,
        message: `Module has ${studentProgressCount} student records. It has been deactivated (soft-deleted) to protect student progress.`
      });
    }

    // If no student progress, safe to delete
    await DomainTask.deleteMany({ moduleId });
    await Module.findByIdAndDelete(moduleId);

    return res.json({
      success: true,
      message: 'Module and its tasks deleted successfully.'
    });
  } catch (err) {
    console.error('deleteModule error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 7. POST /api/admin/syllabus/tasks
// Creates a new task inside a module
// ─────────────────────────────────────────────────────────
exports.createTask = async (req, res) => {
  try {
    const {
      moduleId,
      domain,
      title,
      description,
      instructions,
      expectedOutput,
      taskType,
      difficulty,
      points,
      estimatedTime,
      order,
      isActive
    } = req.body;

    if (!moduleId) {
      return res.status(400).json({ success: false, message: 'Module ID is required.' });
    }
    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Task title is required.' });
    }

    const mod = await Module.findById(moduleId);
    if (!mod) {
      return res.status(404).json({ success: false, message: 'Module not found.' });
    }

    const taskDomain = (domain || mod.domain || 'java').toLowerCase();
    const course = (mod.courseId && await Course.findById(mod.courseId)) || await ensureDomainCourse(taskDomain);

    let taskOrder = Number(order);
    if (!taskOrder || isNaN(taskOrder)) {
      const lastTask = await DomainTask.findOne({ moduleId }).sort({ order: -1 });
      taskOrder = lastTask ? lastTask.order + 1 : 1;
    }

    const validTypes = ['coding', 'mcq', 'quiz', 'debugging', 'challenge', 'practical', 'game', 'reading', 'exercise', 'project'];
    const assignedType = validTypes.includes(taskType) ? taskType : 'coding';

    const validDiff = ['Easy', 'Medium', 'Hard'];
    const assignedDiff = validDiff.includes(difficulty) ? difficulty : 'Easy';

    const newTask = await DomainTask.create({
      moduleId: mod._id,
      courseId: course._id,
      domain: taskDomain,
      title: title.trim(),
      description: description ? description.trim() : title.trim(),
      instructions: instructions ? instructions.trim() : '',
      expectedOutput: expectedOutput ? expectedOutput.trim() : '',
      taskType: assignedType,
      difficulty: assignedDiff,
      points: Number(points) || 10,
      estimatedTime: estimatedTime ? String(estimatedTime) : '20 mins',
      order: taskOrder,
      isActive: isActive !== false,
      isEnabled: true // Admin created task is immediately enabled or tutor-ready
    });

    const totalTasksInMod = await DomainTask.countDocuments({ moduleId: mod._id });

    return res.status(201).json({
      success: true,
      message: 'Task created successfully.',
      data: newTask,
      moduleTaskCount: totalTasksInMod
    });
  } catch (err) {
    console.error('createTask error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 8. PUT /api/admin/syllabus/tasks/:taskId
// Updates a task
// ─────────────────────────────────────────────────────────
exports.updateTask = async (req, res) => {
  try {
    const { taskId } = req.params;
    const updates = req.body;

    const task = await DomainTask.findById(taskId);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    if (updates.title !== undefined) task.title = updates.title.trim();
    if (updates.description !== undefined) task.description = updates.description.trim();
    if (updates.instructions !== undefined) task.instructions = updates.instructions.trim();
    if (updates.expectedOutput !== undefined) task.expectedOutput = updates.expectedOutput.trim();
    if (updates.taskType !== undefined) task.taskType = updates.taskType;
    if (updates.difficulty !== undefined) task.difficulty = updates.difficulty;
    if (updates.points !== undefined) task.points = Number(updates.points) || 10;
    if (updates.estimatedTime !== undefined) task.estimatedTime = String(updates.estimatedTime);
    if (updates.order !== undefined) task.order = Number(updates.order);
    if (updates.isActive !== undefined) task.isActive = Boolean(updates.isActive);
    if (updates.isEnabled !== undefined) task.isEnabled = Boolean(updates.isEnabled);

    await task.save();

    return res.json({
      success: true,
      message: 'Task updated successfully.',
      data: task
    });
  } catch (err) {
    console.error('updateTask error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 9. DELETE /api/admin/syllabus/tasks/:taskId
// Deletes or soft-deletes a task
// ─────────────────────────────────────────────────────────
exports.deleteTask = async (req, res) => {
  try {
    const { taskId } = req.params;

    const task = await DomainTask.findById(taskId);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const progressCount = await StudentDomainProgress.countDocuments({
      domainTaskId: taskId,
      status: { $in: ['in_progress', 'completed'] }
    });

    if (progressCount > 0) {
      // Soft-delete: mark inactive
      task.isActive = false;
      await task.save();
      return res.json({
        success: true,
        message: `Task has ${progressCount} student completions. It has been deactivated to preserve student learning records.`
      });
    }

    await DomainTask.findByIdAndDelete(taskId);

    return res.json({
      success: true,
      message: 'Task deleted successfully.'
    });
  } catch (err) {
    console.error('deleteTask error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 10. PATCH /api/admin/syllabus/tasks/:taskId/reorder
// Moves task up or down in order
// ─────────────────────────────────────────────────────────
exports.reorderTask = async (req, res) => {
  try {
    const { taskId } = req.params;
    const { direction } = req.body; // 'up' or 'down'

    const currentTask = await DomainTask.findById(taskId);
    if (!currentTask) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const moduleId = currentTask.moduleId;
    const tasksInModule = await DomainTask.find({ moduleId }).sort({ order: 1 });

    const currentIndex = tasksInModule.findIndex(t => t._id.toString() === taskId);
    if (currentIndex === -1) {
      return res.status(400).json({ success: false, message: 'Task not found in module.' });
    }

    const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
    if (targetIndex < 0 || targetIndex >= tasksInModule.length) {
      return res.json({ success: true, message: 'Task already at boundary order.', data: tasksInModule });
    }

    const targetTask = tasksInModule[targetIndex];

    // Swap orders
    const tempOrder = currentTask.order;
    currentTask.order = targetTask.order;
    targetTask.order = tempOrder;

    // In case they had identical orders, force distinct sequential values
    if (currentTask.order === targetTask.order) {
      currentTask.order = direction === 'up' ? targetTask.order - 1 : targetTask.order + 1;
    }

    await currentTask.save();
    await targetTask.save();

    const updatedTasks = await DomainTask.find({ moduleId }).sort({ order: 1 });

    return res.json({
      success: true,
      message: `Task moved ${direction} successfully.`,
      data: updatedTasks
    });
  } catch (err) {
    console.error('reorderTask error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 11. PATCH /api/admin/syllabus/tasks/:taskId/toggle-status
// ─────────────────────────────────────────────────────────
exports.toggleTaskStatus = async (req, res) => {
  try {
    const { taskId } = req.params;
    const task = await DomainTask.findById(taskId);
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    task.isActive = !task.isActive;
    await task.save();

    return res.json({
      success: true,
      message: `Task ${task.isActive ? 'activated' : 'deactivated'}.`,
      data: task
    });
  } catch (err) {
    console.error('toggleTaskStatus error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 11B. POST /api/admin/syllabus/preview-pdf
// Extracts Module Title, Topic Title, and Subtitle separately for admin verification before saving
// ─────────────────────────────────────────────────────────
exports.previewSyllabusPdf = async (req, res) => {
  try {
    let rawText = req.body.text || '';
    const domainKey = (req.body.domain || 'general').toLowerCase().replace(/[^a-z0-9]/g, '');
    const courseTitle = req.body.courseTitle || '';

    if (req.file) {
      const extracted = await extractTextFromPdf(req.file.buffer, courseTitle, domainKey);
      if (!extracted || !extracted.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Unable to extract readable text from the uploaded PDF. Please upload a valid text-based PDF syllabus.'
        });
      }
      rawText = extracted;
    }

    if (!rawText || !rawText.trim()) {
      return res.status(400).json({
        success: false,
        message: 'No syllabus content provided.'
      });
    }

    const { detectTechnology } = require('../services/technologyDetectionEngine');
    const { extractTitleAndSubtitle } = require('../services/syllabusTextSanitizer');
    const detectedTech = detectTechnology({
      topic: rawText.slice(0, 1500),
      moduleTitle: '',
      courseTitle,
      domainKey
    });

    const parsedModules = splitTextIntoModules(rawText, domainKey);
    const ambiguousFlags = [];

    const structuredModules = (parsedModules || []).map((mod, idx) => {
      const rawSubs = Array.isArray(mod.subtitles) ? mod.subtitles : [];
      const topics = (mod.topics || []).map((t, tIdx) => {
        const { title, subtitle } = extractTitleAndSubtitle(t);
        return {
          title: title || t,
          subtitle: subtitle || rawSubs[tIdx] || ''
        };
      });

      if (!mod.title || mod.title.length < 3) {
        ambiguousFlags.push(`Module ${idx + 1} has an ambiguous title and needs admin review.`);
      }

      return {
        order: mod.order || idx + 1,
        moduleTitle: mod.title,
        duration: mod.duration || '1 hr',
        topics
      };
    });

    if (structuredModules.length === 0) {
      ambiguousFlags.push('Could not automatically detect clear module headings; admin review recommended.');
    }

    return res.json({
      success: true,
      data: {
        detectedTechnology: detectedTech?.name || 'General',
        modules: structuredModules,
        ambiguousFlags
      }
    });
  } catch (err) {
    console.error('previewSyllabusPdf error:', err);
    return res.status(500).json({ success: false, message: err.message || 'Failed to preview syllabus.' });
  }
};

// ─────────────────────────────────────────────────────────
// 12. POST /api/admin/syllabus/upload-pdf
// Uploads PDF, parses syllabus, splits into modules, and
// automatically creates 10-15 tasks per module as a reliable background job!
// ─────────────────────────────────────────────────────────
exports.uploadSyllabusPdf = async (req, res) => {
  try {
    let rawText = req.body.text || '';
    const targetCourseId = req.body.courseId || null;
    const domainKey = (req.body.domain || 'java').toLowerCase().replace(/[^a-z0-9]/g, '');
    const courseTitle = req.body.courseTitle || DOMAIN_CONFIG[domainKey]?.title || `${domainKey.toUpperCase()} Course`;
    const tasksPerModule = Math.min(15, Math.max(10, parseInt(req.body.tasksPerModule, 10) || 12));
    const isNewCourse = req.body.isNewCourse === 'true' || req.body.isNewCourse === true;

    // 1. Extract text from uploaded PDF file if present
    if (req.file) {
      try {
        const extracted = await extractTextFromPdf(req.file.buffer, courseTitle, domainKey);
        if (extracted && extracted.trim()) {
          rawText = extracted;
        } else {
          return res.status(400).json({
            success: false,
            message: 'Unable to extract text from the uploaded PDF. Please upload a valid text-based PDF syllabus.',
            errorType: 'PDF_TEXT_EXTRACTION_FAILED'
          });
        }
      } catch (pdfErr) {
        console.warn('PDF parsing error in uploadSyllabusPdf:', pdfErr.message);
        return res.status(400).json({
          success: false,
          message: 'Unable to extract text from the uploaded PDF. Please upload a valid text-based PDF syllabus.',
          errorType: 'PDF_TEXT_EXTRACTION_FAILED'
        });
      }
    }

    if (!rawText || !rawText.trim()) {
      return res.status(400).json({
        success: false,
        message: 'No syllabus content provided. Please upload a PDF or enter syllabus text.',
        errorType: 'NO_SYLLABUS_CONTENT'
      });
    }

    // 2. Identify actual technology and detect domain mismatch dynamically
    const { detectTechnology } = require('../services/technologyDetectionEngine');
    const detectedTech = detectTechnology({
      topic: rawText.slice(0, 1500),
      moduleTitle: '',
      courseTitle,
      domainKey
    });

    let domainWarning = null;
    let effectiveDomainKey = domainKey;

    const courseDomainNorm = (domainKey || '').toLowerCase();
    const courseTitleNorm = (courseTitle || '').toLowerCase();
    const detectedNameNorm = (detectedTech.name || '').toLowerCase();

    const isDomainMismatch = (
      (detectedNameNorm.includes('angular') && !courseDomainNorm.includes('angular') && !courseTitleNorm.includes('angular')) ||
      (detectedNameNorm.includes('react') && !courseDomainNorm.includes('react') && !courseTitleNorm.includes('react')) ||
      (detectedNameNorm.includes('python') && !courseDomainNorm.includes('python') && !courseTitleNorm.includes('python')) ||
      (detectedNameNorm.includes('java') && !detectedNameNorm.includes('script') && !courseDomainNorm.includes('java') && !courseTitleNorm.includes('java')) ||
      ((detectedNameNorm.includes('cpp') || detectedNameNorm.includes('c++')) && !courseDomainNorm.includes('cpp') && !courseDomainNorm.includes('c++') && !courseTitleNorm.includes('c++'))
    );

    if (isDomainMismatch) {
      domainWarning = `Notice: Uploaded syllabus is for ${detectedTech.name}, but course is ${courseTitle}. Modules and questions are dynamically generated specifically for ${detectedTech.name}.`;
      if (detectedNameNorm.includes('angular') || detectedNameNorm.includes('typescript')) effectiveDomainKey = 'angular';
      else if (detectedNameNorm.includes('react')) effectiveDomainKey = 'react';
      else if (detectedNameNorm.includes('python')) effectiveDomainKey = 'python';
      else if (detectedNameNorm.includes('cpp') || detectedNameNorm.includes('c++')) effectiveDomainKey = 'cpp';
      else if (detectedNameNorm.includes('sql')) effectiveDomainKey = 'sql';
    }

    // 3. Ensure or Create Course
    let course;
    if (targetCourseId) {
      course = await Course.findById(targetCourseId);
      if (!course) {
        return res.status(404).json({
          success: false,
          message: 'Selected course not found. Please select an existing valid course before updating syllabus.',
          errorType: 'COURSE_NOT_FOUND'
        });
      }
    }

    // Strict Domain Mismatch Protection for Existing Courses:
    // If an admin uploads a mismatched syllabus (e.g. C++ syllabus to a React course), report and reject the mismatch
    // to prevent mixing unrelated course content or generating wrong compiler questions.
    if (course && isDomainMismatch && !isNewCourse) {
      if (req.body.forceUpdate !== 'true' && req.body.forceUpdate !== true) {
        return res.status(400).json({
          success: false,
          errorType: 'SYLLABUS_DOMAIN_MISMATCH',
          message: `Syllabus domain mismatch: The uploaded syllabus is for ${detectedTech.name}, but this course is "${course.title || courseTitle}". Please upload a matching syllabus for ${course.title || courseTitle}.`,
          detectedTechnology: detectedTech.name,
          courseTitle: course.title || courseTitle
        });
      }
    }

    if (!course && isNewCourse) {
      const slug = (req.body.slug || courseTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-')).replace(/^-|-$/g, '');
      course = await Course.findOne({ slug });
      if (!course) {
        course = await Course.create({
          title: courseTitle,
          slug,
          description: req.body.description || `Comprehensive syllabus training for ${courseTitle}.`,
          category: req.body.category || 'Software Development',
          level: req.body.level || 'All Levels',
          icon: req.body.icon || '📖',
          color: req.body.color || 'from-blue-600 to-indigo-600',
          durationWeeks: parseInt(req.body.durationWeeks, 10) || 12,
          totalHours: parseInt(req.body.totalHours, 10) || 120,
          isActive: true
        });
      }
    } else if (!course) {
      course = await ensureDomainCourse(effectiveDomainKey, targetCourseId, courseTitle);
    }

    // 4. Intelligently split text into structured modules based on actual syllabus content
    const parsedModules = splitTextIntoModules(rawText, effectiveDomainKey);

    if (!parsedModules || parsedModules.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Could not detect structured modules from the syllabus. Please check the PDF document structure.',
        errorType: 'NO_STRUCTURED_MODULES_DETECTED'
      });
    }

    // 5. Complete Previous Syllabus Deactivation & Fresh Module Replacement
    // Increment course.syllabusVersion so any prior jobs/modules are clearly separated
    const nextVersion = (course.syllabusVersion || 1) + 1;
    course.syllabusVersion = nextVersion;
    course.syllabusPdfVersion = (course.syllabusPdfVersion || 0) + 1;
    course.syllabusPdfFileName = req.file ? req.file.originalname : (course.syllabusPdfFileName || 'Syllabus_Document.pdf');
    course.syllabusUploadedAt = new Date();
    course.syllabusExtractionStatus = 'extracted';
    if (detectedTech?.name) {
      course.syllabusDetectedTechnology = detectedTech.name;
    }

    // Cancel any previous pending or generating jobs for this course
    await SyllabusGenerationJob.updateMany(
      { courseId: course._id, status: { $in: ['generating', 'pending'] } },
      { $set: { status: 'cancelled', error: 'Superceded by newer syllabus upload.' } }
    ).catch(() => {});

    // Cleanly archive or delete old modules for this course
    const existingCourseModules = await Module.find({ courseId: course._id });
    for (const em of existingCourseModules) {
      const hasProgress = await StudentDomainProgress.countDocuments({
        moduleId: em._id,
        status: { $in: ['in_progress', 'completed'] }
      });
      if (hasProgress > 0) {
        em.isPublished = false;
        em.isArchived = true;
        await em.save().catch(() => {});
        await DomainTask.updateMany({ moduleId: em._id }, { $set: { isActive: false, isArchived: true } });
      } else {
        await DomainTask.deleteMany({ moduleId: em._id });
        await Module.findByIdAndDelete(em._id);
      }
    }

    // Remove obsolete unattempted interview questions for this course
    await InterviewQuestion.deleteMany({ courseId: course._id });

    // Synchronously create fresh Module documents in MongoDB for the new syllabus
    const createdModules = [];
    for (let i = 0; i < parsedModules.length; i++) {
      const pMod = parsedModules[i];
      const modDoc = await Module.create({
        courseId: course._id,
        domain: effectiveDomainKey,
        title: pMod.title,
        description: pMod.description || `Comprehensive module covering ${pMod.title}.`,
        topics: (Array.isArray(pMod.topics) && pMod.topics.length > 0) ? pMod.topics : [pMod.title],
        duration: pMod.duration || '1 hr',
        order: i + 1,
        syllabusVersion: nextVersion,
        technology: detectedTech?.name || course.title,
        compiler: detectedTech?.compilerId || 'javascript',
        isPublished: true,
        isArchived: false
      });
      createdModules.push(modDoc);
    }

    course.syllabusQuestionStats = {
      total: 0,
      easy: 0,
      medium: 0,
      hard: 0,
      arena: 0,
      mock: 0,
      module: 0,
      published: 0,
      pendingReview: 0
    };
    await course.save().catch(() => {});
    invalidateCourseCountsCache(course._id);

    // 6. Delegate heavy question generation to background job worker with the newly created modules
    const job = await createAndStartSyllabusJob({
      course,
      domainKey: effectiveDomainKey,
      courseTitle: course.title || courseTitle,
      rawText,
      parsedModules,
      createdModules,
      tasksPerModule,
      isNewCourse
    });

    if (course) {
      course.syllabusGenerationJobId = job._id;
      await course.save().catch(() => {});
    }

    return res.json({
      success: true,
      message: `Syllabus parsed into ${parsedModules.length} module(s). Task generation is processing in the background.`,
      warning: domainWarning,
      data: {
        jobId: job._id,
        courseId: course._id,
        courseTitle: course.title,
        domain: effectiveDomainKey,
        detectedTechnology: detectedTech.name,
        totalModules: parsedModules.length,
        status: 'generating',
        progress: 10
      }
    });

  } catch (err) {
    console.error('uploadSyllabusPdf error:', err);
    return res.status(500).json({
      success: false,
      message: err.message || 'Server encountered an error while initializing syllabus generation job.',
      errorType: 'SYLLABUS_INITIALIZATION_ERROR'
    });
  }
};

// ─────────────────────────────────────────────────────────
// 13. GET /api/admin/syllabus/generation-status/:courseId
// Returns generation progress and stats across all 4 modules
// ─────────────────────────────────────────────────────────
exports.getGenerationStatus = async (req, res) => {
  try {
    const { courseId } = req.params;

    // Handle overall platform question bank stats across all courses
    if (courseId === 'overall') {
      const stats = await getOverallPlatformQuestionStats();

      return res.json({
        success: true,
        data: {
          courseId: 'overall',
          courseTitle: 'All Courses (Catalog Overall)',
          isOverall: true,
          job: {
            status: stats.total > 0 ? 'completed' : 'pending',
            progress: stats.total > 0 ? 100 : 0,
            currentStep: stats.total > 0
              ? `Overall Question Bank across ${stats.totalCourses} Course(s) and ${stats.totalModules} Module(s).`
              : 'No courses or questions available yet. Upload a course syllabus to get started.'
          },
          counts: stats
        }
      });
    }

    let course = null;
    let latestJob = null;

    if (mongoose.Types.ObjectId.isValid(courseId)) {
      // 1. Check if courseId is actually a jobId
      latestJob = await SyllabusGenerationJob.findById(courseId);
      if (latestJob) {
        course = await Course.findById(latestJob.courseId);
      } else {
        // 2. Check if courseId is a Course document ID
        course = await Course.findById(courseId);
        if (course) {
          latestJob = await SyllabusGenerationJob.findOne({ courseId: course._id }).sort({ createdAt: -1 });
        }
      }
    }

    if (!course && !latestJob) {
      return res.status(404).json({ success: false, message: 'Course or generation record not found.' });
    }

    if (!course && latestJob) {
      course = { _id: latestJob.courseId, title: latestJob.courseTitle, slug: latestJob.domain, domain: latestJob.domain };
    }

    // Auto-expire stale generating jobs (> 3 minutes without progress) so UI buttons never remain permanently locked
    if (latestJob && latestJob.status === 'generating' && latestJob.updatedAt) {
      const ageMs = Date.now() - new Date(latestJob.updatedAt).getTime();
      if (ageMs > 3 * 60 * 1000) {
        latestJob.status = 'failed';
        latestJob.errorMessage = 'Previous generation timed out. You can re-upload or retry.';
        await latestJob.save().catch(() => {});
      }
    }

    const domainKey = normalizeDomainKey(course.slug || course.domain || course.title);

    // Auto-heal stale jobs (> 3 minutes without update)
    if (latestJob && latestJob.status === 'generating') {
      const msSinceLastUpdate = Date.now() - new Date(latestJob.updatedAt).getTime();
      if (msSinceLastUpdate > 180000) {
        latestJob.status = 'failed';
        latestJob.error = 'Generation stalled or server was restarted. Click Resume to continue from last saved module without data loss.';
        latestJob.recoveryStatus = 'recovering';
        await latestJob.save();
      }
    }

    // Always compute live authoritative counts from MongoDB (never return stale job counters that mismatch detailed lists)
    const counts = await calculateCourseQuestionCounts(course._id, domainKey, true);
    if (latestJob && latestJob.status === 'generating' && latestJob.stats) {
      counts.completedModules = latestJob.stats.completedModules || 0;
      counts.failedModules = latestJob.stats.failedModules || 0;
    }

    const isConnected = mongoose.connection.readyState === 1;

    const mpList = Array.isArray(latestJob?.moduleProgress) ? latestJob.moduleProgress : [];
    const accurateCompletedMods = mpList.length > 0
      ? mpList.filter(m => m.status === 'completed').length
      : (latestJob?.stats?.completedModules || (latestJob?.status === 'completed' ? (counts.totalModules || 4) : 0));
    const accurateFailedMods = mpList.length > 0
      ? mpList.filter(m => m.status === 'failed' || m.status === 'partially_completed').length
      : (latestJob?.stats?.failedModules || 0);

    return res.json({
      success: true,
      data: {
        courseId: course._id,
        courseTitle: course.title,
        domain: domainKey,
        monitoring: {
          backendConnection: 'online',
          mongodbConnection: isConnected ? 'connected' : 'disconnected',
          aiServiceStatus: 'active',
          currentModule: latestJob?.currentModule || 'All modules ready',
          totalModules: latestJob?.stats?.totalModules || counts.totalModules || 4,
          completedModules: accurateCompletedMods,
          failedModules: accurateFailedMods,
          generatedQuestionsCount: counts.total || 0,
          jobStatus: latestJob?.status || (counts.total > 0 ? 'completed' : 'pending')
        },
        pdfInfo: {
          fileName: course.syllabusPdfFileName || null,
          version: course.syllabusPdfVersion || 1,
          uploadedAt: course.syllabusUploadedAt || null,
          extractionStatus: course.syllabusExtractionStatus || (course.syllabusText ? 'extracted' : 'idle')
        },
        job: latestJob || {
          status: (counts.interviewArena > 0 || counts.testingPractice > 0) ? 'completed' : 'pending',
          progress: (counts.interviewArena > 0 || counts.testingPractice > 0) ? 100 : 0,
          currentStep: 'Idle'
        },
        counts
      }
    });
  } catch (err) {
    console.error('getGenerationStatus error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 14. GET /api/admin/syllabus/course-questions/:courseId
// Returns questions generated per course, module and target feature
// ─────────────────────────────────────────────────────────
exports.getCourseQuestions = async (req, res) => {
  try {
    const { courseId } = req.params;
    const { targetFeature, moduleId, verificationStatus, search } = req.query;

    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({ success: false, message: 'Course not found.' });
    }

    const domainKey = (course.slug || course.title).toLowerCase().replace(/[^a-z0-9]/g, '');

    const queryFilter = {
      courseId: course._id,
      isActive: true,
      isArchived: { $ne: true }
    };
    if (moduleId && mongoose.Types.ObjectId.isValid(moduleId)) {
      queryFilter.moduleId = moduleId;
    }
    if (verificationStatus && verificationStatus !== 'all') {
      queryFilter.verificationStatus = verificationStatus;
    }

    let interviewArenaList = [];
    let moduleQuestionsList = [];
    let mockInterviewList = [];
    let testingPracticeList = [];

    // Filter by targetFeature if specified
    if (!targetFeature || targetFeature === 'all' || targetFeature === 'INTERVIEW_ARENA') {
      interviewArenaList = await InterviewQuestion.find({
        ...queryFilter,
        targetFeature: { $in: ['INTERVIEW_ARENA', 'interview'] }
      }).populate('moduleId', 'title order').sort({ createdAt: -1 });
    }

    if (!targetFeature || targetFeature === 'all' || targetFeature === 'MODULE_QUESTIONS') {
      moduleQuestionsList = await InterviewQuestion.find({
        ...queryFilter,
        targetFeature: 'MODULE_QUESTIONS'
      }).populate('moduleId', 'title order').sort({ createdAt: -1 });
    }

    if (!targetFeature || targetFeature === 'all' || targetFeature === 'MOCK_INTERVIEW') {
      mockInterviewList = await InterviewQuestion.find({
        ...queryFilter,
        targetFeature: { $in: ['MOCK_INTERVIEW', 'mock'] }
      }).populate('moduleId', 'title order').sort({ createdAt: -1 });
    }

    if (!targetFeature || targetFeature === 'all' || targetFeature === 'TESTING_PRACTICE') {
      testingPracticeList = await DomainTask.find({
        ...queryFilter
      }).populate('moduleId', 'title order').sort({ order: 1 });
    }

    const counts = await calculateCourseQuestionCounts(course._id, domainKey, true);

    return res.json({
      success: true,
      data: {
        course: { _id: course._id, title: course.title, domain: domainKey },
        counts,
        interviewArena: interviewArenaList,
        moduleQuestions: moduleQuestionsList,
        mockInterview: mockInterviewList,
        testingPractice: testingPracticeList
      }
    });
  } catch (err) {
    console.error('getCourseQuestions error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 15. POST /api/admin/syllabus/generate-questions/:courseId
// Triggers automatic question generation for all 4 modules asynchronously
// ─────────────────────────────────────────────────────────
exports.triggerGenerateCourseQuestions = async (req, res) => {
  try {
    const { courseId } = req.params;
    const { questionsPerTopic, forceRegenerate } = req.body;

    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({ success: false, message: 'Course not found.' });
    }

    const domainKey = normalizeDomainKey(course.slug || course.domain || course.title);

    // Look for an existing job
    let job = await SyllabusGenerationJob.findOne({ courseId }).sort({ createdAt: -1 });

    // If job was actively updated within last 20 seconds and marked generating, don't duplicate
    const isRecentlyActive = job && job.status === 'generating' && (Date.now() - new Date(job.updatedAt).getTime() < 20000);
    if (isRecentlyActive && !forceRegenerate) {
      return res.json({
        success: true,
        message: 'Question generation is currently running in background.',
        data: { jobId: job._id, status: 'generating', progress: job.progress }
      });
    }

    // Initialize or reset job document
    job = await SyllabusGenerationJob.create({
      courseId: course._id,
      domain: domainKey,
      courseTitle: course.title,
      status: 'generating',
      progress: 0,
      currentStep: 'Starting parallel generation for syllabus modules...',
      startedAt: new Date(),
      stats: {
        totalModules: 0,
        completedModules: 0,
        interviewArenaCount: 0,
        mockInterviewCount: 0,
        testingPracticeCount: 0,
        totalQuestions: 0,
        verifiedCount: 0,
        testedCount: 0,
        flaggedCount: 0,
        failedBatches: 0,
        remainingBatches: 0
      }
    });

    // Run syllabus-driven question generation pipeline in background
    setImmediate(async () => {
      try {
        await extractCourseSyllabusTopics(course._id);
        await generateAllSyllabusQuestionBanks(course._id, {
          onProgress: async (p) => {
            job.progress = Math.min(95, Math.round(p.percent));
            job.currentStep = `Module ${p.moduleOrder}: ${p.moduleTitle} (${p.percent}%)`;
            await job.save().catch(() => {});
          }
        });

        job.status = 'completed';
        job.progress = 100;
        job.currentStep = 'All syllabus topics successfully covered across Interview Arena, Module, and Mock banks';
        await job.save().catch(() => {});
      } catch (err) {
        console.error('[Background Generation Fatal Error]:', err);
        job.status = 'failed';
        job.currentStep = err.message;
        await job.save().catch(() => {});
      }
    });

    return res.json({
      success: true,
      message: `Automatic syllabus question generation initiated for ${course.title}. Processing Interview Arena, Module Questions, and Mock Interview banks.`,
      data: {
        jobId: job._id,
        status: 'generating',
        progress: 0
      }
    });
  } catch (err) {
    console.error('triggerGenerateCourseQuestions error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 16. POST /api/admin/syllabus/regenerate-topic
// Regenerates questions for a specific topic without touching others
// ─────────────────────────────────────────────────────────
exports.regenerateTopic = async (req, res) => {
  try {
    const { courseId, moduleId, topic } = req.body;
    if (!courseId || !moduleId || !topic) {
      return res.status(400).json({ success: false, message: 'courseId, moduleId, and topic are required.' });
    }

    const result = await regenerateTopicQuestions({ courseId, moduleId, topic });

    return res.json({
      success: true,
      message: `Topic "${topic}" questions successfully regenerated across all 4 modules!`,
      data: result
    });
  } catch (err) {
    console.error('regenerateTopic error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 17. POST /api/admin/syllabus/retry-generation/:jobId
// Retries a failed or stalled generation job
// ─────────────────────────────────────────────────────────
exports.retryGeneration = async (req, res) => {
  try {
    const { jobId } = req.params;
    const job = await SyllabusGenerationJob.findById(jobId);
    if (!job) {
      return res.status(404).json({ success: false, message: 'Job not found.' });
    }

    if (job.status === 'generating' && job.updatedAt && (Date.now() - new Date(job.updatedAt).getTime()) < 90 * 1000) {
      return res.json({
        success: true,
        message: 'Generation job is already running in background.',
        data: { jobId: job._id, status: 'generating' }
      });
    }

    if (job.parsedModules && job.parsedModules.length > 0) {
      await resumeSyllabusJob(job._id);
    } else {
      job.status = 'generating';
      job.recoveryStatus = 'resumed';
      job.retryCount = (job.retryCount || 0) + 1;
      job.currentStep = 'Resuming question generation in background...';
      await job.save();

      if (process.env.VERCEL) {
        await generateSyllabusQuestions(job.courseId, { jobId: job._id, forceRegenerate: false });
      } else {
        setImmediate(() => {
          generateSyllabusQuestions(job.courseId, { jobId: job._id, forceRegenerate: false }).catch(err => {
            console.error('[Retry Background Generation Error]:', err);
          });
        });
      }
    }

    return res.json({
      success: true,
      message: 'Generation job resumed from last completed module.',
      data: { jobId: job._id, status: 'generating' }
    });
  } catch (err) {
    console.error('retryGeneration error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// POST /api/admin/syllabus/cancel-job/:jobId
// Safely halts a generation job without deleting already saved tasks
// ─────────────────────────────────────────────────────────
exports.cancelJob = async (req, res) => {
  try {
    const { jobId } = req.params;
    const job = await SyllabusGenerationJob.findById(jobId);
    if (!job) {
      return res.status(404).json({ success: false, message: 'Job not found.' });
    }

    if (job.status === 'generating' && job.updatedAt && (Date.now() - new Date(job.updatedAt).getTime()) < 90 * 1000) {
      return res.json({
        success: true,
        message: 'Generation job is already running in background.',
        data: { jobId: job._id, status: 'generating' }
      });
    }

    job.status = 'cancelled';
    job.error = 'Generation cancelled by administrator. Saved modules and tasks have been preserved.';
    job.currentStep = 'Generation cancelled by administrator. Saved tasks are preserved.';
    job.completedAt = new Date();
    await job.save();

    return res.json({
      success: true,
      message: 'Generation job cancelled successfully. All completed modules and saved tasks are preserved.',
      data: { jobId: job._id, status: 'cancelled' }
    });
  } catch (err) {
    console.error('cancelJob error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 18. PUT /api/admin/syllabus/question/:type/:id
// Review and edit a question, rerun compiler/MCQ validation, and update audit log
// ─────────────────────────────────────────────────────────
exports.updateQuestion = async (req, res) => {
  try {
    const { type, id } = req.params;
    const body = req.body;

    let doc = null;

    if (type === 'interview' || type === 'mock' || type === 'question') {
      doc = await InterviewQuestion.findById(id);
    } else if (type === 'task' || type === 'testing') {
      doc = await DomainTask.findById(id);
    } else if (type === 'game') {
      doc = await Challenge.findById(id);
    }

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Question or task not found.' });
    }

    const previousStatus = doc.verificationStatus || 'verified';

    // Apply edited fields preserving original _id
    if (body.title !== undefined) doc.title = body.title.trim();
    if (body.problemStatement !== undefined) doc.problemStatement = body.problemStatement;
    if (body.description !== undefined) doc.description = body.description;
    if (body.inputFormat !== undefined) doc.inputFormat = body.inputFormat;
    if (body.outputFormat !== undefined) doc.outputFormat = body.outputFormat;
    if (body.constraints !== undefined) doc.constraints = body.constraints;
    if (body.sampleInput !== undefined) doc.sampleInput = body.sampleInput;
    if (body.sampleOutput !== undefined) doc.sampleOutput = body.sampleOutput;
    if (body.expectedOutput !== undefined) doc.expectedOutput = body.expectedOutput;
    if (body.difficulty !== undefined) doc.difficulty = body.difficulty;
    if (body.points !== undefined) doc.points = Number(body.points) || 10;
    if (body.referenceSolution !== undefined) {
      doc.referenceSolution = body.referenceSolution;
      if (doc.solutionCode !== undefined) doc.solutionCode = body.referenceSolution;
      if (doc.testingSolution !== undefined) doc.testingSolution = body.referenceSolution;
    }
    if (body.testCases !== undefined && Array.isArray(body.testCases)) {
      doc.testCases = body.testCases;
    }
    if (body.explanation !== undefined) doc.explanation = body.explanation;
    if (body.options !== undefined && Array.isArray(body.options)) {
      doc.options = body.options;
    }
    if (body.correctAnswer !== undefined) {
      doc.correctAnswer = body.correctAnswer;
    }
    if (body.compiler !== undefined) doc.compiler = body.compiler;
    if (body.technology !== undefined) doc.technology = body.technology;

    // Run Compiler / MCQ Validation
    const validation = await validateQuestionContent({
      doc,
      fields: body,
      language: doc.compiler || doc.technology || doc.domain || 'javascript'
    });

    doc.lastValidatedAt = new Date();
    doc.updatedBy = req.user?._id || null;

    if (validation.isValid) {
      doc.verificationStatus = 'tested';
      doc.flagged = false;
      doc.isTested = true;
      doc.flagReason = '';
      doc.compilerError = null;
      doc.failedTestCases = [];
      doc.recoveredAt = new Date();
    } else {
      doc.verificationStatus = 'failed';
      doc.flagged = false;
      doc.isTested = false;
      doc.compilerError = validation.compilerError || validation.reason || 'Validation failed';
      doc.failedTestCases = validation.failedTestCases || [];
    }

    if (!Array.isArray(doc.auditHistory)) doc.auditHistory = [];
    doc.auditHistory.push({
      action: 'EDIT',
      performedBy: req.user?._id || null,
      performedByName: req.user?.name || req.user?.email || 'Admin',
      timestamp: new Date(),
      reason: validation.isValid
        ? 'Question edited and compiler validation passed.'
        : `Question edited but validation failed: ${validation.reason}`,
      previousStatus,
      newStatus: doc.verificationStatus,
      details: {
        isValid: validation.isValid,
        reason: validation.reason,
        compilerError: validation.compilerError
      }
    });

    await doc.save();

    const counts = await calculateCourseQuestionCounts(doc.courseId, doc.domain);

    return res.json({
      success: true,
      message: validation.isValid
        ? 'Question saved and compiler validation passed successfully!'
        : `Question saved, but flagged: ${validation.reason}`,
      data: doc,
      validation,
      counts
    });
  } catch (err) {
    console.error('updateQuestion error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// DELETE /api/admin/syllabus/question/:type/:id
// Safely archives question, preserves student submissions, and updates counts
// ─────────────────────────────────────────────────────────
exports.deleteQuestion = async (req, res) => {
  try {
    const { type, id } = req.params;
    let doc = null;

    if (type === 'interview' || type === 'mock' || type === 'question') {
      doc = await InterviewQuestion.findById(id);
    } else if (type === 'task' || type === 'testing') {
      doc = await DomainTask.findById(id);
    } else if (type === 'game') {
      doc = await Challenge.findById(id);
    }

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Question or task not found.' });
    }

    // Safety check: Prevent deletion if active generation job is running on this course
    if (doc.courseId) {
      const activeJob = await SyllabusGenerationJob.findOne({
        courseId: doc.courseId,
        status: 'generating'
      });
      if (activeJob) {
        return res.status(400).json({
          success: false,
          message: 'Cannot delete question while AI syllabus generation is actively processing this course. Please pause or cancel generation first.'
        });
      }
    }

    // Soft delete to preserve student progress, submissions, and audit log
    doc.isActive = false;
    if (!Array.isArray(doc.auditHistory)) doc.auditHistory = [];
    doc.auditHistory.push({
      action: 'DELETE',
      performedBy: req.user?._id || null,
      performedByName: req.user?.name || req.user?.email || 'Admin',
      timestamp: new Date(),
      reason: req.body?.reason || 'Question deleted by administrator.',
      previousStatus: doc.verificationStatus || 'verified',
      newStatus: 'DELETED'
    });

    await doc.save();

    const counts = await calculateCourseQuestionCounts(doc.courseId, doc.domain);

    return res.json({
      success: true,
      message: `"${doc.title}" deleted successfully.`,
      counts
    });
  } catch (err) {
    console.error('deleteQuestion error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// POST /api/admin/syllabus/question/:type/:id/revalidate
// Reruns compiler/MCQ validation without editing content
// ─────────────────────────────────────────────────────────
exports.revalidateQuestion = async (req, res) => {
  try {
    const { type, id } = req.params;
    let doc = null;

    if (type === 'interview' || type === 'mock' || type === 'question') {
      doc = await InterviewQuestion.findById(id);
    } else if (type === 'task' || type === 'testing') {
      doc = await DomainTask.findById(id);
    }

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Question not found.' });
    }

    const previousStatus = doc.verificationStatus || 'pending';

    const validation = await validateQuestionContent({
      doc,
      language: doc.compiler || doc.technology || doc.domain || 'javascript'
    });

    doc.lastValidatedAt = new Date();

    if (validation.isValid) {
      doc.verificationStatus = 'tested';
      doc.flagged = false;
      doc.isTested = true;
      doc.flagReason = '';
      doc.compilerError = null;
      doc.failedTestCases = [];
      doc.recoveredAt = new Date();
    } else {
      doc.verificationStatus = 'failed';
      doc.flagged = false;
      doc.isTested = false;
      doc.compilerError = validation.compilerError || validation.reason || 'Validation failed';
      doc.failedTestCases = validation.failedTestCases || [];
    }

    if (!Array.isArray(doc.auditHistory)) doc.auditHistory = [];
    doc.auditHistory.push({
      action: 'REVALIDATE',
      performedBy: req.user?._id || null,
      performedByName: req.user?.name || req.user?.email || 'Admin',
      timestamp: new Date(),
      reason: validation.isValid ? 'Revalidation passed.' : `Revalidation failed: ${validation.reason}`,
      previousStatus,
      newStatus: doc.verificationStatus,
      details: validation
    });

    await doc.save();

    const counts = await calculateCourseQuestionCounts(doc.courseId, doc.domain);

    return res.json({
      success: validation.isValid,
      message: validation.isValid
        ? 'Validation passed! Question is tested & verified.'
        : `Validation failed: ${validation.reason}`,
      data: doc,
      validation,
      counts
    });
  } catch (err) {
    console.error('revalidateQuestion error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// POST /api/admin/syllabus/question/:type/:id/recover
// Recovers a flagged question only if validation passes
// ─────────────────────────────────────────────────────────
exports.recoverQuestion = async (req, res) => {
  try {
    const { type, id } = req.params;
    let doc = null;

    if (type === 'interview' || type === 'mock' || type === 'question') {
      doc = await InterviewQuestion.findById(id);
    } else if (type === 'task' || type === 'testing') {
      doc = await DomainTask.findById(id);
    }

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Question not found.' });
    }

    const validation = await validateQuestionContent({
      doc,
      language: doc.compiler || doc.technology || doc.domain || 'javascript'
    });

    doc.lastValidatedAt = new Date();

    if (!validation.isValid) {
      // Do not allow marking as tested if validation fails; never auto-flag!
      doc.verificationStatus = 'failed';
      doc.flagged = false;
      doc.isTested = false;
      doc.compilerError = validation.compilerError || validation.reason || 'Recovery failed validation.';
      doc.failedTestCases = validation.failedTestCases || [];

      if (!Array.isArray(doc.auditHistory)) doc.auditHistory = [];
      doc.auditHistory.push({
        action: 'RECOVER',
        performedBy: req.user?._id || null,
        performedByName: req.user?.name || req.user?.email || 'Admin',
        timestamp: new Date(),
        reason: `Recovery attempted but validation failed: ${validation.reason}`,
        previousStatus: doc.verificationStatus,
        newStatus: 'failed',
        details: validation
      });

      await doc.save();
      const counts = await calculateCourseQuestionCounts(doc.courseId, doc.domain);

      return res.status(400).json({
        success: false,
        message: `Recovery failed: ${validation.reason}`,
        flagReason: validation.reason,
        compilerError: validation.compilerError,
        failedTestCases: validation.failedTestCases,
        data: doc,
        counts
      });
    }

    // Validation passed! Safely recover question
    doc.verificationStatus = 'tested';
    doc.isTested = true;
    doc.flagReason = '';
    doc.compilerError = null;
    doc.failedTestCases = [];
    doc.recoveredAt = new Date();

    if (!Array.isArray(doc.auditHistory)) doc.auditHistory = [];
    doc.auditHistory.push({
      action: 'RECOVER',
      performedBy: req.user?._id || null,
      performedByName: req.user?.name || req.user?.email || 'Admin',
      timestamp: new Date(),
      reason: req.body?.reason || 'Question recovered: compiler & test-case validation passed successfully.',
      previousStatus: 'flagged',
      newStatus: 'tested',
      details: validation
    });

    await doc.save();
    const counts = await calculateCourseQuestionCounts(doc.courseId, doc.domain);

    return res.json({
      success: true,
      message: 'Question successfully recovered and verified by compiler.',
      data: doc,
      counts
    });
  } catch (err) {
    console.error('recoverQuestion error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// POST /api/admin/syllabus/question/:type/:id/override
// Admin manual override for non-technical flags with full audit history
// ─────────────────────────────────────────────────────────
exports.overrideQuestion = async (req, res) => {
  try {
    const { type, id } = req.params;
    const { reason } = req.body;

    if (!reason || !reason.trim()) {
      return res.status(400).json({
        success: false,
        message: 'A mandatory override reason must be provided by the administrator.'
      });
    }

    let doc = null;
    if (type === 'interview' || type === 'mock' || type === 'question') {
      doc = await InterviewQuestion.findById(id);
    } else if (type === 'task' || type === 'testing') {
      doc = await DomainTask.findById(id);
    }

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Question not found.' });
    }

    const previousStatus = doc.verificationStatus || 'flagged';

    // Set manual override status
    doc.verificationStatus = 'verified';
    doc.manualReviewStatus = 'OVERRIDDEN';
    // NOTE: per spec, admin override must never falsely mark coding solution as compiler-verified.
    // doc.isTested remains untouched.

    if (!Array.isArray(doc.auditHistory)) doc.auditHistory = [];
    doc.auditHistory.push({
      action: 'ADMIN_OVERRIDE',
      performedBy: req.user?._id || null,
      performedByName: req.user?.name || req.user?.email || 'Admin',
      timestamp: new Date(),
      reason: reason.trim(),
      previousStatus,
      newStatus: 'verified',
      details: {
        note: 'Manual administrative override applied. Compiler status not falsely altered.'
      }
    });

    await doc.save();
    const counts = await calculateCourseQuestionCounts(doc.courseId, doc.domain);

    return res.json({
      success: true,
      message: 'Administrative override recorded in audit history.',
      data: doc,
      counts
    });
  } catch (err) {
    console.error('overrideQuestion error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// GET /api/admin/syllabus/flagged-questions/:courseId
// Returns strictly flagged questions for deep review & recovery
// ─────────────────────────────────────────────────────────
exports.getFlaggedQuestions = async (req, res) => {
  try {
    const { courseId } = req.params;
    const { moduleId, topic, difficulty, questionType, flagReason, search } = req.query;

    let filter = {
      isActive: true,
      isArchived: { $ne: true },
      $or: [{ verificationStatus: 'flagged' }, { flagged: true }]
    };

    if (courseId !== 'overall') {
      const course = await Course.findOne({ _id: courseId, isActive: { $ne: false } });
      if (!course) {
        return res.json({
          success: true,
          data: {
            totalFlagged: 0,
            questions: []
          }
        });
      }
      filter.courseId = course._id;
    } else {
      const activeCourses = await Course.find({ isActive: { $ne: false } }).select('_id').lean();
      const validCourseIds = activeCourses.map(c => c._id);
      if (validCourseIds.length === 0) {
        return res.json({
          success: true,
          data: {
            totalFlagged: 0,
            questions: []
          }
        });
      }
      filter.courseId = { $in: validCourseIds };
    }

    if (moduleId && mongoose.Types.ObjectId.isValid(moduleId)) {
      filter.moduleId = moduleId;
    }
    if (topic && topic !== 'all') {
      filter.topic = new RegExp(topic, 'i');
    }
    if (difficulty && difficulty !== 'all') {
      filter.difficulty = difficulty;
    }

    const [tasks, questions] = await Promise.all([
      DomainTask.find(filter)
        .populate('moduleId', 'title order')
        .populate('courseId', 'title slug')
        .sort({ updatedAt: -1 })
        .lean(),
      InterviewQuestion.find({
        ...filter,
        targetFeature: { $in: ['INTERVIEW_ARENA', 'interview', 'MOCK_INTERVIEW', 'mock'] }
      })
        .populate('moduleId', 'title order')
        .populate('courseId', 'title slug')
        .sort({ updatedAt: -1 })
        .lean()
    ]);

    let combined = [
      ...tasks.map(t => ({
        ...t,
        itemType: 'task',
        categoryLabel: 'Testing & Practice',
        targetFeature: 'TESTING_PRACTICE'
      })),
      ...questions.map(q => ({
        ...q,
        itemType: 'interview',
        categoryLabel: q.targetFeature === 'MOCK_INTERVIEW' ? 'Mock Interview' : 'Interview Arena'
      }))
    ];

    if (questionType && questionType !== 'all') {
      combined = combined.filter(q => {
        const qType = String(q.questionType || q.taskType || 'coding').toLowerCase();
        return qType === questionType.toLowerCase();
      });
    }

    if (flagReason && flagReason !== 'all') {
      combined = combined.filter(q => {
        return (q.flagReason || '').toLowerCase().includes(flagReason.toLowerCase());
      });
    }

    if (search && search.trim()) {
      const s = search.trim().toLowerCase();
      combined = combined.filter(q => {
        return (
          (q.title || '').toLowerCase().includes(s) ||
          (q.problemStatement || '').toLowerCase().includes(s) ||
          (q.flagReason || '').toLowerCase().includes(s) ||
          (q.topic || '').toLowerCase().includes(s)
        );
      });
    }

    return res.json({
      success: true,
      data: {
        totalFlagged: combined.length,
        questions: combined
      }
    });
  } catch (err) {
    console.error('getFlaggedQuestions error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 19. PATCH /api/admin/syllabus/question/:type/:id/verification
// Approve, verify, or flag questions with audit log
// ─────────────────────────────────────────────────────────
exports.updateVerificationStatus = async (req, res) => {
  try {
    const { type, id } = req.params;
    const { status, reason } = req.body; // 'verified' | 'tested' | 'flagged' | 'pending'

    if (!['verified', 'tested', 'flagged', 'pending'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid verification status.' });
    }

    let doc = null;
    if (type === 'interview' || type === 'mock' || type === 'question') {
      doc = await InterviewQuestion.findById(id);
    } else if (type === 'task' || type === 'testing') {
      doc = await DomainTask.findById(id);
    }

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Record not found.' });
    }

    const previousStatus = doc.verificationStatus || 'pending';
    applyAuthoritativeStatus(doc, status);
    if (status === 'flagged') {
      doc.flagReason = reason || 'Flagged manually by administrator.';
      doc.flaggedAt = new Date();
    } else if (status === 'verified' || status === 'tested') {
      doc.flagReason = '';
      doc.approvedByAdmin = true;
    }

    if (!Array.isArray(doc.auditHistory)) doc.auditHistory = [];
    doc.auditHistory.push({
      action: status === 'flagged' ? 'FLAG' : 'REVALIDATE',
      performedBy: req.user?._id || null,
      performedByName: req.user?.name || req.user?.email || 'Admin',
      timestamp: new Date(),
      reason: reason || `Status changed from ${previousStatus} to ${status}.`,
      previousStatus,
      newStatus: status
    });

    await doc.save();
    const counts = await calculateCourseQuestionCounts(doc.courseId, doc.domain);

    return res.json({
      success: true,
      message: `Status updated to "${status}".`,
      data: doc,
      counts
    });
  } catch (err) {
    console.error('updateVerificationStatus error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 20. POST /api/admin/syllabus/publish-questions/:courseId
// Publishes verified questions to students
// ─────────────────────────────────────────────────────────
exports.publishCourseQuestions = async (req, res) => {
  try {
    const { courseId } = req.params;
    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({ success: false, message: 'Course not found.' });
    }

    const domainKey = (course.slug || course.title).toLowerCase().replace(/[^a-z0-9]/g, '');

    // Activate ONLY verified/tested questions strictly for this course (never publish unverified)
    const now = new Date();
    const qRes = await InterviewQuestion.updateMany(
      { courseId: course._id, verificationStatus: { $in: ['tested', 'verified'] }, flagged: { $ne: true } },
      { $set: { isActive: true, isPublished: true, publishedAt: now } }
    );

    const tRes = await DomainTask.updateMany(
      { courseId: course._id, verificationStatus: { $in: ['tested', 'verified'] }, flagged: { $ne: true } },
      { $set: { isActive: true, isEnabled: true, isPublished: true, publishedAt: now } }
    );

    return res.json({
      success: true,
      message: `Successfully published all verified questions for ${course.title} to students!`,
      data: {
        interviewQuestionsPublished: qRes.modifiedCount,
        tasksPublished: tRes.modifiedCount
      }
    });
  } catch (err) {
    console.error('publishCourseQuestions error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 21. GET /api/admin/syllabus/coverage-report
// Generates topic-by-topic syllabus coverage report across all 3 banks
// ─────────────────────────────────────────────────────────
exports.getSyllabusCoverageReport = async (req, res) => {
  try {
    const { courseId, domain } = req.query;
    const { generateSyllabusCoverageReport } = require('../services/syllabusQuestionSeederService');
    const report = await generateSyllabusCoverageReport(courseId, domain);
    return res.json({
      success: true,
      data: report
    });
  } catch (err) {
    console.error('getSyllabusCoverageReport error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 22. POST /api/admin/syllabus/sync-coverage
// Syncs and generates missing questions for all syllabus topics across all 3 banks
// ─────────────────────────────────────────────────────────
exports.syncSyllabusCoverage = async (req, res) => {
  try {
    const { courseId } = req.body;
    const { generateSyllabusCoverageReport } = require('../services/syllabusQuestionSeederService');
    const { auditAndRepairAllCourses } = require('../services/syllabusAuditAndRepairService');

    const auditReport = await auditAndRepairAllCourses({
      runSandbox: true,
      regenerateMissing: true,
      courseId: courseId || null
    });

    const report = await generateSyllabusCoverageReport(courseId);

    return res.json({
      success: true,
      message: `Successfully audited and synchronized syllabus questions across ${auditReport.coursesScanned} course(s).`,
      data: {
        auditReport,
        report
      }
    });
  } catch (err) {
    console.error('syncSyllabusCoverage error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 23. POST /api/admin/syllabus/generate-all-domains
// Triggers intelligent question generation across ALL domains dynamically from DB
// ─────────────────────────────────────────────────────────
exports.triggerGenerateAllDomains = async (req, res) => {
  try {
    const { forceRegenerate = false, questionsPerTopic = 2 } = req.body;
    const { generateAllDomainsGlobalSyllabusQuestions } = require('../services/syllabusQuestionGeneratorService');

    // Run asynchronously in background so client doesn't time out
    setImmediate(async () => {
      try {
        console.log('[triggerGenerateAllDomains] Background generation across ALL courses started...');
        const result = await generateAllDomainsGlobalSyllabusQuestions({
          forceRegenerate: Boolean(forceRegenerate),
          questionsPerTopic: Number(questionsPerTopic) || 2
        });
        console.log('[triggerGenerateAllDomains] Background multi-domain generation completed successfully:', result.totalCourses, 'courses processed.');
      } catch (err) {
        console.error('[triggerGenerateAllDomains] Background multi-domain generation error:', err);
      }
    });

    return res.status(202).json({
      success: true,
      message: 'Global domain-wise intelligent question generation initiated across all courses dynamically in the background.',
      status: 'initiated'
    });
  } catch (err) {
    console.error('triggerGenerateAllDomains error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 21. GET /api/admin/syllabus/orphaned-questions
// Inspect orphaned questions that do not belong to any active course
// ─────────────────────────────────────────────────────────
exports.getOrphanedQuestions = async (req, res) => {
  try {
    const activeCourses = await Course.find({ isActive: { $ne: false } }).select('_id title slug domain').lean();
    const validCourseIds = activeCourses.map(c => c._id);

    const orphanedQuery = {
      $or: [
        { courseId: { $nin: validCourseIds } },
        { courseId: null },
        { courseId: { $exists: false } }
      ]
    };

    const [orphanedIQ, orphanedDT, formerJobs] = await Promise.all([
      InterviewQuestion.find(orphanedQuery).select('_id title domain targetFeature courseId createdAt verificationStatus').lean(),
      DomainTask.find(orphanedQuery).select('_id title domain taskType courseId createdAt verificationStatus').lean(),
      SyllabusGenerationJob.find({}).select('courseId courseTitle domain createdAt status').lean()
    ]);

    const jobTitleMap = new Map();
    formerJobs.forEach(j => {
      if (j.courseId) {
        jobTitleMap.set(String(j.courseId), j.courseTitle || j.domain || 'Deleted Course');
      }
    });

    // Group orphaned items by former courseId
    const groupsMap = new Map();
    const processItem = (item, type) => {
      const cIdStr = item.courseId ? String(item.courseId) : 'unknown';
      const formerTitle = jobTitleMap.get(cIdStr) || item.domain || 'Unknown Previous Course';
      if (!groupsMap.has(cIdStr)) {
        groupsMap.set(cIdStr, {
          formerCourseId: cIdStr,
          formerCourseTitle: formerTitle,
          domain: item.domain || 'general',
          interviewArenaCount: 0,
          mockInterviewCount: 0,
          testingPracticeCount: 0,
          total: 0,
          items: []
        });
      }
      const g = groupsMap.get(cIdStr);
      g.total += 1;
      if (type === 'iq') {
        if (item.targetFeature === 'MOCK_INTERVIEW') g.mockInterviewCount += 1;
        else g.interviewArenaCount += 1;
      } else {
        g.testingPracticeCount += 1;
      }
      if (g.items.length < 50) {
        g.items.push({
          _id: item._id,
          title: item.title,
          type: type === 'iq' ? item.targetFeature : 'TESTING_PRACTICE',
          verificationStatus: item.verificationStatus,
          createdAt: item.createdAt
        });
      }
    };

    orphanedIQ.forEach(q => processItem(q, 'iq'));
    orphanedDT.forEach(t => processItem(t, 'dt'));

    const groups = Array.from(groupsMap.values());
    const totalOrphaned = orphanedIQ.length + orphanedDT.length;

    return res.json({
      success: true,
      data: {
        totalOrphaned,
        orphanedInterviewQuestions: orphanedIQ.length,
        orphanedTasks: orphanedDT.length,
        groups,
        availableActiveCourses: activeCourses.map(c => ({ _id: c._id, title: c.title, domain: c.domain }))
      }
    });
  } catch (err) {
    console.error('getOrphanedQuestions error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 22. POST /api/admin/syllabus/orphaned-questions/recover
// Re-assign orphaned questions to an active course
// ─────────────────────────────────────────────────────────
exports.recoverOrphanedQuestions = async (req, res) => {
  try {
    const { targetCourseId, fromCourseId, questionIds } = req.body;

    if (!targetCourseId || !mongoose.Types.ObjectId.isValid(targetCourseId)) {
      return res.status(400).json({ success: false, message: 'Valid targetCourseId is required.' });
    }

    const targetCourse = await Course.findOne({ _id: targetCourseId, isActive: { $ne: false } });
    if (!targetCourse) {
      return res.status(404).json({ success: false, message: 'Target active course not found.' });
    }

    let filter = {};
    if (questionIds && Array.isArray(questionIds) && questionIds.length > 0) {
      filter._id = { $in: questionIds };
    } else if (fromCourseId) {
      filter.courseId = fromCourseId === 'unknown' ? null : fromCourseId;
    } else {
      return res.status(400).json({ success: false, message: 'Must specify questionIds or fromCourseId to recover.' });
    }

    const domainKey = targetCourse.slug || targetCourse.domain || 'general';

    const [iqUpdate, dtUpdate] = await Promise.all([
      InterviewQuestion.updateMany(filter, {
        $set: {
          courseId: targetCourse._id,
          domain: domainKey,
          isActive: true
        }
      }),
      DomainTask.updateMany(filter, {
        $set: {
          courseId: targetCourse._id,
          domain: domainKey,
          isActive: true
        }
      })
    ]);

    const updatedTotal = (iqUpdate.modifiedCount || 0) + (dtUpdate.modifiedCount || 0);
    const newStats = await calculateCourseQuestionCounts(targetCourse._id, domainKey);

    return res.json({
      success: true,
      message: `Successfully recovered and assigned ${updatedTotal} questions to "${targetCourse.title}".`,
      data: {
        recoveredCount: updatedTotal,
        targetCourseId: targetCourse._id,
        counts: newStats
      }
    });
  } catch (err) {
    console.error('recoverOrphanedQuestions error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ─────────────────────────────────────────────────────────
// 23. DELETE /api/admin/syllabus/orphaned-questions/purge
// Permanently clean up orphaned questions that have no matching active course
// ─────────────────────────────────────────────────────────
exports.purgeOrphanedQuestions = async (req, res) => {
  try {
    const { fromCourseId } = req.body || {};
    const activeCourses = await Course.find({ isActive: { $ne: false } }).select('_id').lean();
    const validCourseIds = activeCourses.map(c => c._id);

    let filter = {
      $or: [
        { courseId: { $nin: validCourseIds } },
        { courseId: null },
        { courseId: { $exists: false } }
      ]
    };

    if (fromCourseId) {
      if (fromCourseId === 'unknown') {
        filter = { $or: [{ courseId: null }, { courseId: { $exists: false } }] };
      } else if (mongoose.Types.ObjectId.isValid(fromCourseId)) {
        filter = { courseId: new mongoose.Types.ObjectId(fromCourseId) };
      }
    }

    const [iqResult, dtResult] = await Promise.all([
      InterviewQuestion.deleteMany(filter),
      DomainTask.deleteMany(filter)
    ]);

    const deletedTotal = (iqResult.deletedCount || 0) + (dtResult.deletedCount || 0);
    const overallStats = await getOverallPlatformQuestionStats();

    return res.json({
      success: true,
      message: `Successfully purged ${deletedTotal} orphaned records from database.`,
      data: {
        deletedCount: deletedTotal,
        stats: overallStats
      }
    });
  } catch (err) {
    console.error('purgeOrphanedQuestions error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

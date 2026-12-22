const mongoose = require('mongoose');
const SyllabusGenerationJob = require('../models/SyllabusGenerationJob');
const Course = require('../models/Course');
const Module = require('../models/Module');
const DomainTask = require('../models/DomainTask');
const InterviewQuestion = require('../models/InterviewQuestion');
const StudentDomainProgress = require('../models/StudentDomainProgress');
const { generateTasksForModule } = require('./syllabusGeneratorService');
const { extractCourseSyllabusTopics } = require('./syllabusTopicExtractorService');
const { generateAllSyllabusQuestionBanks } = require('./syllabusQuestionSeederService');
const { captureError } = require('./errorAlertService');
const { invalidateCourseCountsCache } = require('./questionManagementService');
const { identifyAndPersistCourse } = require('./courseIdentificationEngine');
const systemLogger = require('./systemLogger');

// Atomic job execution lock to guarantee one job runs only once at a time
const activeRunningJobIds = new Set();

/**
 * Creates and initializes a background syllabus task & question generation job.
 * Returns the created job immediately so the HTTP response is instantaneous.
 */
async function createAndStartSyllabusJob({
  course,
  domainKey,
  courseTitle,
  rawText,
  parsedModules,
  createdModules = [],
  tasksPerModule = 12,
  isNewCourse = false
}) {
  course.syllabusText = rawText;
  await course.save().catch(() => {});

  // Cancel any previous pending or generating jobs for this course to prevent stale overwrites
  await SyllabusGenerationJob.updateMany(
    { courseId: course._id, status: { $in: ['generating', 'pending'] } },
    { $set: { status: 'cancelled', error: 'Superceded by newer syllabus upload.' } }
  ).catch(() => {});

  const currentVersion = course.syllabusVersion || course.syllabusPdfVersion || 1;

  // Use provided freshly-created Module documents or find active non-archived ones
  const moduleProgressItems = [];
  const parsedModuleBlueprints = [];

  const existingMods = await Module.find({
    courseId: course._id,
    isArchived: { $ne: true }
  }).lean();
  const existingByOrder = new Map(existingMods.map(m => [Number(m.order), m]));

  const missingModulePayloads = [];
  const resolvedModsByIndex = new Array(parsedModules.length);

  for (let i = 0; i < parsedModules.length; i++) {
    const pMod = parsedModules[i];
    const modOrder = i + 1;
    let modDoc = (Array.isArray(createdModules) && createdModules[i]) ? createdModules[i] : existingByOrder.get(modOrder);
    if (modDoc) {
      resolvedModsByIndex[i] = modDoc;
    } else {
      missingModulePayloads.push({
        idx: i,
        doc: {
          courseId: course._id,
          domain: domainKey,
          title: pMod.title,
          description: pMod.description || `Syllabus module covering ${pMod.title}.`,
          topics: (Array.isArray(pMod.topics) && pMod.topics.length > 0) ? pMod.topics : [pMod.title],
          order: modOrder,
          syllabusVersion: currentVersion,
          isPublished: true,
          isArchived: false
        }
      });
    }
  }

  if (missingModulePayloads.length > 0) {
    const insertedMods = await Module.insertMany(missingModulePayloads.map(m => m.doc), { ordered: true });
    for (let k = 0; k < missingModulePayloads.length; k++) {
      resolvedModsByIndex[missingModulePayloads[k].idx] = insertedMods[k];
    }
  }

  for (let i = 0; i < parsedModules.length; i++) {
    const pMod = parsedModules[i];
    const modOrder = i + 1;
    const modDoc = resolvedModsByIndex[i];

    moduleProgressItems.push({
      moduleId: modDoc._id,
      title: modDoc.title,
      order: modDoc.order,
      status: 'pending',
      progress: 0,
      questionsCount: 0,
      testedCount: 0,
      error: null
    });

    parsedModuleBlueprints.push({
      order: modOrder,
      title: pMod.title,
      description: pMod.description || '',
      topics: pMod.topics || []
    });
  }

  // Create SyllabusGenerationJob document
  const job = await SyllabusGenerationJob.create({
    courseId: course._id,
    domain: domainKey,
    courseTitle: courseTitle || course.title,
    jobType: 'combined',
    syllabusText: rawText,
    syllabusVersion: currentVersion,
    tasksPerModule,
    parsedModules: parsedModuleBlueprints,
    status: 'generating',
    progress: 5,
    currentStep: `Syllabus parsed into ${parsedModules.length} modules. Task generation running...`,
    stats: {
      totalModules: parsedModules.length,
      completedModules: 0,
      failedModules: 0,
      totalQuestions: 0,
      verifiedCount: 0,
      testedCount: 0,
      flaggedCount: 0
    },
    moduleProgress: moduleProgressItems,
    startedAt: new Date()
  });

  if (process.env.VERCEL) {
    await runSyllabusJob(job._id);
    const updatedJob = await SyllabusGenerationJob.findById(job._id).lean();
    return updatedJob || job;
  }

  setImmediate(() => {
    runSyllabusJob(job._id).catch(err => {
      systemLogger.error(`[CreateAndStartSyllabusJob Error]: ${err.message}`, { stack: err.stack, jobId: job._id });
    });
  });

  return job;
}

/**
 * Core Background Execution Engine with atomic locking, per-module persistence, and fault isolation.
 */
async function runSyllabusJob(jobId) {
  const jobIdStr = String(jobId);
  if (activeRunningJobIds.has(jobIdStr)) {
    systemLogger.info(`[SyllabusJob] Job ${jobIdStr} is already actively running in this process. Skipping duplicate concurrent trigger.`);
    return;
  }

  // Atomic database-level lock to guarantee one worker runs this job ID at a time across any cluster/restart
  const job = await SyllabusGenerationJob.findOneAndUpdate(
    {
      _id: jobId,
      status: { $in: ['pending', 'generating', 'partial'] },
      $or: [
        { isLocked: { $ne: true } },
        { lockedAt: { $lt: new Date(Date.now() - 180000) } } // Auto-expire dead locks older than 3 mins
      ]
    },
    {
      $set: {
        status: 'generating',
        isLocked: true,
        lockedAt: new Date(),
        workerId: `${process.pid}-${Date.now()}`
      }
    },
    { new: true }
  );

  if (!job) {
    systemLogger.info(`[SyllabusJob] Job ${jobIdStr} is already locked, completed, or cancelled. Skipping duplicate trigger.`);
    return;
  }

  activeRunningJobIds.add(jobIdStr);

  try {
    if (job.status === 'cancelled' || job.status === 'completed') {
      systemLogger.info(`[SyllabusJob] Job ${jobIdStr} is ${job.status}. Skipping.`);
      return;
    }

    const course = await Course.findById(job.courseId);
    if (!course) {
      job.status = 'failed';
      job.error = 'Associated course not found in database.';
      job.completedAt = new Date();
      await job.save();
      return;
    }

    // Version Check: ensure an older interrupted job cannot overwrite a newer syllabus
    const freshCourseCheck = await Course.findById(job.courseId).select('syllabusVersion');
    if (freshCourseCheck && job.syllabusVersion && freshCourseCheck.syllabusVersion > job.syllabusVersion) {
      systemLogger.info(`[SyllabusJob] Job ${jobIdStr} (v${job.syllabusVersion}) aborted: course is now on v${freshCourseCheck.syllabusVersion}.`);
      job.status = 'cancelled';
      job.error = 'Superceded by newer syllabus upload.';
      await job.save().catch(() => {});
      return;
    }

    const domainKey = job.domain;
    const tasksPerModule = job.tasksPerModule || 12;
    const allParsedModules = job.parsedModules || [];
    const totalModules = allParsedModules.length;

    // Identify & classify course dynamically before generating questions
    await identifyAndPersistCourse(course._id).catch(() => {});

    let completedModules = job.stats?.completedModules || 0;
    let failedModules = job.stats?.failedModules || 0;
    let totalDuplicateRejected = 0;

    // 1. Process modules sequentially with atomic progress updates
    for (let i = 0; i < allParsedModules.length; i++) {
      // Check if job was cancelled by admin
      const checkJob = await SyllabusGenerationJob.findById(jobId).select('status');
      if (checkJob && (checkJob.status === 'cancelled' || checkJob.status === 'stopped')) {
        systemLogger.info(`[SyllabusJob] Job ${jobId} was cancelled by administrator. Halting module processing safely.`);
        return;
      }

      const pMod = allParsedModules[i];
      const modOrder = pMod.order || (i + 1);

      // Check module progress entry in job
      const mProg = job.moduleProgress.find(m => m.order === modOrder);
      if (mProg && mProg.status === 'completed') {
        // Skip already successfully completed module (Protected existing data)
        continue;
      }

      // Update job telemetry: starting this module
      job.currentModule = pMod.title;
      job.currentStep = `Generating tasks for Module ${modOrder}/${totalModules}: ${pMod.title}`;
      if (mProg) {
        mProg.status = 'generating';
        mProg.progress = 25;
      }
      await job.save().catch(() => {});

      try {
        // Find or ensure Module in database with duration and clean topics
        let mod = mProg?.moduleId ? await Module.findById(mProg.moduleId) : null;
        if (!mod) {
          mod = await Module.findOne({ courseId: course._id, order: modOrder, isArchived: { $ne: true } });
        }
        if (!mod) {
          mod = await Module.create({
            courseId: course._id,
            domain: domainKey,
            title: pMod.title,
            description: pMod.description || '',
            topics: pMod.topics || [pMod.title],
            duration: pMod.duration || '1 hr',
            order: modOrder,
            syllabusVersion: job.syllabusVersion || course.syllabusVersion || 1,
            isPublished: true,
            isArchived: false
          });
        } else {
          mod.title = pMod.title;
          if (pMod.duration) mod.duration = pMod.duration;
          if (pMod.description) mod.description = pMod.description;
          if (pMod.topics && pMod.topics.length > 0) mod.topics = pMod.topics;
          mod.isPublished = true;
          mod.isArchived = false;
          await mod.save().catch(() => {});
        }

        // Preserve tasks with existing student progress OR approved/published status
        const existingTasks = await DomainTask.find({ moduleId: mod._id });
        const tasksWithProgress = await StudentDomainProgress.distinct('domainTaskId', {
          moduleId: mod._id,
          status: { $in: ['in_progress', 'completed'] }
        });
        const preserveTaskIds = new Set(tasksWithProgress.map(id => id.toString()));
        const approvedOrPublishedIds = new Set(
          existingTasks
            .filter(t => t.isApproved === true || t.isPublished === true)
            .map(t => t._id.toString())
        );

        // Mark tasks with student progress as inactive & archived so they don't pollute active syllabus
        const archiveIds = Array.from(preserveTaskIds).filter(id => !approvedOrPublishedIds.has(id));
        if (archiveIds.length > 0) {
          await DomainTask.updateMany(
            { _id: { $in: archiveIds } },
            { $set: { isActive: false, isArchived: true } }
          );
        }

        // Delete only uncompleted, unapproved, non-progress tasks to prevent stale duplicates
        const deletableTaskIds = existingTasks
          .filter(t => !preserveTaskIds.has(t._id.toString()) && !approvedOrPublishedIds.has(t._id.toString()))
          .map(t => t._id);

        if (deletableTaskIds.length > 0) {
          await DomainTask.deleteMany({ _id: { $in: deletableTaskIds } });
        }

        // Gather all active questions in this course for cross-module & regeneration semantic deduplication
        const existingCourseQuestions = await DomainTask.find({
          courseId: course._id,
          isActive: true,
          isDeleted: { $ne: true },
          isArchived: { $ne: true }
        }).select('title problemStatement topic questionFormat questionCategory semanticFingerprint examples testCases questionNumber').lean();

        // Generate curriculum-aligned unique tasks for this module
        const taskBlueprints = generateTasksForModule(
          mod,
          domainKey,
          tasksPerModule,
          allParsedModules,
          course,
          existingCourseQuestions
        );

        const tasksToInsert = taskBlueprints.map((tb, j) => ({
          moduleId: mod._id,
          courseId: course._id,
          domain: domainKey,
          topic: tb.topic || '',
          topicId: tb.topicId || '',
          questionFormat: tb.questionFormat || 'PRACTICAL',
          learningObjective: tb.learningObjective || '',
          title: tb.title,
          description: tb.description,
          instructions: tb.instructions,
          problemStatement: tb.problemStatement || '',
          inputFormat: tb.inputFormat || '',
          outputFormat: tb.outputFormat || '',
          sampleInput: tb.sampleInput || '',
          sampleOutput: tb.sampleOutput || '',
          expectedOutput: tb.expectedOutput || '',
          constraints: tb.constraints || '',
          starterCode: tb.starterCode || '',
          referenceSolution: tb.referenceSolution || '',
          testingSolution: tb.testingSolution || tb.referenceSolution || '',
          explanation: tb.explanation || '',
          testCases: tb.testCases || [],
          technology: tb.technology || '',
          compiler: tb.compiler || '',
          executionType: tb.executionType || 'COMPILER',
          workspaceType: tb.workspaceType || 'CODE_COMPILER',
          verificationMethod: tb.verificationMethod || 'automated_compiler',
          evaluationCriteria: tb.evaluationCriteria || [],
          maxMarks: tb.maxMarks || 100,
          semanticFingerprint: tb.semanticFingerprint || '',
          designRequirements: tb.designRequirements || [],
          expectedDeliverables: tb.expectedDeliverables || [],
          requiredFigmaFeatures: tb.requiredFigmaFeatures || [],
          designRubric: tb.designRubric || [],
          subtitle: tb.subtitle || '',
          questionCategory: tb.questionCategory || 'CODING',
          evaluationMethod: tb.evaluationMethod || 'coding',
          evaluationRubric: tb.evaluationRubric || null,
          practiceDatabase: tb.practiceDatabase || null,
          taskType: tb.taskType,
          difficulty: tb.difficulty,
          points: tb.points,
          estimatedTime: tb.estimatedTime,
          order: j + 1,
          verificationStatus: tb.verificationStatus || 'pending',
          flagReason: tb.flagReason || '',
          status: 'Ready',
          isTested: Boolean(tb.isTested),
          flagged: Boolean(tb.flagged),
          isActive: true,
          isEnabled: true
        }));

        if (tasksToInsert.length > 0) {
          await DomainTask.insertMany(tasksToInsert);
        }
        totalDuplicateRejected += Number(taskBlueprints.duplicateRejectedCount || 0);
        if (totalDuplicateRejected > 0) {
          await Course.findByIdAndUpdate(course._id, {
            $set: { 'syllabusQuestionStats.duplicateRejected': totalDuplicateRejected }
          }).catch(() => {});
        }

        if (mProg) {
          mProg.moduleId = mod._id;
          mProg.status = 'completed';
          mProg.progress = 100;
          mProg.questionsCount = tasksToInsert.length;
          mProg.completedAt = new Date();
          mProg.error = null;
        }

        completedModules++;
        job.stats.completedModules = completedModules;
        job.progress = Math.min(85, Math.round((completedModules / totalModules) * 85));
        if (completedModules === totalModules || completedModules % 5 === 0) {
          await job.save();
        }

      } catch (modErr) {
        systemLogger.error(`[SyllabusJob] Module ${modOrder} generation failure: ${modErr.message}`, {
          jobId: job._id,
          courseId: course._id,
          moduleOrder: modOrder,
          stack: modErr.stack
        });

        failedModules++;
        job.stats.failedModules = failedModules;

        if (mProg) {
          mProg.status = 'failed';
          mProg.error = modErr.message;
        }

        job.lastErrorDetails = {
          timestamp: new Date(),
          endpoint: '/admin/syllabus/upload-pdf',
          failedModuleId: String(mProg?.moduleId || ''),
          moduleOrder: modOrder,
          statusCode: 500,
          backendException: modErr.message,
          aiProviderError: modErr.code || '',
          stack: modErr.stack || ''
        };

        // Report to system error monitoring
        captureError(modErr, {
          service: 'Syllabus Task Generator',
          severity: 'HIGH',
          endpoint: '/admin/syllabus/upload-pdf',
          impact: `Module ${modOrder} failed to generate tasks. Remaining modules will proceed.`,
          diagnosticDetails: {
            jobId: job._id,
            courseId: course._id,
            moduleOrder: modOrder,
            retryCount: job.retryCount,
            recoveryStatus: job.recoveryStatus
          }
        }).catch(() => {});

        // Save failure for this module and continue independently to next modules
        await job.save().catch(() => {});
      }
    }

    // 2. Archive obsolete modules that are not part of new syllabus
    const activeOrders = new Set(allParsedModules.map(m => m.order));
    const oldModules = await Module.find({ courseId: course._id, order: { $nin: Array.from(activeOrders) } });
    for (const oldMod of oldModules) {
      const hasProgress = await StudentDomainProgress.countDocuments({
        moduleId: oldMod._id,
        status: { $in: ['in_progress', 'completed'] }
      });
      if (hasProgress > 0) {
        oldMod.isPublished = false;
        await oldMod.save().catch(() => {});
      } else {
        await DomainTask.deleteMany({ moduleId: oldMod._id });
        await Module.findByIdAndDelete(oldMod._id);
      }
    }

    // 3. Extract topics and seed question banks (Interview Arena, Mock Interview, Testing Practice)
    job.currentStep = 'Syncing curriculum topics and generating question banks...';
    job.progress = 50;
    await job.save().catch(() => {});

    await extractCourseSyllabusTopics(course._id).catch(e => {
      systemLogger.warn(`[SyllabusJob] extractCourseSyllabusTopics warning: ${e.message}`);
    });

    const previouslyCompletedModIds = new Set(
      (job.moduleProgress || [])
        .filter((mp) => mp.status === 'completed' && (mp.questionsSaved > 0 || mp.questionsCount > 0) && !mp.failedQuestionCount)
        .map((mp) => String(mp.moduleId))
    );

    let bankResult = null;
    let bankSeedingFailed = false;
    try {
      bankResult = await generateAllSyllabusQuestionBanks(course._id, {
        resumeOnlyIncomplete: Boolean(job.retryCount > 0),
        completedModuleIds: previouslyCompletedModIds,
        onProgress: async (p) => {
          const mpItem = (job.moduleProgress || []).find(
            (m) => String(m.moduleId) === String(p.moduleId) || m.order === p.moduleOrder
          );
          if (mpItem) {
            mpItem.status = p.status || 'completed';
            mpItem.progress = p.status === 'completed' ? 100 : (p.questionsRequired > 0 ? Math.round((p.questionsSaved / p.questionsRequired) * 100) : 50);
            mpItem.questionsRequired = p.questionsRequired || 0;
            mpItem.questionsGenerated = p.questionsGenerated || 0;
            mpItem.questionsValidated = p.questionsValidated || 0;
            mpItem.questionsSaved = p.questionsSaved || 0;
            mpItem.questionsCount = (mpItem.questionsCount || 0) + (p.questionsSaved || 0);
            mpItem.testedCount = p.questionsValidated || 0;
            mpItem.failedQuestionCount = p.failedQuestionCount || 0;
            mpItem.retryCount = p.retryCount || 0;
            mpItem.lastSuccessAt = p.lastSuccessAt || mpItem.lastSuccessAt;
            mpItem.error = p.error || null;
            if (p.status === 'completed') mpItem.completedAt = new Date();
          }

          const doneMods = (job.moduleProgress || []).filter((m) => m.status === 'completed').length;
          const errMods = (job.moduleProgress || []).filter((m) => m.status === 'failed' || m.status === 'partially_completed').length;
          job.stats.completedModules = doneMods;
          job.stats.failedModules = errMods;
          job.currentModule = p.moduleTitle || job.currentModule;
          job.progress = Math.min(98, 50 + Math.round((p.percent || 0) * 0.48));
          job.currentStep = `Seeding Question Banks: Module ${p.moduleOrder} (${p.percent || 0}%)`;
          await job.save().catch(() => {});
        }
      });
      if (bankResult && bankResult.success === false) {
        bankSeedingFailed = true;
      }
    } catch (bankErr) {
      bankSeedingFailed = true;
      systemLogger.error(`[SyllabusJob] Question bank seeding failed for course ${course._id}: ${bankErr.message}`);
      job.error = `Question bank seeding error: ${bankErr.message}`;
    }

    // Final live counts from database
    const [finalArena, finalMock, finalModuleQ, finalDaily, finalTasks, finalTested, flaggedQuestions, flaggedTask] = await Promise.all([
      InterviewQuestion.countDocuments({ courseId: course._id, targetFeature: 'INTERVIEW_ARENA' }),
      InterviewQuestion.countDocuments({ courseId: course._id, targetFeature: 'MOCK_INTERVIEW' }),
      InterviewQuestion.countDocuments({ courseId: course._id, targetFeature: 'MODULE_QUESTIONS' }),
      InterviewQuestion.countDocuments({ courseId: course._id, targetFeature: 'DAILY_CHALLENGE' }),
      DomainTask.countDocuments({ courseId: course._id }),
      InterviewQuestion.countDocuments({ courseId: course._id, isTested: true }),
      InterviewQuestion.countDocuments({ courseId: course._id, flagged: true }),
      DomainTask.countDocuments({ courseId: course._id, flagged: true })
    ]);

    const totalBankQuestions = finalArena + finalMock + finalModuleQ + finalDaily;
    const totalQuestions = totalBankQuestions + finalTasks;

    job.stats.totalQuestions = totalQuestions;
    job.stats.testedCount = finalTested;
    job.stats.flaggedCount = flaggedQuestions + flaggedTask;

    const finalCompletedMods = (job.moduleProgress || []).filter((m) => m.status === 'completed').length;
    const finalIncompleteMods = (job.moduleProgress || []).filter((m) => m.status !== 'completed').length;
    job.stats.completedModules = finalCompletedMods;
    job.stats.failedModules = finalIncompleteMods;

    if ((failedModules > 0 || finalIncompleteMods > 0 || bankSeedingFailed) && finalCompletedMods > 0) {
      job.status = 'partial';
      job.progress = Math.min(99, Math.round((finalCompletedMods / Math.max(1, totalModules)) * 100));
      job.error = job.error || `Partial Completion: ${finalCompletedMods} of ${totalModules} module(s) completed successfully. ${finalIncompleteMods} module(s) remain incomplete. Click Resume Incomplete Modules to continue.`;
      job.completedAt = new Date();
    } else if (failedModules > 0 || bankSeedingFailed || (totalModules > 0 && finalCompletedMods === 0)) {
      job.status = 'failed';
      job.progress = Math.min(95, job.progress || 0);
      job.error = job.error || `Generation encountered issues across modules. Click Resume to retry.`;
      job.completedAt = new Date();
    } else {
      job.status = 'completed';
      job.progress = 100;
      job.currentStep = `All ${totalModules} syllabus modules, tasks, and question banks successfully generated and verified.`;
      job.completedAt = new Date();
      job.error = null;
    }

    await job.save();

    // Synchronize Course question stats and invalidate counts cache
    try {
      course.syllabusQuestionStats = {
        total: totalQuestions,
        easy: Math.round(totalQuestions * 0.4),
        medium: Math.round(totalQuestions * 0.4),
        hard: totalQuestions - Math.round(totalQuestions * 0.8),
        arena: finalArena,
        mock: finalMock,
        module: finalTasks,
        published: totalQuestions,
        pendingReview: 0
      };
      await course.save().catch(() => {});
      invalidateCourseCountsCache(course._id);
    } catch (cacheErr) {
      systemLogger.warn(`[SyllabusJob] Cache invalidation note: ${cacheErr.message}`);
    }

    systemLogger.info(`[SyllabusJob Completed] Course: ${course.title}, Status: ${job.status}, Completed: ${completedModules}/${totalModules}`);

  } catch (fatalErr) {
    systemLogger.fatal(`[SyllabusJob Fatal]: ${fatalErr.message}`, { stack: fatalErr.stack });
    job.status = 'failed';
    job.error = `Generation halted unexpectedly: ${fatalErr.message}. You can click Resume to continue from the last saved module.`;
    job.completedAt = new Date();
    await job.save().catch(() => {});

    captureError(fatalErr, {
      service: 'Syllabus Background Job Worker',
      severity: 'CRITICAL',
      endpoint: '/admin/syllabus/upload-pdf',
      impact: 'Entire syllabus generation process interrupted',
      diagnosticDetails: { jobId: job._id, courseId: course._id }
    }).catch(() => {});
  } finally {
    activeRunningJobIds.delete(jobIdStr);
    await SyllabusGenerationJob.updateOne(
      { _id: jobId },
      { $set: { isLocked: false, lockedAt: null } }
    ).catch(() => {});
  }
}

/**
 * Resume an interrupted or failed generation job from the exact point of interruption.
 * Skips already-completed modules and guarantees zero task duplication.
 */
async function resumeSyllabusJob(jobId) {
  const job = await SyllabusGenerationJob.findById(jobId);
  if (!job) {
    throw new Error(`Generation job not found for ID: ${jobId}`);
  }

  // Prevent duplicate concurrent jobs for the same course
  if (activeRunningJobIds.has(String(job._id))) {
    return job;
  }
  const activeSibling = await SyllabusGenerationJob.findOne({
    courseId: job.courseId,
    status: 'generating',
    updatedAt: { $gt: new Date(Date.now() - 90 * 1000) },
    _id: { $ne: job._id }
  }).lean();
  if (activeSibling) {
    return activeSibling;
  }

  job.status = 'generating';
  job.recoveryStatus = 'resumed';
  job.retryCount = (job.retryCount || 0) + 1;
  job.currentStep = `Resuming generation (Attempt #${job.retryCount}). Checking completed modules...`;
  await job.save();

  if (process.env.VERCEL) {
    await runSyllabusJob(job._id);
    const updatedJob = await SyllabusGenerationJob.findById(job._id).lean();
    return updatedJob || job;
  }

  setImmediate(() => {
    runSyllabusJob(job._id).catch(err => {
      systemLogger.error(`[ResumeSyllabusJob Error]: ${err.message}`, { stack: err.stack, jobId: job._id });
    });
  });

  return job;
}

let isRecovering = false;

/**
 * Startup Watchdog Recovery: Detects any orphaned jobs that were left in 'generating'
 * state due to a server restart or crash, and marks them recoverable.
 */
async function autoRecoverStalledJobs() {
  if (mongoose.connection.readyState !== 1) {
    return;
  }
  if (isRecovering) return;
  isRecovering = true;

  try {
    const STALL_THRESHOLD_MS = 3 * 60 * 1000; // 3 minutes
    const staleTime = new Date(Date.now() - STALL_THRESHOLD_MS);

    const stalledJobs = await SyllabusGenerationJob.find({
      status: 'generating',
      updatedAt: { $lt: staleTime }
    });

    for (const sj of stalledJobs) {
      if (mongoose.connection.readyState !== 1) break;
      sj.status = 'failed';
      sj.error = 'Server restarted or connection reset while generation was in progress. Click Resume to continue from the last saved module without losing progress.';
      sj.recoveryStatus = 'recovering';
      await sj.save();
      systemLogger.warn(`[Watchdog Auto-Recovery] Marked stalled generation job ${sj._id} for course "${sj.courseTitle}" as resumable.`);
    }
  } catch (err) {
    if (mongoose.connection.readyState === 1) {
      systemLogger.error(`[AutoRecoverStalledJobs Error]: ${err.message}`);
    }
  } finally {
    isRecovering = false;
  }
}

module.exports = {
  createAndStartSyllabusJob,
  runSyllabusJob,
  resumeSyllabusJob,
  autoRecoverStalledJobs
};

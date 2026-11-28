/**
 * Central Background Scheduler Manager
 * 
 * Manages the complete lifecycle of all database-dependent background schedulers:
 * - Batch Report Scheduler
 * - Live Class Session Reminder Scheduler
 * - Monthly Fee Reminder Scheduler
 * - College Training Report Scheduler
 * - Syllabus Generation Job Auto-Recovery
 * 
 * Guarantees that:
 * 1. Schedulers start ONLY after successful MongoDB connection (readyState === 1).
 * 2. Schedulers are initialized exactly once (no duplicate timers).
 * 3. Schedulers can be cleanly stopped during shutdown or tests.
 * 4. Automatic resumption occurs on MongoDB reconnection.
 */

const mongoose = require('mongoose');
const systemLogger = require('./systemLogger');
const { initBatchScheduler, stopBatchScheduler } = require('./batchReportScheduler');
const { initLiveClassReminderScheduler, stopLiveClassReminderScheduler } = require('./sessionReminderScheduler');
const { initFeeReminderScheduler, stopFeeReminderScheduler } = require('./feeReminderScheduler');
const { initTrainingReportScheduler, stopTrainingReportScheduler } = require('./trainingReportScheduler');
const { autoRecoverStalledJobs } = require('./syllabusBackgroundJobService');

let schedulersStarted = false;

/**
 * Start all database-dependent background schedulers.
 * Must only be called when mongoose.connection.readyState === 1.
 */
function startAllSchedulers() {
  if (process.env.VERCEL) {
    return; // Schedulers should never run inside serverless function environments
  }

  if (mongoose.connection.readyState !== 1) {
    systemLogger.warn('[SchedulerManager] Skipped starting schedulers: MongoDB readyState is not connected (readyState: ' + mongoose.connection.readyState + ').');
    return false;
  }

  if (schedulersStarted) {
    systemLogger.info('[SchedulerManager] Schedulers are already active. Skipping duplicate initialization.');
    return true;
  }

  try {
    systemLogger.info('[SchedulerManager] Initializing all background schedulers...');

    initBatchScheduler();
    initLiveClassReminderScheduler();
    initFeeReminderScheduler();
    initTrainingReportScheduler();

    // Auto-recover any orphaned or stalled generation jobs from previous server restarts
    autoRecoverStalledJobs().catch(err => {
      systemLogger.warn(`[SchedulerManager] Stalled job auto-recovery error: ${err.message}`);
    });

    schedulersStarted = true;
    systemLogger.info('[SchedulerManager] All background schedulers successfully started and active.');
    return true;
  } catch (err) {
    systemLogger.error(`[SchedulerManager] Failed to start schedulers: ${err.message}`, { stack: err.stack });
    return false;
  }
}

/**
 * Stop all active background schedulers cleanly.
 */
function stopAllSchedulers() {
  if (!schedulersStarted) return;

  try {
    stopBatchScheduler();
    stopLiveClassReminderScheduler();
    stopFeeReminderScheduler();
    stopTrainingReportScheduler();

    schedulersStarted = false;
    systemLogger.info('[SchedulerManager] All background schedulers have been stopped.');
  } catch (err) {
    systemLogger.error(`[SchedulerManager] Error stopping schedulers: ${err.message}`);
  }
}

/**
 * Return current scheduler telemetry status.
 */
function getSchedulerStatus() {
  const isDbReady = mongoose.connection.readyState === 1;
  return {
    schedulersStarted,
    databaseReady: isDbReady,
    status: schedulersStarted && isDbReady ? 'operational' : (isDbReady ? 'idle' : 'paused_waiting_db'),
    batchScheduler: schedulersStarted && isDbReady ? 'active' : 'paused',
    liveClassReminderScheduler: schedulersStarted && isDbReady ? 'active' : 'paused',
    feeReminderScheduler: schedulersStarted && isDbReady ? 'active' : 'paused',
    trainingReportScheduler: schedulersStarted && isDbReady ? 'active' : 'paused'
  };
}

// Automatically resume schedulers if MongoDB reconnects and schedulers were not running
mongoose.connection.on('connected', () => {
  if (!process.env.VERCEL && !schedulersStarted) {
    systemLogger.info('[SchedulerManager] MongoDB connection established. Starting background schedulers...');
    startAllSchedulers();
  }
});

mongoose.connection.on('disconnected', () => {
  if (schedulersStarted) {
    systemLogger.warn('[SchedulerManager] MongoDB disconnected. Schedulers will safely skip job iterations until reconnected.');
  }
});

module.exports = {
  startAllSchedulers,
  stopAllSchedulers,
  getSchedulerStatus,
  isSchedulersActive: () => schedulersStarted
};

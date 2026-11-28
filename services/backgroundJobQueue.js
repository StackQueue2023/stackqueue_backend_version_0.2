/**
 * Enterprise Asynchronous Background Job Queue
 * Offloads heavy CPU/IO operations (AI generation, PDF extraction/reports, bulk emails, analytics)
 * with bounded concurrency, exponential backoff retries, status tracking, and Alert Hub reporting
 * only on unrecoverable final failure.
 */
const crypto = require('crypto');
const systemLogger = require('./systemLogger');
const { captureError } = require('./errorAlertService');

const MAX_CONCURRENCY = parseInt(process.env.BG_JOB_CONCURRENCY, 10) || 4;
const MAX_JOB_HISTORY = 500;

const queue = [];
const jobRegistry = new Map();
let activeCount = 0;

function trimHistory() {
  if (jobRegistry.size <= MAX_JOB_HISTORY) return;
  for (const [id, job] of jobRegistry.entries()) {
    if (job.status === 'completed' || job.status === 'failed') {
      jobRegistry.delete(id);
      if (jobRegistry.size <= MAX_JOB_HISTORY) break;
    }
  }
}

async function processNext() {
  if (activeCount >= MAX_CONCURRENCY || queue.length === 0) return;

  const item = queue.shift();
  if (!item) return;

  activeCount++;
  const job = jobRegistry.get(item.id);
  job.status = 'running';
  job.startedAt = new Date().toISOString();
  job.attempts++;

  try {
    const result = await item.handler();
    job.status = 'completed';
    job.completedAt = new Date().toISOString();
    job.resultSummary = typeof result === 'object' && result !== null ? { ok: true } : result;
  } catch (err) {
    job.lastError = err.message;
    if (job.attempts < job.maxRetries) {
      const backoffMs = Math.min(1000 * Math.pow(2, job.attempts), 15000);
      job.status = 'retrying';
      systemLogger.warn(`[BackgroundQueue] Job ${job.id} (${job.type}) failed attempt ${job.attempts}/${job.maxRetries}; retrying in ${backoffMs}ms: ${err.message}`);
      setTimeout(() => {
        queue.push(item);
        processNext();
      }, backoffMs).unref();
    } else {
      job.status = 'failed';
      job.completedAt = new Date().toISOString();
      systemLogger.error(`[BackgroundQueue] Job ${job.id} (${job.type}) permanently failed after ${job.attempts} attempts: ${err.message}`);
      captureError(err, {
        service: `BackgroundJobQueue (${job.type})`,
        severity: 'HIGH',
        impact: `Background job ${job.id} failed after ${job.attempts} retries.`,
        diagnosticDetails: { jobId: job.id, type: job.type, attempts: job.attempts }
      }).catch(() => {});
    }
  } finally {
    activeCount--;
    trimHistory();
    setImmediate(processNext);
  }
}

function enqueueJob(type, handler, options = {}) {
  const id = `JOB-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const maxRetries = options.maxRetries || 3;
  const record = {
    id,
    type,
    status: 'pending',
    attempts: 0,
    maxRetries,
    createdAt: new Date().toISOString(),
    startedAt: null,
    completedAt: null,
    lastError: null
  };
  jobRegistry.set(id, record);
  queue.push({ id, type, handler });
  setImmediate(processNext);
  return id;
}

function getJobStatus(jobId) {
  return jobRegistry.get(jobId) || null;
}

function getQueueStats() {
  return {
    activeCount,
    queuedCount: queue.length,
    maxConcurrency: MAX_CONCURRENCY,
    trackedJobs: jobRegistry.size
  };
}

module.exports = {
  enqueueJob,
  getJobStatus,
  getQueueStats
};

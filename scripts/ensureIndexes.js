/**
 * Enterprise MongoDB Index Synchronization Utility
 * Ensures high-frequency query indexes exist across all hot collections
 * without blocking request threads at runtime (autoIndex remains false in prod).
 */
const mongoose = require('mongoose');
const systemLogger = require('../services/systemLogger');

const HOT_INDEX_DEFINITIONS = [
  { model: 'User', indexes: [{ key: { email: 1 } }, { key: { username: 1 } }, { key: { role: 1, isActive: 1 } }] },
  { model: 'StudentProfile', indexes: [{ key: { userId: 1 } }, { key: { studentId: 1 } }, { key: { enrolledCourseId: 1, domain: 1 } }] },
  { model: 'DomainTask', indexes: [{ key: { courseId: 1, moduleId: 1, order: 1 } }, { key: { courseId: 1, isActive: 1 } }] },
  { model: 'InterviewQuestion', indexes: [{ key: { targetFeature: 1, isActive: 1, domain: 1 } }, { key: { courseId: 1, isActive: 1, targetFeature: 1 } }, { key: { isActive: 1, difficulty: 1 } }] },
  { model: 'InterviewSubmission', indexes: [{ key: { studentId: 1, status: 1, questionId: 1 } }, { key: { studentId: 1, createdAt: -1 } }] },
  { model: 'DailyChallenge', indexes: [{ key: { date: 1 } }] },
  { model: 'TrainerFeedback', indexes: [{ key: { studentId: 1, createdAt: -1 } }] },
  { model: 'XPTransaction', indexes: [{ key: { studentId: 1, createdAt: -1 } }] },
  { model: 'Notification', indexes: [{ key: { userId: 1, isRead: 1, createdAt: -1 } }] },
  { model: 'ErrorLog', indexes: [{ key: { fingerprint: 1, createdAt: -1 } }, { key: { status: 1, severity: 1, createdAt: -1 } }] },
  { model: 'WorkspaceState', indexes: [{ key: { userId: 1, courseId: 1, questionId: 1 } }, { key: { updatedAt: -1 } }] }
];

async function ensureCriticalIndexes() {
  if (mongoose.connection.readyState !== 1) return { skipped: true };
  let created = 0;
  let errors = 0;

  for (const def of HOT_INDEX_DEFINITIONS) {
    try {
      const Model = mongoose.models[def.model] || require(`../models/${def.model}`);
      if (!Model || !Model.collection) continue;
      for (const idx of def.indexes) {
        try {
          await Model.collection.createIndex(idx.key, { background: true });
          created++;
        } catch (idxErr) {
          // Ignore equivalent index already exists with different name/options
          if (idxErr.code !== 85 && idxErr.code !== 86) {
            errors++;
            systemLogger.warn(`[IndexSync] ${def.model} index warning: ${idxErr.message}`);
          }
        }
      }
    } catch (err) {
      errors++;
      systemLogger.warn(`[IndexSync] Model ${def.model} load warning: ${err.message}`);
    }
  }

  systemLogger.info(`[IndexSync] Verified ${created} critical MongoDB indexes (${errors} warnings).`);
  return { created, errors };
}

if (require.main === module) {
  const path = require('path');
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const { connectWithRetry } = require('../config/db');
  connectWithRetry(5, 2000)
    .then(() => ensureCriticalIndexes())
    .then((res) => {
      console.log('Index sync complete:', res);
      process.exit(0);
    })
    .catch((err) => {
      console.error('Index sync failed:', err);
      process.exit(1);
    });
}

module.exports = { ensureCriticalIndexes };

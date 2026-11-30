const mongoose = require('mongoose');
const InterviewQuestion = require('../models/InterviewQuestion');

const counterSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    seq: { type: Number, default: 1000 }
  },
  { collection: 'counters', versionKey: false }
);

const Counter = mongoose.models.Counter || mongoose.model('Counter', counterSchema);

let seededInProcess = false;

async function ensureCounterSeeded() {
  if (seededInProcess) return;
  const existing = await Counter.findById('interview_question_number').lean();
  if (!existing) {
    const highest = await InterviewQuestion.findOne()
      .sort({ questionNumber: -1 })
      .select('questionNumber')
      .lean();
    const base = Math.max(highest?.questionNumber || 1000, 1000);
    await Counter.updateOne(
      { _id: 'interview_question_number' },
      { $setOnInsert: { seq: base } },
      { upsert: true }
    );
  }
  seededInProcess = true;
}

/**
 * Distributed, concurrency-safe questionNumber allocator across serverless instances.
 * Uses atomic MongoDB $inc so 10+ simultaneous admins never collide on questionNumber.
 */
async function allocateQuestionNumbers(count = 1) {
  const safeCount = Math.max(1, Number(count) || 1);
  await ensureCounterSeeded();
  const updated = await Counter.findOneAndUpdate(
    { _id: 'interview_question_number' },
    { $inc: { seq: safeCount } },
    { new: true, upsert: true }
  ).lean();
  return updated.seq - safeCount + 1;
}

module.exports = {
  allocateQuestionNumbers
};

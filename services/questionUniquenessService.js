/**
 * STACK QUEUE — Centralized Question Uniqueness & Semantic Duplicate Detection Service
 * Prevents exact and semantic duplicates across modules, regenerations, and question banks
 * within each course (using courseId isolation).
 */

const crypto = require('crypto');

function normalizeText(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .toLowerCase()
    .replace(/\[#\d+\]/g, ' ')
    .replace(/\b\d+[a-z%]*\b/g, '<num>')
    .replace(/[^\w\s<>]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(str) {
  const norm = normalizeText(str);
  if (!norm) return new Set();
  const stopwords = new Set([
    'the', 'is', 'at', 'which', 'on', 'in', 'a', 'an', 'and', 'or', 'to', 'for', 'of', 'with', 'by',
    'task', 'question', 'write', 'create', 'design', 'build', 'implement', 'using', 'given', 'your',
    'that', 'this', 'from', 'into', 'must', 'should', 'will', 'are', 'be', 'as', 'it', '<num>'
  ]);
  const tokens = norm.split(' ').filter(w => w.length > 2 && !stopwords.has(w));
  return new Set(tokens);
}

function buildBigrams(str) {
  const norm = normalizeText(str).replace(/<num>/g, '').trim();
  const words = norm.split(' ').filter(Boolean);
  const bigrams = new Set();
  for (let i = 0; i < words.length - 1; i++) {
    bigrams.add(`${words[i]} ${words[i + 1]}`);
  }
  return bigrams;
}

function calculateJaccardSimilarity(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let intersectionCount = 0;
  for (const token of setA) {
    if (setB.has(token)) intersectionCount++;
  }
  const unionCount = setA.size + setB.size - intersectionCount;
  return unionCount === 0 ? 0 : intersectionCount / unionCount;
}

/**
 * Generates a deterministic semantic fingerprint for a question based on
 * normalized topic + sorted core intent tokens + task format.
 */
function computeSemanticFingerprint(question = {}) {
  const topicNorm = normalizeText(question.topic || '');
  const titleTokens = Array.from(tokenize(question.title || '')).sort().slice(0, 10);
  const stmtTokens = Array.from(tokenize(question.problemStatement || '')).sort().slice(0, 18);
  const format = String(question.questionFormat || question.questionCategory || '').toLowerCase();
  const diff = String(question.difficulty || '').toLowerCase();
  const signature = `${format}|${diff}|${topicNorm}|${titleTokens.join(',')}|${stmtTokens.join(',')}`;
  return crypto.createHash('sha256').update(signature).digest('hex').slice(0, 32);
}

function isGenericTemplateQuestion(question) {
  if (!question) return false;

  const testCases = question.testCases || [];
  const examples = question.examples || [];

  const genericInputs = new Set(['alpha', 'sample data', 'beta test', 'edge-case-test', '123 test 456']);
  const genericOutputs = new Set(['ALPHA', 'SAMPLE DATA', 'BETA TEST', 'EDGE-CASE-TEST', '123 TEST 456']);

  for (const tc of testCases) {
    const input = (tc.input || '').trim().toLowerCase();
    const expected = (tc.expectedOutput || '').trim();
    if (genericInputs.has(input) && genericOutputs.has(expected)) {
      return true;
    }
  }

  for (const ex of examples) {
    const input = (ex.input || '').trim().toLowerCase();
    const output = (ex.output || '').trim();
    if (genericInputs.has(input) && genericOutputs.has(output)) {
      return true;
    }
  }

  const statement = (question.problemStatement || '').toLowerCase();
  if (statement.includes('in enterprise') && statement.includes('engineering, candidate understanding of') && statement.includes('is critical')) {
    return true;
  }

  return false;
}

/**
 * Validates candidate question against an array of existing questions.
 * Checks:
 * 1. Generic synthetic template prohibition
 * 2. Exact semantic fingerprint match
 * 3. Normalized title match
 * 4. Token Jaccard (> 0.72) OR bigram Jaccard (> 0.65) semantic similarity
 * 5. Identical test IO + moderate similarity (> 0.55)
 */
function validateQuestionUniqueness(candidate, existingList = []) {
  if (!candidate) {
    return { isUnique: false, reason: 'Candidate question is undefined.' };
  }

  if (isGenericTemplateQuestion(candidate)) {
    return {
      isUnique: false,
      reason: 'Rejected: Question matches generic template (alpha -> ALPHA).'
    };
  }

  const candFingerprint = candidate.semanticFingerprint || computeSemanticFingerprint(candidate);
  const candTitleNorm = normalizeText(candidate.title || '');
  const candStatementTokens = tokenize(candidate.problemStatement || '');
  const candBigrams = buildBigrams(candidate.problemStatement || '');
  const candInput = normalizeText(candidate.examples?.[0]?.input || candidate.testCases?.[0]?.input || '');
  const candOutput = normalizeText(candidate.examples?.[0]?.output || candidate.testCases?.[0]?.expectedOutput || '');

  for (const existing of existingList) {
    if (!existing) continue;

    if (candidate._id && existing._id && candidate._id.toString() === existing._id.toString()) {
      continue;
    }

    // 1. Semantic fingerprint match
    const existFingerprint = existing.semanticFingerprint || computeSemanticFingerprint(existing);
    if (candFingerprint && existFingerprint && candFingerprint === existFingerprint) {
      return {
        isUnique: false,
        reason: `Semantic fingerprint duplicate matched with "${existing.title}"`
      };
    }

    // 2. Normalized title comparison
    const existTitleNorm = normalizeText(existing.title || '');
    if (candTitleNorm && existTitleNorm && candTitleNorm === existTitleNorm) {
      return {
        isUnique: false,
        reason: `Duplicate title matched with question #${existing.questionNumber || existing._id}: "${existing.title}"`
      };
    }

    // 3. Semantic token & bigram similarity on problem statement
    const existStatementTokens = tokenize(existing.problemStatement || '');
    const sim = calculateJaccardSimilarity(candStatementTokens, existStatementTokens);
    const existBigrams = buildBigrams(existing.problemStatement || '');
    const bigramSim = calculateJaccardSimilarity(candBigrams, existBigrams);

    const sameFormat = !candidate.questionFormat || !existing.questionFormat ||
      String(candidate.questionFormat).toUpperCase() === String(existing.questionFormat).toUpperCase();
    const sameDifficulty = !candidate.difficulty || !existing.difficulty ||
      String(candidate.difficulty).toLowerCase() === String(existing.difficulty).toLowerCase();

    if (sameFormat && sameDifficulty && (sim > 0.78 || bigramSim > 0.72)) {
      return {
        isUnique: false,
        reason: `High semantic similarity (${Math.round(Math.max(sim, bigramSim) * 100)}%) with question #${existing.questionNumber || existing._id}: "${existing.title}"`
      };
    }

    // 4. Identical problem logic & input/output check (within same format & difficulty)
    const existInput = normalizeText(existing.examples?.[0]?.input || existing.testCases?.[0]?.input || '');
    const existOutput = normalizeText(existing.examples?.[0]?.output || existing.testCases?.[0]?.expectedOutput || '');
    if (sameFormat && sameDifficulty && candInput && existInput && candInput === existInput && candOutput === existOutput && sim > 0.55) {
      return {
        isUnique: false,
        reason: `Duplicate logic and identical test IO matched with question #${existing.questionNumber || existing._id}: "${existing.title}"`
      };
    }
  }

  return { isUnique: true, semanticFingerprint: candFingerprint };
}

module.exports = {
  normalizeText,
  tokenize,
  buildBigrams,
  calculateJaccardSimilarity,
  computeSemanticFingerprint,
  isGenericTemplateQuestion,
  validateQuestionUniqueness
};

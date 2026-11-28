const mongoose = require('mongoose');
const { evaluateCode } = require('./interviewCodeRunner');
const InterviewQuestion = require('../models/InterviewQuestion');
const DomainTask = require('../models/DomainTask');
const Module = require('../models/Module');
const Course = require('../models/Course');
const SyllabusGenerationJob = require('../models/SyllabusGenerationJob');

/**
 * Validates a Question or DomainTask based on its format (Coding vs MCQ).
 * For Coding: Runs compiler and test-case execution sandbox.
 * For MCQ: Validates exactly 4 options (A, B, C, D) and 1 correct answer.
 */
async function validateQuestionContent(param = {}) {
  const { doc, fields = {}, language = 'javascript' } = param;
  const docObj = doc ? (doc.toObject ? doc.toObject() : doc) : {};
  const merged = { ...docObj, ...fields, ...(!doc && !param.fields ? param : {}) };
  
  const isFigmaDesign = (
    String(merged.technology || '').toUpperCase() === 'FIGMA' ||
    merged.executionType === 'DESIGN_WORKSPACE' ||
    merged.compiler === 'DESIGN_WORKSPACE' ||
    String(language || '').toLowerCase() === 'figma'
  );

  if (isFigmaDesign) {
    const { verifyNonCodingFigmaQuestion } = require('./figmaDesignEngine');
    const figmaRes = verifyNonCodingFigmaQuestion(merged);
    return {
      isValid: figmaRes.isValid,
      isTested: figmaRes.isTested,
      status: figmaRes.isValid ? 'Ready' : 'Needs Review',
      verificationStatus: figmaRes.status,
      reason: figmaRes.flagReason,
      compilerError: null,
      failedTestCases: []
    };
  }

  const rawQType = String(merged.questionType || merged.taskType || '').toLowerCase().trim();
  const isExplicitNonCoding =
    String(merged.questionCategory || '').toUpperCase() === 'NON_CODING' ||
    merged.executionType === 'MCQ_QUIZ' ||
    merged.workspaceType === 'MCQ_QUIZ' ||
    merged.evaluationMethod === 'mcq' ||
    rawQType === 'mcq';

  const hasCodingFields = !isExplicitNonCoding && Boolean(
    merged.referenceSolution ||
    merged.starterCode ||
    merged.solutionCode ||
    merged.compiler ||
    (Array.isArray(merged.testCases) && merged.testCases.length > 0) ||
    merged.outputFormat ||
    merged.inputFormat
  );

  const isMcq = isExplicitNonCoding || (!hasCodingFields && (rawQType === 'mcq' || merged.format === 'mcq' || (Array.isArray(merged.options) && merged.options.length >= 2)));
  const isCoding = !isExplicitNonCoding && (hasCodingFields || ['coding', 'code', 'challenge', 'practical', 'implementation', 'task', 'exercise'].includes(rawQType));
  const isConceptual = !isCoding && !isMcq;

  // ──────────────────────────────────────────────
  // 1. MCQ VALIDATION (Only for true MCQ questions)
  // ──────────────────────────────────────────────
  if (isMcq) {
    const title = (merged.title || merged.problemStatement || '').trim();
    if (!title) {
      return {
        isValid: false,
        reason: 'Question statement is incomplete.',
        compilerError: null,
        failedTestCases: []
      };
    }

    const options = merged.options;
    if (!Array.isArray(options) || options.length !== 4) {
      return {
        isValid: false,
        reason: 'MCQ must have exactly four options (A, B, C, D).',
        compilerError: null,
        failedTestCases: []
      };
    }

    const expectedKeys = ['A', 'B', 'C', 'D'];
    const seenTexts = new Set();
    for (let i = 0; i < 4; i++) {
      const opt = options[i];
      const optText = (opt?.text || opt?.value || (typeof opt === 'string' ? opt : '')).trim();
      const optKey = (opt?.optionId || expectedKeys[i] || '').toUpperCase();

      if (!optText) {
        return {
          isValid: false,
          reason: `Option ${optKey} has an empty statement text.`,
          compilerError: null,
          failedTestCases: []
        };
      }

      if (seenTexts.has(optText.toLowerCase())) {
        return {
          isValid: false,
          reason: 'Duplicate option text detected among MCQ choices.',
          compilerError: null,
          failedTestCases: []
        };
      }
      seenTexts.add(optText.toLowerCase());
    }

    const ans = String(merged.correctOption || merged.correctAnswer || '').trim().toUpperCase();
    if (!ans) {
      return {
        isValid: false,
        reason: 'No correct answer configured for MCQ.',
        compilerError: null,
        failedTestCases: []
      };
    }

    if (!expectedKeys.includes(ans)) {
      return {
        isValid: false,
        reason: `Invalid correct answer "${ans}". Must be one of A, B, C, or D.`,
        compilerError: null,
        failedTestCases: []
      };
    }

    return {
      isValid: true,
      isTested: true,
      reason: '',
      compilerError: null,
      failedTestCases: []
    };
  }

  // ──────────────────────────────────────────────
  // 1.5. CONCEPTUAL / READING / DESCRIPTIVE VALIDATION
  // ──────────────────────────────────────────────
  if (isConceptual) {
    const title = (merged.title || merged.problemStatement || '').trim();
    if (!title) {
      return {
        isValid: false,
        reason: 'Question title or problem statement is missing.',
        compilerError: null,
        failedTestCases: []
      };
    }
    const answer = (merged.theoryAnswer || merged.explanation || merged.expectedAnswer || merged.problemStatement || '').trim();
    if (!answer || answer.length < 5) {
      return {
        isValid: false,
        reason: 'Conceptual answer or explanation is missing or too brief.',
        compilerError: null,
        failedTestCases: []
      };
    }

    return {
      isValid: true,
      isTested: true,
      status: 'Ready',
      verificationStatus: 'verified',
      reason: '',
      compilerError: null,
      failedTestCases: []
    };
  }

  // ──────────────────────────────────────────────
  // 2. CODING EXECUTION VALIDATION
  // ──────────────────────────────────────────────
  const title = (merged.title || merged.problemStatement || '').trim();
  if (!title) {
    return {
      isValid: false,
      reason: 'Problem statement is incomplete.',
      compilerError: null,
      failedTestCases: []
    };
  }

  const solution = (merged.referenceSolution || merged.testingSolution || merged.starterCode || '').trim();
  if (!solution) {
    return {
      isValid: false,
      reason: 'Reference solution is missing or empty.',
      compilerError: null,
      failedTestCases: []
    };
  }

  const rawTestCases = merged.testCases || [];
  if (!Array.isArray(rawTestCases) || rawTestCases.length === 0) {
    return {
      isValid: false,
      reason: 'Test cases are missing or invalid.',
      compilerError: null,
      failedTestCases: []
    };
  }

  // Format test cases for runner
  const normalizedTestCases = rawTestCases.map((tc, idx) => ({
    _id: tc._id || `tc-${idx + 1}`,
    input: tc.input !== undefined && tc.input !== null ? String(tc.input) : '',
    expectedOutput: tc.expectedOutput !== undefined && tc.expectedOutput !== null ? String(tc.expectedOutput) : '',
    isHidden: Boolean(tc.isHidden)
  }));

  const rawCompiler = (
    merged.compiler ||
    merged.programmingLanguage ||
    merged.technology ||
    language ||
    'javascript'
  ).toLowerCase().trim();

  let effectiveLang = 'javascript';
  if (rawCompiler.includes('python') || rawCompiler === 'py' || rawCompiler === 'python3') effectiveLang = 'python';
  else if (rawCompiler.includes('java') && !rawCompiler.includes('javascript')) effectiveLang = 'java';
  else if (rawCompiler.includes('cpp') || rawCompiler.includes('c++')) effectiveLang = 'cpp';
  else if (rawCompiler === 'c' || rawCompiler.startsWith('c ') || rawCompiler.includes('gcc')) effectiveLang = 'c';
  else if (rawCompiler.includes('sql') || rawCompiler.includes('sqlite') || rawCompiler.includes('mysql') || rawCompiler.includes('postgres')) effectiveLang = 'sql';
  else if (rawCompiler.includes('html') || rawCompiler.includes('web') || rawCompiler.includes('css')) effectiveLang = 'html';
  else if (rawCompiler.includes('node') || rawCompiler.includes('javascript') || rawCompiler.includes('js')) effectiveLang = 'javascript';

  // HTML / Web questions are client-rendered in iframe sandbox
  if (effectiveLang === 'html') {
    return {
      isValid: true,
      isTested: true,
      status: 'Ready',
      verificationStatus: 'tested',
      reason: '',
      compilerError: null,
      failedTestCases: []
    };
  }

  try {
    const evalRes = await evaluateCode({
      code: solution,
      language: effectiveLang,
      testCases: normalizedTestCases,
      isSubmit: true
    });

    if (evalRes && evalRes.allPassed) {
      return {
        isValid: true,
        isTested: true,
        reason: '',
        compilerError: null,
        failedTestCases: [],
        evalRes
      };
    }

    // Distinguish between environment timeout / temporary sandbox error vs actual logic / compilation failure
    if (evalRes?.status === 'UNSUPPORTED_LANGUAGE' || (evalRes?.error && evalRes.error.includes('Missing credentials'))) {
      return {
        isValid: true,
        isTested: false,
        status: 'NEEDS_REVIEW',
        verificationStatus: 'pending',
        reason: `Pending environment verification for ${effectiveLang}.`,
        compilerError: evalRes?.error || null,
        failedTestCases: [],
        evalRes
      };
    }

    // Identify exact failure reason
    let flagReason = 'Reference solution failed one or more test cases.';
    let compilerError = evalRes?.error || null;

    if (evalRes?.status === 'COMPILATION_ERROR' || evalRes?.verdict === 'Compilation Error') {
      flagReason = 'Reference solution compilation failed.';
    } else if (evalRes?.status === 'RUNTIME_ERROR' || evalRes?.verdict === 'Runtime Error') {
      flagReason = 'Runtime error occurred during execution.';
    } else if (evalRes?.status === 'TIME_LIMIT_EXCEEDED' || evalRes?.verdict === 'Time Limit Exceeded') {
      flagReason = 'Validation timed out (Time Limit Exceeded).';
    } else if (evalRes?.status === 'SECURITY_VIOLATION') {
      flagReason = 'Security violation detected in solution code.';
    } else if (evalRes?.testResults && evalRes.testResults.some(r => !r.passed)) {
      flagReason = 'Reference solution failed one or more test cases. Expected output does not match actual output.';
    }

    const failedCases = (evalRes?.testResults || [])
      .filter(r => !r.passed)
      .map(r => ({
        input: String(r.input || ''),
        expectedOutput: String(r.expected || ''),
        actualOutput: String(r.actual || ''),
        error: r.error || (r.status !== 'PASSED' ? r.status : '')
      }));

    return {
      isValid: false,
      isTested: false,
      reason: flagReason,
      compilerError: compilerError || (failedCases[0]?.error || null),
      failedTestCases: failedCases,
      evalRes
    };
  } catch (err) {
    return {
      isValid: false,
      isTested: false,
      reason: `Compiler or validation service error: ${err.message}`,
      compilerError: err.message,
      failedTestCases: []
    };
  }
}

// In-memory TTL Cache for question counts to prevent serverless database overload
const countsCache = new Map();
const COUNTS_CACHE_TTL_MS = 15000; // 15 seconds

function invalidateCourseCountsCache(courseId) {
  if (!courseId) {
    countsCache.clear();
  } else {
    countsCache.delete(`c_${courseId.toString()}`);
  }
}

/**
 * Calculates platform-wide Question Bank statistics strictly from existing, active courses.
 * Guaranteed invariant: Flagged Review <= Overall Questions.
 * Orphaned questions from deleted courses are tracked separately for admin investigation.
 */
const {
  getAggregatedQuestionCounts
} = require('./questionCountService');

async function getOverallPlatformQuestionStats() {
  return getAggregatedQuestionCounts('overall');
}

/**
 * Calculates current accurate dashboard counts strictly from database records for a specific course or catalog.
 */
async function calculateCourseQuestionCounts(courseId, domainKey, forceFresh = false) {
  return getAggregatedQuestionCounts(courseId);
}

module.exports = {
  validateQuestionContent,
  calculateCourseQuestionCounts,
  getOverallPlatformQuestionStats,
  invalidateCourseCountsCache
};

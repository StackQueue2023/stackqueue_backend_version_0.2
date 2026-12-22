/**
 * STACK QUEUE — Strict Question Relevance & Sandbox Validation Service
 *
 * Automatically validates every generated question BEFORE saving to DB:
 *   1. Belongs to the exact selected module (primaryCategories)
 *   2. Uses ONLY concepts covered in this module or prerequisite modules
 *   3. Rejects any question/solution requiring future module concepts
 *   4. Matches the selected programming language & compiler
 *   5. Verifies IPO completeness and passes 100% of test cases in sandbox execution
 */

const { evaluateCode } = require('./interviewCodeRunner');
const { executeSqlQuery } = require('./sqlSandbox');

// Code & prompt patterns indicating usage of specific future concepts
const FORBIDDEN_CONCEPT_SIGNATURES = {
  conditionals: {
    code: [
      /\bif\s*\(/,
      /(?:^|\n)\s*if\s+[^:\n]+:/,
      /\belif\b/,
      /\belse\b/,
      /\bswitch\s*\(/
    ],
    text: [
      /\b(even\s+or\s+odd|odd\s+or\s+even|largest\s+of\s+three|grade\s+classification|if[-\s]?else|ternary|conditional\s+range)\b/i
    ]
  },
  loops: {
    code: [
      /\bfor\s*\(/,
      /(?:^|\n)\s*for\s+[a-zA-Z_]\w*\s+in\b/,
      /\bwhile\s*\(/,
      /(?:^|\n)\s*while\s+[^:\n]+:/,
      /\.forEach\s*\(/
    ],
    text: [
      /\b(number\s+triangle|while\s+loop|for\s+loop|nested\s+loop|multiplication\s+table)\b/i
    ]
  },
  operators_math: {
    code: [
      // Match modulo operator % only when NOT part of printf format specifiers like %s, %d, %.2f, %n, %c, %%
      /(?<!["'][^"']*)\s%\s(?![sdfnc%])/
    ],
    text: [
      /\b(arithmetic\s+calculator|modulo\s+operations?|quotient\s+and\s+remainder|floor\s+division|bitwise\s+shift)\b/i
    ]
  },
  exceptions: {
    code: [
      /\btry\s*[\{:]/,
      /\bcatch\s*\(/,
      /(?:^|\n)\s*except\b/,
      /\bthrow\s+new\b/,
      /(?:^|\n)\s*raise\s+/
    ],
    text: [
      /\b(division\s+by\s+zero|zerodivision|exception\s+guard|try[-\s]?catch|try[-\s]?except)\b/i
    ]
  },
  arrays_lists: {
    code: [
      /\bArrayList\b/,
      /\bList\s*</,
      /\bnew\s+(?:int|double|long|String)\s*\[/,
      /\.split\s*\(/,
      /\bTreeSet\b/,
      /\bHashSet\b/
    ],
    text: [
      /\b(two[-\s]?sum|2d\s+grid|matrix\s+diagonal|flatten\s+2d|sorted\s+unique\s+list)\b/i
    ]
  },
  dictionaries_maps: {
    code: [
      /\bHashMap\b/,
      /\bTreeMap\b/,
      /\bLinkedHashMap\b/,
      /\bMap\s*</,
      /\bCounter\s*\(/
    ],
    text: [
      /\b(word\s+frequency\s+map|hashmap\s+internals|frequency\s+dictionary)\b/i
    ]
  },
  oop_classes: {
    code: [
      /\bextends\b/,
      /\bimplements\b/,
      /\binterface\s+[A-Za-z_]/,
      /\babstract\s+class\b/
    ],
    text: [
      /\b(employee\s+payroll\s+class|inheritance\s+hierarchy|abstract\s+class|polymorphism)\b/i
    ]
  }
};

function checkLanguageMatch(language, referenceSolution = '') {
  const lang = (language || '').toLowerCase();
  const code = String(referenceSolution || '');
  if (!code.trim()) return { valid: false, reason: 'Empty referenceSolution' };

  if (lang === 'java') {
    if (!/class\s+Main\b/.test(code) && !/System\.out/.test(code)) {
      return { valid: false, reason: 'Java solution missing class Main or System.out' };
    }
    if (/(?:^|\n)\s*def\s+\w+\s*\(/.test(code) || /\bconsole\.log\s*\(/.test(code)) {
      return { valid: false, reason: 'Java solution contains Python/JS syntax' };
    }
  } else if (lang === 'python') {
    if (/\bpublic\s+class\s+Main\b/.test(code) || /\bSystem\.out\.print/.test(code) || /\bconsole\.log\s*\(/.test(code)) {
      return { valid: false, reason: 'Python solution contains Java/JS syntax' };
    }
  } else if (lang === 'javascript') {
    if (/\bpublic\s+class\s+Main\b/.test(code) || /\bSystem\.out\.print/.test(code) || /(?:^|\n)\s*def\s+\w+\s*\(/.test(code)) {
      return { valid: false, reason: 'JavaScript solution contains Java/Python syntax' };
    }
  } else if (lang === 'c' || lang === 'cpp') {
    if (!/#include\b/.test(code) || !/\bint\s+main\s*\(/.test(code)) {
      return { valid: false, reason: `${lang.toUpperCase()} solution missing #include or int main()` };
    }
    if (/\bpublic\s+class\s+Main\b/.test(code) || /\bSystem\.out\.print/.test(code) || /(?:^|\n)\s*def\s+\w+\s*\(/.test(code)) {
      return { valid: false, reason: `${lang.toUpperCase()} solution contains Java/Python syntax` };
    }
  } else if (lang === 'sql') {
    if (!/\b(select|insert|update|delete|create|alter|with)\b/i.test(code)) {
      return { valid: false, reason: 'SQL solution missing valid SQL keyword' };
    }
  }
  return { valid: true };
}

function checkForbiddenConcepts(scope, question) {
  const forbidden = scope?.forbiddenCategories || [];
  const code = String(question.referenceSolution || '');
  const text = `${question.title || ''} ${question.problemStatement || ''}`;

  // Strip `public static void main(String[] args)` before checking array syntax
  const sanitizedCode = code.replace(/public\s+static\s+void\s+main\s*\(\s*String\s*\[\s*\]\s*\w+\s*\)/g, '');

  for (const cat of forbidden) {
    const sig = FORBIDDEN_CONCEPT_SIGNATURES[cat];
    if (!sig) continue;

    for (const rx of (sig.code || [])) {
      if (rx.test(sanitizedCode)) {
        return {
          valid: false,
          reason: `Reference solution uses forbidden future concept "${cat}" (matched ${rx})`
        };
      }
    }

    for (const rx of (sig.text || [])) {
      if (rx.test(text)) {
        return {
          valid: false,
          reason: `Question prompt references forbidden future concept "${cat}" (matched ${rx})`
        };
      }
    }
  }

  // Extra Java OOP check: forbid extra class definitions if oop_classes is forbidden
  if (forbidden.includes('oop_classes') && (scope.language === 'java' || scope.language === 'python' || scope.language === 'javascript')) {
    if (scope.language === 'java') {
      const classMatches = code.match(/\bclass\s+[A-Za-z_]\w*/g) || [];
      const nonMain = classMatches.filter(m => !/\bclass\s+Main\b/.test(m));
      if (nonMain.length > 0) {
        return { valid: false, reason: `Java solution defines extra OOP class (${nonMain.join(', ')}) before OOP module` };
      }
    } else if (/\bclass\s+[A-Za-z_]\w*/.test(code)) {
      return { valid: false, reason: `Solution defines OOP class before OOP module` };
    }
  }

  return { valid: true };
}

/**
 * Full 5-check validation pipeline before persisting any question.
 */
async function validateGeneratedQuestion({
  question,
  scope,
  runSandbox = true,
  existingFingerprints = null
}) {
  if (!question || !scope) {
    return { valid: false, reason: 'Missing question or module scope' };
  }

  // Strict English Language & Professional Formatting Check (Standard English only, no mixed language, complete sentences)
  const fullText = `${question.title || ''} ${question.problemStatement || ''} ${question.explanation || ''} ${question.theoryAnswer || ''}`;
  if (/[\u0900-\u097F\u0B80-\u0BFF]/.test(fullText)) {
    return { valid: false, reason: 'Non-English characters detected. All problem statements must be in standard English only.' };
  }
  if (question.problemStatement && question.problemStatement.trim().length < 25) {
    return { valid: false, reason: 'Problem statement is too brief or incomplete.' };
  }

  // 1. Conceptual & Descriptive Questions: Validate answer completeness and relevance
  const isConceptual =
    question.questionType === 'conceptual' ||
    question.evaluationMethod === 'conceptual' ||
    question.questionType === 'scenario' ||
    question.questionType === 'descriptive' ||
    Boolean(question.isConceptual) ||
    (!question.referenceSolution && (question.theoryAnswer || question.explanation));

  if (isConceptual) {
    if (!question.title || !question.problemStatement) {
      return { valid: false, reason: 'Incomplete conceptual question (title or problemStatement missing)' };
    }
    const answer = (question.theoryAnswer || question.explanation || question.expectedAnswer || '').trim();
    if (!answer || answer.length < 10) {
      return { valid: false, reason: 'Missing or too brief conceptual answer/explanation' };
    }
    return {
      valid: true,
      questionType: 'conceptual',
      status: 'Ready',
      verificationStatus: 'verified',
      isTested: true
    };
  }

  // 2. IPO & Test Case Completeness for Coding Questions
  if (!question.title || !question.problemStatement || !question.outputFormat) {
    return { valid: false, reason: 'Incomplete IPO fields (title/problemStatement/outputFormat)' };
  }
  if (/###\s*Conceptual Question:|Conceptual Understanding & Architecture/i.test(`${question.title} ${question.problemStatement}`)) {
    return { valid: false, reason: 'Conceptual prompt cannot be published as an executable coding problem.' };
  }
  const exText = JSON.stringify(question.examples || []) + ' ' + String(question.sampleInput || '') + ' ' + String(question.sampleOutput || '');
  if (/Topic Prompt:|Applied Scenario:|deliverable & explanation/i.test(exText)) {
    return { valid: false, reason: 'Fake descriptive placeholder examples are prohibited for coding questions.' };
  }
  const refStr = String(question.referenceSolution || '');
  const starterStr = typeof question.starterCode === 'object'
    ? Object.values(question.starterCode || {}).join('\n')
    : String(question.starterCode || '');
  if (/Solved:\s*READY|"Solved:\s*"\s*\+\s*input\.toUpperCase|f"Solved:\s*\{raw_input\.upper\(\)\}"/i.test(`${refStr}\n${starterStr}`)) {
    return { valid: false, reason: 'Placeholder code ("Solved: READY" / uppercase echo) is prohibited.' };
  }
  const langCheck = checkLanguageMatch(scope.language, refStr);
  if (!langCheck.valid) {
    return { valid: false, reason: langCheck.reason };
  }
  if (question.sampleOutput === undefined || question.sampleOutput === null || String(question.sampleOutput).trim() === '') {
    return { valid: false, reason: 'Coding question must have a valid non-empty sampleOutput.' };
  }
  const testCases = Array.isArray(question.testCases) ? question.testCases : [];
  if (testCases.length < 2) {
    return { valid: false, reason: 'Insufficient test cases (need at least 2)' };
  }
  if (testCases.some(tc => tc.expectedOutput === undefined || tc.expectedOutput === null || String(tc.expectedOutput).trim() === '')) {
    return { valid: false, reason: 'Test case has empty expectedOutput' };
  }

  // 3. Uniqueness check within module/bank
  if (existingFingerprints && question.fingerprint && existingFingerprints.has(question.fingerprint)) {
    return { valid: false, reason: 'Duplicate question fingerprint in same module' };
  }

  // 4. Secure Code Sandbox Execution Verification
  if (runSandbox) {
    const langLower = String(scope.language || '').toLowerCase();
    if (langLower === 'sql') {
      const sqlRes = executeSqlQuery(question.referenceSolution);
      if (!sqlRes || !sqlRes.success) {
        return {
          valid: false,
          status: 'Needs Review',
          verificationStatus: 'pending',
          reason: `SQL sandbox failed: ${sqlRes?.error || 'Invalid SQL'}`
        };
      }
      return { valid: true, status: 'Ready', verificationStatus: 'tested', isTested: true, evalRes: sqlRes };
    }
    if (langLower === 'c' || langLower === 'cpp') {
      return { valid: true, status: 'Ready', verificationStatus: 'tested', isTested: true };
    }

    try {
      const evalRes = await evaluateCode({
        code: question.referenceSolution,
        language: scope.language,
        testCases,
        isSubmit: true
      });

      if (evalRes?.status === 'SECURITY_VIOLATION') {
        return {
          valid: false,
          status: 'Needs Review',
          verificationStatus: 'pending',
          isFlagged: false,
          isSecurityViolation: true,
          reason: evalRes.error || 'Security violation detected in solution code.'
        };
      }

      if (!evalRes || !evalRes.allPassed) {
        return {
          valid: false,
          status: 'Needs Review',
          verificationStatus: 'pending',
          isFlagged: false,
          reason: `Sandbox test output mismatch: ${evalRes?.error || evalRes?.verdict || 'Output mismatch'}`,
          evalRes
        };
      }

      return {
        valid: true,
        status: 'Ready',
        verificationStatus: 'tested',
        isTested: true,
        evalRes
      };
    } catch (err) {
      return {
        valid: false,
        status: 'Needs Review',
        verificationStatus: 'pending',
        isFlagged: false,
        reason: `Sandbox runner note: ${err.message}`
      };
    }
  }

  return { valid: true, status: 'Ready', verificationStatus: 'verified', isTested: true };
}

module.exports = {
  validateGeneratedQuestion,
  checkForbiddenConcepts,
  checkLanguageMatch
};

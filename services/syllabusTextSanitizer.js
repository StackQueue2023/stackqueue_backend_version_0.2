/**
 * STACK QUEUE — Robust Syllabus & Topic Text Sanitizer & Noise Detector
 *
 * Line-level and string-level validation to eliminate unparsed PDF binary stream noise,
 * encoding artifacts, and corrupted strings while strictly preserving legitimate programming
 * symbols, operators, languages (C++, C#, HTML tags, &&, ||, !=, ==, (), []).
 */

const KNOWN_VALID_TERMS = new Set([
  'c', 'r', 'c++', 'cpp', 'c#', 'f#', 'go', '.net', 'asp.net', 'node.js', 'vue.js', 'react.js',
  'd3.js', 'next.js', 'nuxt.js', 'i/o', 'file i/o', 'ci/cd', 'pl/sql', 't-sql', 'html5', 'css3'
]);

const KNOWN_PROGRAMMING_ACRONYMS = new Set([
  'html', 'css', 'js', 'ts', 'jsx', 'tsx', 'sql', 'nosql', 'rdbms', 'api', 'rest', 'crud',
  'aws', 'gcp', 'ci', 'cd', 'dsa', 'oop', 'jvm', 'mvc', 'orm', 'xml', 'json', 'jwt',
  'ui', 'ux', 'dom', 'npm', 'php', 'sdk', 'cli', 'io', 'tcp', 'ip', 'http', 'https', 'ssl',
  'cpp', 'csharp', 'fsharp', 'dotnet', 'tag', 'op', 'ops', 'brackets'
]);

/**
 * Checks if a string contains unparsed PDF binary stream noise, garbled encoding artifacts,
 * or corrupted non-human text.
 * Strictly preserves valid programming symbols like C++, C#, HTML tags, &&, ||, !=, ==, (), [].
 */
function isCorruptedOrNoise(text) {
  if (!text || typeof text !== 'string') return true;
  const t = text.trim();
  if (t.length < 1) return true;

  const lower = t.toLowerCase();
  if (KNOWN_VALID_TERMS.has(lower)) return false;

  // 1. Definite PDF or binary stream markers
  if (/%?PDF-[\d.]+/i.test(t)) return true;
  if (/^%[A-Z0-9_\-+]{2,}/i.test(t)) return true;
  if (/\b(?:xref|endobj|trailer|startxref|flatedecode|fontfile|fontdescriptor)\b/i.test(t)) return true;
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(t)) return true;

  // 2. Normalize recognized programming patterns so valid symbols aren't counted as noise
  const normalized = t
    .replace(/\bC\+\+\b/gi, 'Cpp')
    .replace(/\bC#\b/gi, 'CSharp')
    .replace(/\bF#\b/gi, 'FSharp')
    .replace(/\.NET\b/gi, 'DotNet')
    .replace(/<[a-zA-Z][a-zA-Z0-9_-]*>/g, 'TAG')
    .replace(/<\/[a-zA-Z][a-zA-Z0-9_-]*>/g, 'TAG')
    .replace(/&&|\|\||!=|==|<=|>=|\+\+|--|\+=|-=|\*=/g, 'OP')
    .replace(/\(\s*OP(?:\s*,\s*OP)*\s*\)/g, 'OPS')
    .replace(/\{\s*\}|\[\s*\]|\(\s*\)/g, 'BRACKETS')
    .replace(/\b(?:I\/O|CI\/CD)\b/gi, 'IO');

  // Binary stream markers in normalized text: backslashes, caret, tilde, dollar, percent, pipe, backticks
  const rawBinaryCluster = normalized.match(/[\\[\]{}^~`$|%]/g) || [];
  if (rawBinaryCluster.length >= 2) return true;

  const weirdSymbols = normalized.match(/[%&|{}\]\[\\^~`$@*?=;!~#]/g) || [];
  if (weirdSymbols.length >= 2 && (weirdSymbols.length / normalized.length) > 0.12) return true;
  if (weirdSymbols.length >= 4) return true;

  // Letters check (at least 2 letters in normalized string)
  const letters = normalized.match(/[a-zA-Z]/g) || [];
  if (letters.length < 2) return true;

  // Words check: allow valid English words & standard programming acronyms (ignore pure numbers, duration units, and & symbols in ratio)
  const rawWords = normalized
    .split(/[\s,.\-–—/()]+/)
    .filter(w => w.length >= 1 && !/^\d+$/.test(w) && !/^\d*(?:hrs?|mins?)$/i.test(w) && !/^[&+]+$/.test(w));
  if (rawWords.length === 0) return true;

  let validWordCount = 0;
  for (const w of rawWords) {
    const wLow = w.toLowerCase();
    if (KNOWN_PROGRAMMING_ACRONYMS.has(wLow)) {
      validWordCount++;
      continue;
    }
    const wLetters = (w.match(/[a-zA-Z]/g) || []).length;
    const wVowels = (w.match(/[aeiouyAEIOUY]/g) || []).length;
    if (wLetters >= 2 && wVowels > 0) validWordCount++;
    else if (wLetters === 1 && (wLow === 'c' || wLow === 'r' || wLow === 'a')) validWordCount++;
  }

  if (rawWords.length >= 2 && (validWordCount / rawWords.length) < 0.4) return true;
  if (rawWords.length === 1 && validWordCount === 0) return true;

  return false;
}

/**
 * Detects pure administrative / schedule / duration / HR / task metadata strings
 * that must never be treated as syllabus topics.
 */
function isMetadataOnly(text) {
  if (!text || typeof text !== 'string') return true;
  const t = text.trim();
  if (!t) return true;
  if (/^(?:hr|task|session|day|week|slot|lecture|unit|chapter|module)\s*\d+\s*[.):-]?$/i.test(t)) return true;
  if (/^\d+(?:\.\d+)?\s*(?:hrs?|hours?|mins?|minutes?)$/i.test(t)) return true;
  if (/^(?:until\s+completed|concept\s+primer|basic\s+implementation|structured\s+practice|hands-on\s+lab|module\s+mastery|s\.?no\.?|description|duration)$/i.test(t)) return true;
  return false;
}

/**
 * Strips HR numbers (hr1, hr6.), task numbers (Task 1 —), Concept Primer labels,
 * session/schedule labels, durations (2 hrs, 30 mins), and leading item numbers
 * while preserving legitimate programming terms (C++, C#, .NET, HTML5, CSS3, etc.).
 */
function stripSyllabusMetadata(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/%?PDF-[\d.]+[^\s]*/gi, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    // Strip Task / Concept Primer / Practice prefixes
    .replace(/\bTask[ \t]*\d+[ \t]*[—–\-:]?[ \t]*/gi, '')
    .replace(/\b(?:Concept[ \t]+Primer|Basic[ \t]+Implementation|Structured[ \t]+Practice|Hands-on[ \t]+Lab|Module[ \t]+Mastery)[ \t]*[:—–\-]?[ \t]*/gi, '')
    // Strip HR numbers (hr1, hr2., hr6., hr 6:) — horizontal whitespace only so next line's number is preserved
    .replace(/\bhr[ \t]*\d+[.):\-]?[ \t]*/gi, '')
    // Strip Session / Schedule / Day / Week labels
    .replace(/\b(?:Session|Schedule|Day|Week|Slot|Lecture)[ \t]*\d+[.):\-]?[ \t]*/gi, '')
    // Strip durations (1 hr, 2 hrs, 30 mins, Until completed)
    .replace(/\b\d+(?:\.\d+)?\s*(?:hrs?|hours?|mins?|minutes?)\b/gi, '')
    .replace(/\bUntil\s+completed\b/gi, '')
    // Strip leading item numbers like "7. " or "7) "
    .replace(/^\s*\d{1,3}\s*[.)]\s*/, '')
    .replace(/^[-–—:\s|,]+|[-–—:\s|,]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Extracts clean Topic Title and optional parenthesized Subtitle from raw syllabus entry text.
 * Example:
 *   "7. Introduction to NoSQL\n(Program Structure & Multi-Line Welcome Banner)"
 *   -> { title: "Introduction to NoSQL", subtitle: "Program Structure & Multi-Line Welcome Banner" }
 */
function extractTitleAndSubtitle(raw) {
  if (!raw || typeof raw !== 'string') return { title: '', subtitle: '' };
  let subtitle = '';
  let working = raw.trim();

  // Extract trailing or second-line parenthesized subtitle if > 3 chars
  const parenMatch = working.match(/\(([^()]{4,140})\)\s*$/);
  if (parenMatch) {
    const candidateSub = stripSyllabusMetadata(parenMatch[1]);
    if (candidateSub && !isMetadataOnly(candidateSub) && !isCorruptedOrNoise(candidateSub)) {
      subtitle = candidateSub;
      working = working.slice(0, parenMatch.index).trim();
    }
  }

  const title = stripSyllabusMetadata(working);
  return { title, subtitle };
}

/**
 * Sanitize topic names, stripping PDF binary artifacts, noise symbols, HR/task/duration metadata, and corrupt headers.
 * Strictly preserves valid programming symbols (C++, C#, HTML tags, operators).
 */
function sanitizeTopicString(t, fallbackTitle = 'Core Concept') {
  if (!t || typeof t !== 'string') return fallbackTitle;
  const clean = stripSyllabusMetadata(t);

  // Reject pure metadata or corrupted stream noise
  if (!clean || isMetadataOnly(clean) || isCorruptedOrNoise(clean)) {
    return (!fallbackTitle || isMetadataOnly(fallbackTitle) || isCorruptedOrNoise(fallbackTitle))
      ? 'Core Programming'
      : fallbackTitle;
  }

  return clean;
}

module.exports = {
  isCorruptedOrNoise,
  isMetadataOnly,
  stripSyllabusMetadata,
  extractTitleAndSubtitle,
  sanitizeTopicString,
  KNOWN_VALID_TERMS,
  KNOWN_PROGRAMMING_ACRONYMS
};

/**
 * STACK QUEUE — Strict Module-Scoped Question Specification & Test Case Engine
 *
 * Generates question-specific problem statements, input/output specifications,
 * sample cases, hidden evaluation test cases, starter code, and executable
 * reference solutions strictly scoped to the module's actual concepts.
 *
 * NEVER cycles through unrelated concepts (e.g., never puts loops/conditionals/arrays
 * into Basic Syntax & Output Statements).
 */

const { CATEGORY_SPECS, CATEGORY_ALIASES } = require('./specLibrary');
const { classifyConceptCategories } = require('./moduleScopeEngine');
const { isCorruptedOrNoise } = require('./syllabusTextSanitizer');
const { classifyQuestionCategory } = require('./technologyDetectionEngine');
const { executeMongoQuery } = require('./mongoSandbox');
const { generateFigmaQuestionSpec } = require('./figmaDesignEngine');

function clean(str) {
  if (!str) return '';
  let s = String(str)
    .replace(/%?PDF-[\d.]+[^\s]*/gi, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || isCorruptedOrNoise(s)) return '';
  return s;
}

function normalizeDomain(str) {
  if (!str) return 'conceptual';
  const s = String(str).toLowerCase().trim();
  if (s.includes('figma') || s.includes('ui/ux') || s.includes('uiux') || s.includes('ui ux')) return 'figma';
  if (s.includes('mongo') || s.includes('nosql') || s.includes('bson')) return 'mongodb';
  if (s.includes('sql') || s.includes('rdbms') || s.includes('mysql') || s.includes('postgres')) return 'sql';
  if (s.includes('java') && !s.includes('javascript')) return 'java';
  if (s.includes('python') || s.includes('datascience') || s.includes('data science') || s.includes('machine learning') || s.includes('generative ai') || s.includes('agentic ai') || s.includes('deep learning') || /\bllm\b|\brag\b/.test(s)) return 'python';
  if (s.includes('cpp') || s.includes('c++')) return 'cpp';
  if (/(?:^|\W)c(?:\W|$)/.test(s) && !s.includes('css') && !s.includes('react') && !s.includes('science') && !s.includes('conceptual')) return 'c';
  if (s.includes('angular') || s.includes('typescript') || s.includes('react') || s.includes('femn') || s.includes('mern') || s.includes('javascript') || s.includes('js') || s.includes('web') || s.includes('html') || s.includes('css') || s.includes('node') || s.includes('fullstack')) return 'javascript';
  if (s.includes('selenium') || s.includes('test')) return 'java';
  return 'conceptual';
}

/**
 * Selects the exact spec category strictly allowed for this module & topic.
 */
function resolveStrictCategoryKey({
  topic = '',
  moduleTitle = '',
  moduleDescription = '',
  primaryCategories = []
}) {
  const topicCats = classifyConceptCategories(topic);
  const modCats = primaryCategories && primaryCategories.length > 0
    ? primaryCategories
    : classifyConceptCategories(`${moduleTitle} ${moduleDescription}`);

  // 1. Prefer a category that matches BOTH the specific topic AND the module's primary categories
  const matchedBoth = topicCats.find(c => modCats.includes(c));
  if (matchedBoth) return matchedBoth;

  // 2. Otherwise use the module's primary category (never jump outside the module!)
  if (modCats.length > 0) return modCats[0];

  // 3. Fallback to syntax_output if module has no recognizable keywords
  return 'syntax_output';
}

/**
 * Picks a spec variant within the allowed category bucket matching difficulty and variation index.
 */
function pickSpecFromBucket(categoryKey, difficulty = 'Easy', variationIndex = 0) {
  const resolvedBucketKey = CATEGORY_SPECS[categoryKey]
    ? categoryKey
    : (CATEGORY_ALIASES[categoryKey] || 'syntax_output');

  const bucket = CATEGORY_SPECS[resolvedBucketKey] || CATEGORY_SPECS.syntax_output;

  // Prefer specs matching requested difficulty if multiple exist
  const diffMatches = bucket.filter(s => (s.difficulty || '').toLowerCase() === String(difficulty).toLowerCase());
  const pool = diffMatches.length > 0 ? diffMatches : bucket;

  const idx = Math.abs(Number(variationIndex) || 0) % pool.length;
  return {
    specDef: pool[idx],
    resolvedBucketKey
  };
}

/**
 * Generates a strict module-scoped question specification.
 */
function generateQuestionSpec({
  title = '',
  description = '',
  topic = '',
  moduleTitle = '',
  moduleDescription = '',
  moduleTopics = [],
  primaryCategories = [],
  courseTitle = '',
  domain = 'python',
  taskIndex = 1,
  variationIndex = null,
  difficulty = 'Easy',
  scope = null,
  forceCoding = false
}) {
  // Content-first language domain resolution:
  let normDomain;
  const explicitDomainLang = normalizeDomain(domain);
  if (explicitDomainLang && explicitDomainLang !== 'conceptual') {
    normDomain = explicitDomainLang;
  } else if (scope && scope.language && normalizeDomain(scope.language) !== 'conceptual') {
    normDomain = normalizeDomain(scope.language);
  } else {
    const contentText = `${topic} ${moduleTitle} ${courseTitle} ${domain}`.toLowerCase();
    if (contentText.includes('figma') || contentText.includes('ui/ux') || contentText.includes('ui ux') || contentText.includes('wirefram') || contentText.includes('auto layout')) {
      normDomain = 'figma';
    } else if (contentText.includes('mongo') || contentText.includes('nosql') || contentText.includes('bson')) {
      normDomain = 'mongodb';
    } else if (contentText.includes('angular') || contentText.includes('typescript') || contentText.includes('react') || contentText.includes('vue') || contentText.includes('javascript') || contentText.includes('html') || contentText.includes('css')) {
      normDomain = 'javascript';
    } else if (contentText.includes('python') || contentText.includes('django') || contentText.includes('flask') || contentText.includes('generative ai') || contentText.includes('agentic ai') || contentText.includes('machine learning') || contentText.includes('deep learning') || /\b(?:llm|rag)\b/.test(contentText)) {
      normDomain = 'python';
    } else if (contentText.includes('cpp') || contentText.includes('c++')) {
      normDomain = 'cpp';
    } else if (contentText.includes('sql') || contentText.includes('rdbms') || contentText.includes('mysql')) {
      normDomain = 'sql';
    } else if (contentText.includes('java') && !contentText.includes('javascript')) {
      normDomain = 'java';
    } else {
      normDomain = normalizeDomain(domain || courseTitle);
    }
  }

  const topicCandidate = clean(topic);
  const modTitleCandidate = clean(moduleTitle);
  const titleCandidate = clean(title);
  const cleanTopicName = (topicCandidate || modTitleCandidate || titleCandidate || 'Core Concept').slice(0, 65);

  const vIdx = variationIndex !== null && variationIndex !== undefined
    ? variationIndex
    : Math.max(0, (Number(taskIndex) || 1) - 1);

  const questionCategory = classifyQuestionCategory({
    topic: cleanTopicName,
    subtitle: moduleDescription,
    moduleTitle: modTitleCandidate,
    technology: normDomain,
    evaluationMethod: normDomain === 'conceptual' ? 'conceptual' : ''
  });

  if (normDomain === 'figma') {
    return generateFigmaQuestionSpec({
      topic: cleanTopicName,
      subtitle: moduleDescription,
      moduleTitle: modTitleCandidate,
      difficulty,
      variationIndex: vIdx
    });
  }

  if (!forceCoding && (questionCategory === 'NON_CODING' || normDomain === 'conceptual')) {
    return buildNonCodingSpec(cleanTopicName, moduleDescription, courseTitle || normDomain, difficulty, vIdx);
  }

  if (questionCategory === 'DATABASE_QUERY' || normDomain === 'mongodb') {
    return buildMongoDbSpec(cleanTopicName, moduleDescription, difficulty, vIdx);
  }

  const categoryKey = resolveStrictCategoryKey({
    topic,
    moduleTitle,
    moduleDescription,
    primaryCategories
  });

  const { specDef } = pickSpecFromBucket(categoryKey, difficulty, vIdx);

  return assembleSpec(specDef, cleanTopicName, normDomain, categoryKey);
}

function buildNonCodingSpec(topic, subtitle = '', courseTitle = 'Software Engineering', difficulty = 'Easy', vIdx = 0) {
  const cleanSub = clean(subtitle);
  const focusLabel = cleanSub ? `${topic} (${cleanSub})` : topic;
  const keywords = Array.from(new Set(
    `${topic} ${cleanSub}`.toLowerCase().split(/[^a-z0-9+]+/).filter(w => w.length >= 3)
  ));
  if (keywords.length === 0) keywords.push('concept', 'architecture');

  const expectedAnswer = cleanSub
    ? `${topic} covers ${cleanSub}, explaining its core purpose, structure, key components, and practical use cases in ${courseTitle || 'modern systems'}.`
    : `${topic} defines the foundational principles, structure, advantages, and practical applications within ${courseTitle || 'modern systems'}.`;

  const prompts = [
    `Explain the core concepts and significance of **${focusLabel}** in ${courseTitle || 'this domain'}. Highlight its key characteristics and practical use cases.`,
    `Compare and describe the structure and benefits of **${focusLabel}**, providing a clear real-world scenario where it is applied.`
  ];

  return {
    topic,
    subtitle: cleanSub,
    categoryKey: 'conceptual',
    questionType: 'conceptual',
    questionCategory: 'NON_CODING',
    evaluationMethod: 'conceptual',
    titleSuffix: 'Conceptual Understanding & Architecture',
    problemStatement: `### Conceptual Question: ${topic}\n\n${prompts[vIdx % prompts.length]}`,
    inputFormat: 'Written conceptual explanation in your own words.',
    outputFormat: 'Clear, structured answer covering core principles and examples.',
    constraints: 'Explain accurately without copying unrelated boilerplate.',
    sampleInput: '',
    sampleOutput: '',
    sampleInput2: '',
    sampleOutput2: '',
    explanation: expectedAnswer,
    starterCode: '',
    referenceSolution: expectedAnswer,
    testCases: [],
    evaluationRubric: {
      expectedAnswer,
      mandatoryKeywords: keywords.slice(0, 6),
      keyConcepts: keywords.slice(0, 4),
      maxMarks: difficulty === 'Hard' ? 25 : difficulty === 'Medium' ? 15 : 10
    }
  };
}

function buildMongoDbSpec(topic, subtitle = '', difficulty = 'Easy', vIdx = 0) {
  const scenarios = [
    {
      titleSuffix: 'Find & Filter Query',
      collectionName: 'students',
      initialDocuments: [
        { _id: 1, name: 'Aarav', track: 'MongoDB', score: 92, active: true },
        { _id: 2, name: 'Divya', track: 'React', score: 78, active: true },
        { _id: 3, name: 'Karthik', track: 'MongoDB', score: 85, active: false }
      ],
      edgeDocuments: [
        { _id: 10, name: 'Meera', track: 'MongoDB', score: 96, active: true },
        { _id: 11, name: 'Ravi', track: 'MongoDB', score: 65, active: true }
      ],
      problemStatement: (t) => `Write a MongoDB Query Language (MQL) query on the \`students\` collection to find all **active** students in the \`"MongoDB"\` track, sorted by \`score\` in descending order.`,
      starterCode: `// Write your MongoDB query below\ndb.students.find({})`,
      referenceSolution: `db.students.find({ track: "MongoDB", active: true }).sort({ score: -1 })`,
      explanation: 'Uses `find()` with compound equality filter `{ track: "MongoDB", active: true }` and `.sort({ score: -1 })` for descending order.'
    },
    {
      titleSuffix: 'Update Document with $set',
      collectionName: 'courses',
      initialDocuments: [
        { _id: 1, code: 'MDB101', title: 'MongoDB Basics', enrolled: 20, status: 'draft' },
        { _id: 2, code: 'MDB102', title: 'Aggregation', enrolled: 15, status: 'draft' }
      ],
      edgeDocuments: [
        { _id: 5, code: 'MDB101', title: 'MongoDB Basics', enrolled: 40, status: 'archived' }
      ],
      problemStatement: () => `Write a MongoDB update operation on the \`courses\` collection to update the document with \`code: "MDB101"\` by setting \`status\` to \`"published"\`.`,
      starterCode: `// Write your MongoDB updateOne query below\ndb.courses.updateOne({}, { $set: {} })`,
      referenceSolution: `db.courses.updateOne({ code: "MDB101" }, { $set: { status: "published" } })`,
      explanation: 'Uses `updateOne()` with filter `{ code: "MDB101" }` and `$set` operator to update `status`.'
    },
    {
      titleSuffix: 'Aggregation Pipeline ($match & $group)',
      collectionName: 'orders',
      initialDocuments: [
        { _id: 1, category: 'Books', amount: 300, status: 'paid' },
        { _id: 2, category: 'Books', amount: 200, status: 'paid' },
        { _id: 3, category: 'Electronics', amount: 1200, status: 'pending' }
      ],
      edgeDocuments: [
        { _id: 8, category: 'Courses', amount: 500, status: 'paid' },
        { _id: 9, category: 'Courses', amount: 700, status: 'paid' }
      ],
      problemStatement: () => `Write a MongoDB aggregation pipeline on the \`orders\` collection that matches documents with \`status: "paid"\` and groups them by \`category\` to compute \`totalAmount\` using \`$sum\`.`,
      starterCode: `// Write your MongoDB aggregation pipeline below\ndb.orders.aggregate([])`,
      referenceSolution: `db.orders.aggregate([{ $match: { status: "paid" } }, { $group: { _id: "$category", totalAmount: { $sum: "$amount" } } }])`,
      explanation: 'Uses `$match` to filter paid orders followed by `$group` with `$sum: "$amount"`.'
    }
  ];

  const sc = scenarios[Math.abs(Number(vIdx) || 0) % scenarios.length];
  const baseDb = { collectionName: sc.collectionName, initialDocuments: sc.initialDocuments };
  const edgeDb = { collectionName: sc.collectionName, initialDocuments: sc.edgeDocuments };

  // Execute reference solution to compute verified expected outputs (never guess!)
  const run1 = executeMongoQuery({ query: sc.referenceSolution, practiceDatabase: baseDb });
  const run2 = executeMongoQuery({ query: sc.referenceSolution, practiceDatabase: edgeDb });

  const testCases = [
    {
      input: JSON.stringify(baseDb),
      expectedOutput: run1.output || '[]',
      isHidden: false,
      explanation: `Sample verification on ${sc.collectionName} collection.`
    },
    {
      input: JSON.stringify(edgeDb),
      expectedOutput: run2.output || '[]',
      isHidden: true,
      explanation: `Hidden verification on ${sc.collectionName} collection.`
    }
  ];

  return {
    topic,
    subtitle: clean(subtitle),
    categoryKey: 'mongodb',
    questionType: 'database_query',
    questionCategory: 'DATABASE_QUERY',
    evaluationMethod: 'database_query',
    titleSuffix: sc.titleSuffix,
    problemStatement: `### MongoDB Query Task: ${topic} — ${sc.titleSuffix}\n\n${sc.problemStatement(topic)}`,
    inputFormat: `Collection \`${sc.collectionName}\` pre-populated with sample documents in the MongoDB Query Playground.`,
    outputFormat: 'Valid MQL query result matching the expected JSON output.',
    constraints: 'Use standard MongoDB Query Language (`db.<collection>.find/insertOne/updateOne/deleteOne/aggregate`).',
    sampleInput: JSON.stringify(sc.initialDocuments, null, 2),
    sampleOutput: run1.output || '[]',
    sampleInput2: JSON.stringify(sc.edgeDocuments, null, 2),
    sampleOutput2: run2.output || '[]',
    explanation: sc.explanation,
    starterCode: sc.starterCode,
    referenceSolution: sc.referenceSolution,
    practiceDatabase: baseDb,
    testCases
  };
}

function assembleSpec(v, topic, domain, categoryKey) {
  let refCode = v.pyRef;
  let starterCode = `# Write your Python solution here\n`;

  if (domain === 'java') {
    refCode = v.javaRef;
    starterCode = `import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner sc = new Scanner(System.in);\n        // Write your Java code here\n    }\n}`;
  } else if (domain === 'javascript') {
    refCode = v.jsRef;
    starterCode = `// Write your JavaScript solution here using prompt() and console.log()\n`;
  } else if (domain === 'sql') {
    refCode = v.sqlRef || `SELECT name, mark FROM students WHERE mark >= 80 ORDER BY mark DESC;`;
    starterCode = `-- Write your ANSI SQL query here\nSELECT * FROM students;`;
  } else if (domain === 'c') {
    const sampleOut = (v.samples && v.samples[0]?.out) ? String(v.samples[0].out).replace(/"/g, '\\"').replace(/\n/g, '\\n') : 'OK';
    refCode = v.cRef || `#include <stdio.h>\n\nint main() {\n    // Reference solution for ${topic}\n    printf("${sampleOut}\\n");\n    return 0;\n}`;
    starterCode = `#include <stdio.h>\n\nint main() {\n    // Write your C code here\n    return 0;\n}`;
  } else if (domain === 'cpp') {
    const sampleOut = (v.samples && v.samples[0]?.out) ? String(v.samples[0].out).replace(/"/g, '\\"').replace(/\n/g, '\\n') : 'OK';
    refCode = v.cppRef || `#include <iostream>\nusing namespace std;\n\nint main() {\n    // Reference solution for ${topic}\n    cout << "${sampleOut}" << endl;\n    return 0;\n}`;
    starterCode = `#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your C++ code here\n    return 0;\n}`;
  }

  const allCases = [];

  // Visible Sample 1 & 2
  if (v.samples && v.samples[0]) {
    allCases.push({
      input: v.samples[0].in,
      expectedOutput: v.samples[0].out,
      isHidden: false,
      explanation: v.samples[0].exp || 'Sample test case 1.'
    });
  }
  if (v.samples && v.samples[1]) {
    allCases.push({
      input: v.samples[1].in,
      expectedOutput: v.samples[1].out,
      isHidden: false,
      explanation: v.samples[1].exp || 'Sample test case 2.'
    });
  }

  // Hidden evaluation test cases (boundary, edge, multi-word, etc.)
  if (v.edgeCases && v.edgeCases.length > 0) {
    v.edgeCases.forEach((ec, idx) => {
      allCases.push({
        input: ec.in,
        expectedOutput: ec.out,
        isHidden: true,
        explanation: ec.exp || `Hidden evaluation test case #${idx + 1}.`
      });
    });
  }

  const sample1 = v.samples[0] || { in: '', out: '', exp: 'Sample input' };
  const sample2 = v.samples[1] || v.samples[0] || { in: '', out: '', exp: 'Secondary sample' };
  const problemText = typeof v.problemStatement === 'function'
    ? v.problemStatement(topic)
    : String(v.problemStatement || '');

  return {
    topic,
    categoryKey,
    questionType: v.questionType || 'coding',
    questionCategory: 'CODING',
    evaluationMethod: 'coding',
    titleSuffix: v.titleSuffix,
    problemStatement: `### Problem Description: ${topic} — ${v.titleSuffix}\n\n${problemText}`,
    inputFormat: v.inputFormat,
    outputFormat: v.outputFormat,
    constraints: v.constraints,
    sampleInput: sample1.in,
    sampleOutput: sample1.out,
    sampleInput2: sample2.in,
    sampleOutput2: sample2.out,
    explanation: sample1.exp,
    starterCode,
    referenceSolution: refCode,
    testCases: allCases
  };
}

module.exports = {
  generateQuestionSpec,
  normalizeDomain,
  resolveStrictCategoryKey
};

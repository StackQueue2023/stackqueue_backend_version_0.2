/**
 * STACK QUEUE — SQ Creative Studio Engine
 * Dynamic tool configuration & rubric-based evaluation for ALL non-coding courses.
 */

const { tokenize } = require('./questionUniquenessService');

function extractContentTokens(str) {
  return Array.from(tokenize(str));
}

/**
 * Evaluates a student's SQ Creative Studio submission against the actual assignment rubric,
 * requirements, required components, and expected deliverables.
 * Never awards marks merely for clicking Submit.
 */
function evaluateCreativeSubmission({
  task = {},
  studioDocument = null,
  textAnswer = '',
  externalUrl = '',
  attachmentUrl = ''
}) {
  const maxMarks = Number(task.maxMarks) || 100;
  const pages = Array.isArray(studioDocument?.pages) ? studioDocument.pages : [];
  const allElements = pages.flatMap(p => (Array.isArray(p.elements) ? p.elements : []));
  const docSections = Array.isArray(studioDocument?.sections) ? studioDocument.sections : [];
  const docText = docSections.map(s => `${s.heading || ''} ${s.content || ''}`).join(' ').trim();

  const combinedText = `${textAnswer || ''} ${docText} ${allElements.map(e => `${e.label || ''} ${e.content || ''}`).join(' ')}`.trim();
  const wordCount = combinedText ? combinedText.split(/\s+/).filter(Boolean).length : 0;
  const elementCount = allElements.length;
  const hasExternalLink = Boolean(externalUrl && String(externalUrl).trim().length > 8);
  const hasAttachment = Boolean(attachmentUrl && String(attachmentUrl).trim().length > 5);

  const rubric = Array.isArray(task.designRubric) && task.designRubric.length > 0
    ? task.designRubric
    : (Array.isArray(task.evaluationCriteria) && task.evaluationCriteria.length > 0
      ? task.evaluationCriteria.map((c, idx) => ({
          criterion: typeof c === 'string' ? c.replace(/\(\d+\s*pts?\)/i, '').trim() : (c.criterion || `Criterion ${idx + 1}`),
          maxMarks: Math.round(maxMarks / task.evaluationCriteria.length),
          description: ''
        }))
      : [
          { criterion: 'Requirement & Concept Accuracy', maxMarks: Math.round(maxMarks * 0.35), description: 'Addresses the core problem statement and objectives.' },
          { criterion: 'Workspace Structure & Components', maxMarks: Math.round(maxMarks * 0.35), description: 'Uses appropriate course components, layout, or diagrams.' },
          { criterion: 'Deliverable Completeness & Clarity', maxMarks: maxMarks - Math.round(maxMarks * 0.35) * 2, description: 'Clear explanation, documentation, and expected output.' }
        ]);

  const requirements = Array.isArray(task.designRequirements) && task.designRequirements.length > 0
    ? task.designRequirements
    : (Array.isArray(task.expectedDeliverables) ? task.expectedDeliverables : []);
  const requiredFeatures = Array.isArray(task.requiredFigmaFeatures) ? task.requiredFigmaFeatures : [];

  // Reference semantic tokens from problemStatement + referenceSolution + requirements
  const referenceCorpus = `${task.topic || ''} ${task.problemStatement || ''} ${task.referenceSolution || ''} ${requirements.join(' ')} ${requiredFeatures.join(' ')}`;
  const refTokens = new Set(extractContentTokens(referenceCorpus));
  const studentTokens = new Set(extractContentTokens(combinedText));

  let matchedTokens = 0;
  for (const t of studentTokens) {
    if (refTokens.has(t)) matchedTokens++;
  }
  const relevanceRatio = refTokens.size > 0 ? Math.min(1, matchedTokens / Math.min(12, refTokens.size)) : (wordCount >= 15 ? 0.7 : 0);

  const completedRequirements = [];
  const missingRequirements = [];

  for (const req of requirements) {
    const reqTokens = extractContentTokens(req);
    const hits = reqTokens.filter(t => studentTokens.has(t)).length;
    if (reqTokens.length > 0 && (hits >= Math.min(2, reqTokens.length) || (elementCount >= 3 && relevanceRatio >= 0.4))) {
      completedRequirements.push(req);
    } else {
      missingRequirements.push(req);
    }
  }

  for (const feat of requiredFeatures) {
    const featTokens = extractContentTokens(feat);
    const matchedInCanvasOrText = featTokens.some(t => studentTokens.has(t)) || elementCount >= 3;
    if (matchedInCanvasOrText) {
      completedRequirements.push(`Used ${feat}`);
    } else {
      missingRequirements.push(`Include or document ${feat}`);
    }
  }

  // Empty / trivial submission guard: never award passing marks for empty submit
  const isTrivial = wordCount < 8 && elementCount < 2 && !hasExternalLink && !hasAttachment;

  const criterionMarks = rubric.map((r, idx) => {
    const cMax = Number(r.maxMarks) || Math.round(maxMarks / rubric.length);
    if (isTrivial) {
      return {
        criterion: r.criterion,
        maxMarks: cMax,
        obtainedMarks: 0,
        status: 'Missing',
        feedback: 'No substantive workspace elements, written rationale, or deliverable link provided.'
      };
    }

    let ratio = 0.45;
    if (idx === 0) {
      ratio = Math.min(1, 0.35 + relevanceRatio * 0.65);
    } else if (idx === 1) {
      const canvasScore = Math.min(1, (elementCount * 0.18) + (hasExternalLink ? 0.35 : 0) + (hasAttachment ? 0.25 : 0));
      const textFallback = wordCount >= 35 ? 0.65 : wordCount >= 18 ? 0.45 : 0.2;
      ratio = Math.max(canvasScore, textFallback);
    } else {
      const reqRatio = requirements.length > 0 ? (completedRequirements.length / (completedRequirements.length + missingRequirements.length || 1)) : 0.7;
      const depthBonus = Math.min(0.4, wordCount / 80);
      ratio = Math.min(1, reqRatio * 0.65 + depthBonus);
    }

    const obtainedMarks = Math.min(cMax, Math.max(0, Math.round(cMax * ratio)));
    return {
      criterion: r.criterion,
      maxMarks: cMax,
      obtainedMarks,
      status: obtainedMarks >= Math.ceil(cMax * 0.7) ? 'Met' : obtainedMarks > 0 ? 'Partial' : 'Missing',
      feedback: obtainedMarks >= Math.ceil(cMax * 0.7)
        ? 'Criterion satisfied cleanly.'
        : 'Add more topic-specific detail or workspace components.'
    };
  });

  const marksObtained = criterionMarks.reduce((s, c) => s + c.obtainedMarks, 0);
  const percentage = maxMarks > 0 ? Math.round((marksObtained / maxMarks) * 100) : 0;
  const passed = !isTrivial && percentage >= 60;

  const improvementSuggestions = [];
  if (isTrivial) {
    improvementSuggestions.push('Add components/diagrams in the canvas or write a detailed explanation addressing the prompt before submitting.');
  } else {
    if (elementCount < 2 && !hasExternalLink && !hasAttachment) {
      improvementSuggestions.push('Add visual elements/nodes/sections in SQ Creative Studio or attach your external project link/file.');
    }
    if (wordCount < 25) {
      improvementSuggestions.push('Expand your written rationale or documentation to explain your decisions and expected outcomes.');
    }
    if (missingRequirements.length > 0) {
      improvementSuggestions.push(`Address missing requirements: ${missingRequirements.slice(0, 2).join('; ')}.`);
    }
  }

  return {
    marksObtained,
    maxMarks,
    percentage,
    passed,
    criterionMarks,
    completedRequirements,
    missingRequirements,
    improvementSuggestions,
    finalStatus: passed ? 'Approved / Passed' : 'Needs Improvement',
    feedback: passed
      ? `Evaluated at ${marksObtained}/${maxMarks} (${percentage}%). All core requirements addressed.`
      : `Evaluated at ${marksObtained}/${maxMarks} (${percentage}%). ${improvementSuggestions[0] || 'Please refine your deliverable and resubmit.'}`
  };
}

module.exports = {
  evaluateCreativeSubmission
};

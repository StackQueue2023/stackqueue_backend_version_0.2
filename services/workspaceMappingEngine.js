/**
 * STACK QUEUE — Automatic Workspace Mapping & Task Classification Engine
 * Maps any course profile, topic, and question format to:
 *   - Task Classification (CODING_TASK | DATABASE_QUERY_TASK | NON_CODING_PRACTICAL_TASK | THEORY_TASK | ANALYSIS_TASK | SIMULATION_TASK | PROJECT_TASK)
 *   - Execution Type & Workspace Type
 *   - Evaluation & Verification Method
 */

const WORKSPACE_DEFINITIONS = {
  JAVA_COMPILER: {
    workspaceType: 'JAVA_COMPILER',
    executionType: 'COMPILER',
    questionCategory: 'CODING',
    compiler: 'java',
    evaluationMethod: 'compiler',
    verificationMethod: 'automated_compiler',
    isSupported: true
  },
  PYTHON_COMPILER: {
    workspaceType: 'PYTHON_COMPILER',
    executionType: 'COMPILER',
    questionCategory: 'CODING',
    compiler: 'python',
    evaluationMethod: 'compiler',
    verificationMethod: 'automated_compiler',
    isSupported: true
  },
  C_COMPILER: {
    workspaceType: 'C_COMPILER',
    executionType: 'COMPILER',
    questionCategory: 'CODING',
    compiler: 'c',
    evaluationMethod: 'compiler',
    verificationMethod: 'automated_compiler',
    isSupported: true
  },
  CPP_COMPILER: {
    workspaceType: 'CPP_COMPILER',
    executionType: 'COMPILER',
    questionCategory: 'CODING',
    compiler: 'cpp',
    evaluationMethod: 'compiler',
    verificationMethod: 'automated_compiler',
    isSupported: true
  },
  JS_COMPILER: {
    workspaceType: 'JS_COMPILER',
    executionType: 'COMPILER',
    questionCategory: 'CODING',
    compiler: 'javascript',
    evaluationMethod: 'compiler',
    verificationMethod: 'automated_compiler',
    isSupported: true
  },
  MONGODB_WORKSPACE: {
    workspaceType: 'MONGODB_WORKSPACE',
    executionType: 'QUERY_PLAYGROUND',
    questionCategory: 'CODING',
    compiler: 'mongodb',
    evaluationMethod: 'query_execution',
    verificationMethod: 'database_sandbox',
    isSupported: true
  },
  SQL_WORKSPACE: {
    workspaceType: 'SQL_WORKSPACE',
    executionType: 'QUERY_PLAYGROUND',
    questionCategory: 'CODING',
    compiler: 'sql',
    evaluationMethod: 'query_execution',
    verificationMethod: 'database_sandbox',
    isSupported: true
  },
  FIGMA_DESIGN_WORKSPACE: {
    workspaceType: 'FIGMA_DESIGN_WORKSPACE',
    executionType: 'DESIGN_WORKSPACE',
    questionCategory: 'NON_CODING',
    compiler: 'DESIGN_WORKSPACE',
    evaluationMethod: 'conceptual',
    verificationMethod: 'non_coding_design_rubric',
    isSupported: true
  },
  MCQ_QUIZ: {
    workspaceType: 'MCQ_QUIZ',
    executionType: 'MCQ_QUIZ',
    questionCategory: 'NON_CODING',
    compiler: '',
    evaluationMethod: 'mcq',
    verificationMethod: 'mcq_answer_check',
    isSupported: true
  },
  SPREADSHEET_WORKSPACE: {
    workspaceType: 'SPREADSHEET_WORKSPACE',
    executionType: 'SPREADSHEET_EDITOR',
    questionCategory: 'NON_CODING',
    compiler: 'SPREADSHEET_EDITOR',
    evaluationMethod: 'conceptual',
    verificationMethod: 'formula_and_rubric',
    isSupported: true
  },
  PRESENTATION_WORKSPACE: {
    workspaceType: 'PRESENTATION_WORKSPACE',
    executionType: 'PRESENTATION_EDITOR',
    questionCategory: 'NON_CODING',
    compiler: 'PRESENTATION_EDITOR',
    evaluationMethod: 'conceptual',
    verificationMethod: 'slide_rubric',
    isSupported: true
  },
  DIAGRAM_WORKSPACE: {
    workspaceType: 'DIAGRAM_WORKSPACE',
    executionType: 'DIAGRAM_BUILDER',
    questionCategory: 'NON_CODING',
    compiler: 'DIAGRAM_BUILDER',
    evaluationMethod: 'conceptual',
    verificationMethod: 'diagram_rubric',
    isSupported: true
  },
  MARKETING_WORKSPACE: {
    workspaceType: 'MARKETING_WORKSPACE',
    executionType: 'CAMPAIGN_WORKSPACE',
    questionCategory: 'NON_CODING',
    compiler: 'CAMPAIGN_WORKSPACE',
    evaluationMethod: 'conceptual',
    verificationMethod: 'campaign_rubric',
    isSupported: true
  },
  QA_TESTING_WORKSPACE: {
    workspaceType: 'QA_TESTING_WORKSPACE',
    executionType: 'QA_WORKSPACE',
    questionCategory: 'NON_CODING',
    compiler: 'QA_WORKSPACE',
    evaluationMethod: 'conceptual',
    verificationMethod: 'qa_test_case_rubric',
    isSupported: true
  },
  CLOUD_WORKSPACE: {
    workspaceType: 'CLOUD_WORKSPACE',
    executionType: 'CLOUD_SANDBOX',
    questionCategory: 'NON_CODING',
    compiler: 'CLOUD_SANDBOX',
    evaluationMethod: 'conceptual',
    verificationMethod: 'architecture_rubric',
    isSupported: true
  },
  DEVOPS_WORKSPACE: {
    workspaceType: 'DEVOPS_WORKSPACE',
    executionType: 'DEVOPS_PIPELINE',
    questionCategory: 'NON_CODING',
    compiler: 'DEVOPS_PIPELINE',
    evaluationMethod: 'conceptual',
    verificationMethod: 'pipeline_rubric',
    isSupported: true
  },
  AI_ML_WORKSPACE: {
    workspaceType: 'AI_ML_WORKSPACE',
    executionType: 'AI_ML_NOTEBOOK',
    questionCategory: 'CODING',
    compiler: 'python',
    evaluationMethod: 'compiler',
    verificationMethod: 'automated_compiler',
    isSupported: true
  },
  TEXT_ANALYSIS_WORKSPACE: {
    workspaceType: 'TEXT_ANALYSIS_WORKSPACE',
    executionType: 'TEXT_EDITOR',
    questionCategory: 'NON_CODING',
    compiler: 'TEXT_EDITOR',
    evaluationMethod: 'conceptual',
    verificationMethod: 'conceptual_rubric',
    isSupported: true
  },
  CAD_WORKSPACE: {
    workspaceType: 'CAD_WORKSPACE',
    executionType: 'UNSUPPORTED',
    questionCategory: 'NON_CODING',
    compiler: 'UNSUPPORTED',
    evaluationMethod: 'manual_review',
    verificationMethod: 'flagged_unsupported_workspace',
    isSupported: false,
    unsupportedReason: '3D CAD Modeling Workspace (CATIA/SolidWorks/Creo) is not yet implemented.'
  },
  UNSUPPORTED_WORKSPACE: {
    workspaceType: 'UNSUPPORTED_WORKSPACE',
    executionType: 'UNSUPPORTED',
    questionCategory: 'NON_CODING',
    compiler: 'UNSUPPORTED',
    evaluationMethod: 'manual_review',
    verificationMethod: 'flagged_unsupported_workspace',
    isSupported: false,
    unsupportedReason: 'No compatible interactive workspace exists for this subject.'
  }
};

function classifyTaskType(courseProfile, topic = '', questionFormat = 'PRACTICAL') {
  const cat = courseProfile?.subjectCategory || '';
  const fmt = String(questionFormat || '').toUpperCase();
  const text = `${topic} ${cat}`.toLowerCase();

  if (fmt === 'PROJECT_BASED') return 'PROJECT_TASK';
  if (cat === 'Database Management' || /\bmongodb\b|\bsql\b|\bquery\b/.test(text)) return 'DATABASE_QUERY_TASK';
  if (cat === 'UI/UX Design' || cat === 'Graphic Design' || cat === 'Office Applications') {
    return fmt === 'CONCEPTUAL' ? 'THEORY_TASK' : 'NON_CODING_PRACTICAL_TASK';
  }
  if (cat === 'Cloud Computing' || cat === 'DevOps' || cat === 'CAD / 3D Design') {
    return fmt === 'CONCEPTUAL' ? 'THEORY_TASK' : 'SIMULATION_TASK';
  }
  if (cat === 'Data Analytics' || cat === 'Cybersecurity' || cat === 'Business Management' || cat === 'Digital Marketing') {
    return fmt === 'ANALYSIS' || fmt === 'SCENARIO_BASED' ? 'ANALYSIS_TASK' : 'NON_CODING_PRACTICAL_TASK';
  }
  if (fmt === 'CONCEPTUAL' && courseProfile?.learningType !== 'CODING') return 'THEORY_TASK';
  if (courseProfile?.learningType === 'CODING' || courseProfile?.programmingLanguage) {
    return 'CODING_TASK';
  }
  return 'THEORY_TASK';
}

function mapQuestionWorkspace({ courseProfile, topic = '', questionFormat = 'PRACTICAL' }) {
  const taskClassification = classifyTaskType(courseProfile, topic, questionFormat);
  const reqWs = courseProfile?.requiredWorkspace || 'TEXT_ANALYSIS_WORKSPACE';

  // Strict 3-Track Course Separation:
  // - Coding courses keep their compiler/query workspace.
  // - Editing Tool course (FIGMA_DESIGN_WORKSPACE) keeps its visual Design Studio.
  // - All remaining Non-Coding courses map to 4-option MCQ_QUIZ.
  let chosenKey = reqWs;
  if (courseProfile?.learningType !== 'CODING' && !courseProfile?.programmingLanguage) {
    if (reqWs === 'FIGMA_DESIGN_WORKSPACE') {
      chosenKey = 'FIGMA_DESIGN_WORKSPACE';
    } else {
      chosenKey = 'MCQ_QUIZ';
    }
  }

  const def = WORKSPACE_DEFINITIONS[chosenKey] || WORKSPACE_DEFINITIONS.UNSUPPORTED_WORKSPACE;

  return {
    taskClassification,
    workspaceType: def.workspaceType,
    executionType: def.executionType,
    questionCategory: def.questionCategory,
    compiler: def.compiler,
    evaluationMethod: def.evaluationMethod,
    verificationMethod: def.verificationMethod,
    isWorkspaceSupported: def.isSupported,
    unsupportedReason: def.unsupportedReason || ''
  };
}

module.exports = {
  WORKSPACE_DEFINITIONS,
  classifyTaskType,
  mapQuestionWorkspace
};

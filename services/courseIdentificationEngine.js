/**
 * STACK QUEUE — Universal Course Identification & Classification Engine
 * Dynamically inspects course metadata, syllabus text, modules, topics, and learning objectives
 * to classify any existing or future course without hardcoding course names.
 */

const Course = require('../models/Course');
const Module = require('../models/Module');

const SUBJECT_CATALOG = [
  {
    subjectCategory: 'UI/UX Design',
    learningType: 'DESIGN',
    programmingLanguage: null,
    requiredWorkspace: 'FIGMA_DESIGN_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'design_rubric',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION', 'PROJECT_BASED', 'ANALYSIS'],
    practicalRequirements: ['Wireframing', 'Component & Auto Layout', 'Prototyping', 'Design Systems & Accessibility'],
    syllabusPatterns: [
      /\bfigma\b/i, /\bwirefram/i, /\bprototyp/i, /\bauto\s*layout\b/i, /\buser\s*persona/i,
      /\buser\s*research/i, /\bdesign\s*system/i, /\busability\s*testing/i, /\bui\s*\/?\s*ux\b/i,
      /\binformation\s*architecture\b/i, /\btypography\b/i, /\bvector\s*editing\b/i
    ],
    titlePatterns: [/\bui\s*\/?\s*ux\b/i, /\bfigma\b/i, /\buser\s*experience\b/i, /\bproduct\s*design\b/i],
    techKeywords: ['Figma', 'Wireframing', 'Prototyping', 'Design Systems', 'Auto Layout', 'User Research']
  },
  {
    subjectCategory: 'Graphic Design',
    learningType: 'DESIGN',
    programmingLanguage: null,
    requiredWorkspace: 'FIGMA_DESIGN_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'design_rubric',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'REAL_WORLD_APPLICATION', 'PROJECT_BASED', 'ANALYSIS'],
    practicalRequirements: ['Visual Composition', 'Brand Identity', 'Typography & Color', 'Print & Digital Assets'],
    syllabusPatterns: [
      /\bphotoshop\b/i, /\billustrator\b/i, /\bcanva\b/i, /\bindesign\b/i, /\bcoreldraw\b/i,
      /\bbrand\s*identity\b/i, /\bposter\s*design\b/i, /\bcolor\s*theory\b/i, /\bgraphic\s*design\b/i
    ],
    titlePatterns: [/\bgraphic\s*design/i, /\bphotoshop\b/i, /\billustrator\b/i, /\bvisual\s*design/i],
    techKeywords: ['Photoshop', 'Illustrator', 'Canva', 'Typography', 'Color Theory']
  },
  {
    subjectCategory: 'CAD / 3D Design',
    learningType: 'SIMULATION',
    programmingLanguage: null,
    requiredWorkspace: 'CAD_WORKSPACE',
    workspaceSupported: false,
    unsupportedWorkspaceReason: 'Interactive 3D CAD modeling workspace (CATIA/SolidWorks/Creo) requires specialized CAD viewer integration.',
    evaluationMethod: 'manual_review',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'PROBLEM_SOLVING', 'PROJECT_BASED', 'ANALYSIS'],
    practicalRequirements: ['2D Sketching', '3D Part Modeling', 'Assembly Constraints', 'Engineering Drafting'],
    syllabusPatterns: [
      /\bcatia\b/i, /\bsolidworks\b/i, /\bcreo\b/i, /\bautocad\b/i, /\bfusion\s*360\b/i,
      /\b3d\s*modeling\b/i, /\bparametric\s*sketch/i, /\bassembly\s*constraints\b/i, /\bextrude\b/i
    ],
    titlePatterns: [/\bcatia\b/i, /\bsolidworks\b/i, /\bcreo\b/i, /\bautocad\b/i, /\bcad\b/i, /\b3d\s*design\b/i],
    techKeywords: ['CATIA', 'SolidWorks', 'Creo', 'AutoCAD', '3D Modeling']
  },
  {
    subjectCategory: 'Database Management',
    learningType: 'DATABASE',
    programmingLanguage: 'SQL / NoSQL',
    requiredWorkspace: 'SQL_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'query_execution',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'PROBLEM_SOLVING', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION', 'TROUBLESHOOTING'],
    practicalRequirements: ['Schema Modeling', 'CRUD Queries', 'Aggregation & Joins', 'Indexing & Optimization'],
    syllabusPatterns: [
      /\bmongodb\b/i, /\bnosql\b/i, /\bpostgresql\b/i, /\bmysql\b/i, /\bsqlite\b/i, /\bsql\b/i,
      /\baggregation\s*pipeline\b/i, /\bnormalization\b/i, /\bprimary\s*key\b/i, /\bforeign\s*key\b/i, /\bcollection\b/i
    ],
    titlePatterns: [/\bmongodb\b/i, /\bsql\b/i, /\bmysql\b/i, /\bpostgres\b/i, /\bdatabase\b/i, /\bdbms\b/i],
    techKeywords: ['MongoDB', 'SQL', 'MySQL', 'PostgreSQL', 'NoSQL', 'Database Design']
  },
  {
    subjectCategory: 'Office Applications',
    learningType: 'PRACTICAL',
    programmingLanguage: null,
    requiredWorkspace: 'SPREADSHEET_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'formula_rubric',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION', 'ANALYSIS'],
    practicalRequirements: ['Formulas & Functions', 'Pivot Tables & Charts', 'Slide Deck Structure', 'Data Formatting'],
    syllabusPatterns: [
      /\bexcel\b/i, /\bspreadsheet\b/i, /\bvlookup\b/i, /\bxlookup\b/i, /\bpivot\s*table/i,
      /\bpowerpoint\b/i, /\bpresentation\b/i, /\bms\s*word\b/i, /\bgoogle\s*sheets\b/i, /\bms\s*office\b/i
    ],
    titlePatterns: [/\bexcel\b/i, /\bpowerpoint\b/i, /\bms\s*office\b/i, /\boffice\b/i, /\bspreadsheet\b/i],
    techKeywords: ['Microsoft Excel', 'PowerPoint', 'Microsoft Word', 'Google Sheets', 'Formulas & Pivot Tables']
  },
  {
    subjectCategory: 'Digital Marketing',
    learningType: 'ANALYSIS',
    programmingLanguage: null,
    requiredWorkspace: 'MARKETING_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'conceptual',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION', 'ANALYSIS', 'PROJECT_BASED'],
    practicalRequirements: ['SEO & Keyword Strategy', 'Ad Campaign Planning', 'Conversion Funnel Analysis', 'Content & Social Strategy'],
    syllabusPatterns: [
      /\bseo\b/i, /\bsem\b/i, /\bgoogle\s*ads\b/i, /\bmeta\s*ads\b/i, /\bsocial\s*media\s*marketing\b/i,
      /\bemail\s*marketing\b/i, /\bconversion\s*rate\b/i, /\bkeyword\s*research\b/i, /\bcontent\s*marketing\b/i
    ],
    titlePatterns: [/\bdigital\s*marketing\b/i, /\bseo\b/i, /\bsocial\s*media\b/i, /\bperformance\s*marketing\b/i],
    techKeywords: ['SEO', 'Google Ads', 'Meta Ads', 'Google Analytics', 'Content Marketing']
  },
  {
    subjectCategory: 'Software Testing',
    learningType: 'HYBRID',
    programmingLanguage: 'Java / Python',
    requiredWorkspace: 'QA_TESTING_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'conceptual',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'PROBLEM_SOLVING', 'TROUBLESHOOTING', 'PROJECT_BASED'],
    practicalRequirements: ['Test Case Authoring', 'Bug Lifecycle Reporting', 'Boundary Value & Equivalence Testing', 'Automation Scripts'],
    syllabusPatterns: [
      /\bmanual\s*testing\b/i, /\bselenium\b/i, /\bplaywright\b/i, /\bcypress\b/i, /\btest\s*case\b/i,
      /\bbug\s*report/i, /\bregression\s*testing\b/i, /\btestng\b/i, /\bjunit\b/i, /\bqa\b/i
    ],
    titlePatterns: [/\btesting\b/i, /\bselenium\b/i, /\bqa\b/i, /\bautomation\s*testing\b/i, /\bmanual\s*testing\b/i],
    techKeywords: ['Manual Testing', 'Selenium', 'TestNG', 'JUnit', 'Playwright', 'Bug Tracking']
  },
  {
    subjectCategory: 'Machine Learning',
    learningType: 'CODING',
    programmingLanguage: 'Python',
    requiredWorkspace: 'AI_ML_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'compiler',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'PROBLEM_SOLVING', 'ANALYSIS', 'REAL_WORLD_APPLICATION', 'PROJECT_BASED'],
    practicalRequirements: ['Data Preprocessing', 'Model Training & Evaluation', 'Feature Engineering', 'Cross-Validation'],
    syllabusPatterns: [
      /\bmachine\s*learning\b/i, /\bscikit-?learn\b/i, /\bregression\b/i, /\bclassification\b/i,
      /\bclustering\b/i, /\brandom\s*forest\b/i, /\bgradient\s*boosting\b/i, /\bfeature\s*engineering\b/i
    ],
    titlePatterns: [/\bmachine\s*learning\b/i, /\bml\b/i],
    techKeywords: ['Python', 'Scikit-Learn', 'Pandas', 'NumPy', 'Supervised Learning']
  },
  {
    subjectCategory: 'Artificial Intelligence',
    learningType: 'CODING',
    programmingLanguage: 'Python',
    requiredWorkspace: 'AI_ML_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'compiler',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'PROBLEM_SOLVING', 'ANALYSIS', 'REAL_WORLD_APPLICATION', 'PROJECT_BASED'],
    practicalRequirements: ['Neural Networks', 'NLP / Vision Pipelines', 'Prompt & Agent Workflows', 'Model Evaluation'],
    syllabusPatterns: [
      /\bartificial\s*intelligence\b/i, /\bdeep\s*learning\b/i, /\bneural\s*network/i, /\btensorflow\b/i,
      /\bpytorch\b/i, /\bnlp\b/i, /\bllm\b/i, /\bgenerative\s*ai\b/i, /\bcomputer\s*vision\b/i
    ],
    titlePatterns: [/\bartificial\s*intelligence\b/i, /\bdeep\s*learning\b/i, /\bgenerative\s*ai\b/i, /\bagentic\s*ai\b/i, /\bllm\b/i, /\brag\b/i, /\bai\b/i],
    techKeywords: ['Python', 'PyTorch', 'TensorFlow', 'NLP', 'Neural Networks']
  },
  {
    subjectCategory: 'Business Intelligence',
    learningType: 'ANALYSIS',
    programmingLanguage: null,
    requiredWorkspace: 'MCQ_QUIZ',
    workspaceSupported: true,
    evaluationMethod: 'mcq',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'ANALYSIS', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION'],
    practicalRequirements: ['DAX & Calculations', 'Data Modeling', 'Interactive Dashboards', 'KPI Reporting'],
    syllabusPatterns: [
      /\bpower\s*bi\b/i, /\btableau\b/i, /\bdax\b/i, /\bpower\s*query\b/i, /\bbusiness\s*analytics\b/i,
      /\bpredictive\s*analytics\b/i, /\bbusiness\s*intelligence\b/i
    ],
    titlePatterns: [/\bpower\s*bi\b/i, /\btableau\b/i, /\bbusiness\s*analytics\b/i, /\bpredictive\s*analytics\b/i],
    techKeywords: ['Power BI', 'Tableau', 'DAX', 'Business Analytics', 'KPI Dashboards']
  },
  {
    subjectCategory: 'Data Analytics',
    learningType: 'ANALYSIS',
    programmingLanguage: 'Python / SQL',
    requiredWorkspace: 'PYTHON_COMPILER',
    workspaceSupported: true,
    evaluationMethod: 'compiler',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'PROBLEM_SOLVING', 'ANALYSIS', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION'],
    practicalRequirements: ['Data Cleaning', 'Exploratory Data Analysis', 'SQL Aggregation', 'KPI Dashboards'],
    syllabusPatterns: [
      /\bdata\s*analytics\b/i, /\bdata\s*science\b/i, /\bpandas\b/i, /\bnumpy\b/i,
      /\bmatplotlib\b/i, /\bexploratory\s*data\b/i, /\bstatistics\b/i
    ],
    titlePatterns: [/\bdata\s*analytics\b/i, /\bdata\s*science\b/i],
    techKeywords: ['Python', 'Pandas', 'SQL', 'Statistics']
  },
  {
    subjectCategory: 'DevOps',
    learningType: 'SIMULATION',
    programmingLanguage: 'Bash / YAML',
    requiredWorkspace: 'DEVOPS_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'conceptual',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'TROUBLESHOOTING', 'REAL_WORLD_APPLICATION', 'PROJECT_BASED'],
    practicalRequirements: ['CI/CD Pipelines', 'Containerization (Docker)', 'Kubernetes Orchestration', 'Infrastructure as Code'],
    syllabusPatterns: [
      /\bci\s*\/?\s*cd\b/i, /\bdocker\b/i, /\bkubernetes\b/i, /\bjenkins\b/i, /\bterraform\b/i,
      /\bansible\b/i, /\bgithub\s*actions\b/i, /\bdevops\b/i, /\bcontainer/i
    ],
    titlePatterns: [/\bdevops\b/i, /\bdocker\b/i, /\bkubernetes\b/i, /\bci\s*\/?\s*cd\b/i],
    techKeywords: ['Docker', 'Kubernetes', 'Jenkins', 'Terraform', 'GitHub Actions', 'Linux']
  },
  {
    subjectCategory: 'Cloud Computing',
    learningType: 'SIMULATION',
    programmingLanguage: null,
    requiredWorkspace: 'CLOUD_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'conceptual',
    supportedQuestionTypes: ['CONCEPTUAL', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION', 'ANALYSIS', 'TROUBLESHOOTING'],
    practicalRequirements: ['IAM & VPC Architecture', 'Compute & Serverless', 'Cloud Storage & Scaling', 'Cost & Security Governance'],
    syllabusPatterns: [
      /\baws\b/i, /\bazure\b/i, /\bgcp\b/i, /\bgoogle\s*cloud\b/i, /\bcloud\s*computing\b/i,
      /\bec2\b/i, /\bs3\b/i, /\blambda\b/i, /\biam\b/i, /\bvpc\b/i
    ],
    titlePatterns: [/\bcloud\b/i, /\baws\b/i, /\bazure\b/i, /\bgcp\b/i],
    techKeywords: ['AWS', 'Azure', 'GCP', 'IAM', 'Serverless', 'Cloud Architecture']
  },
  {
    subjectCategory: 'Cybersecurity',
    learningType: 'ANALYSIS',
    programmingLanguage: null,
    requiredWorkspace: 'TEXT_ANALYSIS_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'conceptual',
    supportedQuestionTypes: ['CONCEPTUAL', 'SCENARIO_BASED', 'ANALYSIS', 'TROUBLESHOOTING', 'REAL_WORLD_APPLICATION'],
    practicalRequirements: ['Threat Modeling', 'OWASP Vulnerability Analysis', 'Authentication & Encryption', 'Incident Response'],
    syllabusPatterns: [
      /\bcyber\s*security\b/i, /\bowasp\b/i, /\bpenetration\s*testing\b/i, /\bethical\s*hacking\b/i,
      /\bxss\b/i, /\bsql\s*injection\b/i, /\bvulnerability\b/i, /\bencryption\b/i, /\bfirewall\b/i
    ],
    titlePatterns: [/\bcyber\s*security\b/i, /\bethical\s*hacking\b/i, /\bsecurity\b/i, /\binfosec\b/i],
    techKeywords: ['OWASP', 'Network Security', 'Cryptography', 'Vulnerability Assessment']
  },
  {
    subjectCategory: 'Networking',
    learningType: 'ANALYSIS',
    programmingLanguage: null,
    requiredWorkspace: 'DIAGRAM_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'conceptual',
    supportedQuestionTypes: ['CONCEPTUAL', 'PROBLEM_SOLVING', 'SCENARIO_BASED', 'TROUBLESHOOTING', 'ANALYSIS'],
    practicalRequirements: ['IP Subnetting', 'OSI & TCP/IP Layers', 'Routing & Switching', 'DNS/DHCP Diagnostics'],
    syllabusPatterns: [
      /\bosi\s*model\b/i, /\btcp\s*\/?\s*ip\b/i, /\bsubnetting\b/i, /\brouting\b/i, /\bvlan\b/i,
      /\bdhcp\b/i, /\bdns\b/i, /\bnetwork\s*topology\b/i, /\bccna\b/i
    ],
    titlePatterns: [/\bnetworking\b/i, /\bccna\b/i, /\bcomputer\s*networks\b/i],
    techKeywords: ['TCP/IP', 'OSI Model', 'Subnetting', 'Routing & Switching', 'DNS']
  },
  {
    subjectCategory: 'Mobile Development',
    learningType: 'CODING',
    programmingLanguage: 'Dart / Kotlin / Swift',
    requiredWorkspace: 'JS_COMPILER',
    workspaceSupported: true,
    evaluationMethod: 'compiler',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'PROBLEM_SOLVING', 'REAL_WORLD_APPLICATION', 'PROJECT_BASED'],
    practicalRequirements: ['Mobile UI Layouts', 'Navigation & State', 'REST API Integration', 'Local Storage'],
    syllabusPatterns: [
      /\bflutter\b/i, /\breact\s*native\b/i, /\bandroid\b/i, /\bkotlin\b/i, /\bswift\b/i, /\bios\s*app\b/i
    ],
    titlePatterns: [/\bflutter\b/i, /\breact\s*native\b/i, /\bandroid\b/i, /\bmobile\b/i, /\bios\b/i],
    techKeywords: ['Flutter', 'React Native', 'Android', 'Kotlin', 'Swift']
  },
  {
    subjectCategory: 'Web Development',
    learningType: 'CODING',
    programmingLanguage: 'JavaScript',
    requiredWorkspace: 'JS_COMPILER',
    workspaceSupported: true,
    evaluationMethod: 'compiler',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'PROBLEM_SOLVING', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION', 'PROJECT_BASED', 'TROUBLESHOOTING'],
    practicalRequirements: ['HTML/CSS Layouts', 'DOM & Async JS', 'Frontend Components', 'REST APIs & Auth'],
    syllabusPatterns: [
      /\bhtml\b/i, /\bcss\b/i, /\bjavascript\b/i, /\breact\b/i, /\bangular\b/i, /\bnode\.?js\b/i,
      /\bexpress\b/i, /\bfull\s*stack\b/i, /\bmern\b/i, /\bfrontend\b/i, /\bbackend\b/i
    ],
    titlePatterns: [/\bweb\s*dev/i, /\bmern\b/i, /\bfull\s*stack\b/i, /\breact\b/i, /\bangular\b/i, /\bnode\b/i, /\bhtml\b/i, /\bjavascript\b/i],
    techKeywords: ['HTML5', 'CSS3', 'JavaScript', 'React', 'Node.js', 'Express']
  },
  {
    subjectCategory: 'Programming',
    learningType: 'CODING',
    programmingLanguage: 'Java / Python / C / C++',
    requiredWorkspace: 'PYTHON_COMPILER',
    workspaceSupported: true,
    evaluationMethod: 'compiler',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'PROBLEM_SOLVING', 'REAL_WORLD_APPLICATION', 'TROUBLESHOOTING'],
    practicalRequirements: ['Control Flow & Functions', 'Data Structures & OOP', 'Algorithmic Problem Solving', 'Error Handling'],
    syllabusPatterns: [
      /\bjava\b/i, /\bpython\b/i, /\bc\+\+\b/i, /\bcpp\b/i, /\bjvm\b/i, /\boop\b/i,
      /\bpointers\b/i, /\barrays\b/i, /\blinked\s*list/i, /\brecursion\b/i, /\bdata\s*structures\b/i
    ],
    titlePatterns: [/\bjava\b/i, /\bpython\b/i, /\bc\+\+\b/i, /\bcpp\b/i, /\bc\s*programming\b/i, /\bdsa\b/i],
    techKeywords: ['Java', 'Python', 'C', 'C++', 'OOP', 'Data Structures']
  },
  {
    subjectCategory: 'Business Management',
    learningType: 'ANALYSIS',
    programmingLanguage: null,
    requiredWorkspace: 'TEXT_ANALYSIS_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'conceptual',
    supportedQuestionTypes: ['CONCEPTUAL', 'SCENARIO_BASED', 'ANALYSIS', 'REAL_WORLD_APPLICATION', 'PROJECT_BASED'],
    practicalRequirements: ['SWOT & Market Analysis', 'KPI & Financial Planning', 'Stakeholder Management', 'Case Study Decisions'],
    syllabusPatterns: [
      /\bbusiness\s*management\b/i, /\bswot\b/i, /\bstakeholder\b/i, /\bproject\s*management\b/i,
      /\bagile\b/i, /\bscrum\b/i, /\boperations\s*management\b/i, /\bleadership\b/i
    ],
    titlePatterns: [/\bbusiness\b/i, /\bmanagement\b/i, /\bmba\b/i, /\bproject\s*management\b/i],
    techKeywords: ['Agile', 'Scrum', 'Business Strategy', 'Operations', 'KPI Analysis']
  },
  {
    subjectCategory: 'RPA & Intelligent Automation',
    learningType: 'SIMULATION',
    programmingLanguage: null,
    requiredWorkspace: 'MCQ_QUIZ',
    workspaceSupported: true,
    evaluationMethod: 'mcq',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION'],
    practicalRequirements: ['Workflow Automation', 'Selectors & UI Automation', 'Orchestrator Queues', 'Exception Handling'],
    syllabusPatterns: [/\buipath\b/i, /\bpower\s*automate\b/i, /\bautomation\s*anywhere\b/i, /\bblue\s*prism\b/i, /\brpa\b/i, /\bintelligent\s*process\s*automation\b/i],
    titlePatterns: [/\buipath\b/i, /\bpower\s*automate\b/i, /\bautomation\s*anywhere\b/i, /\bblue\s*prism\b/i, /\brpa\b/i, /\bipa\b/i],
    techKeywords: ['UiPath', 'Power Automate', 'Automation Anywhere', 'Blue Prism', 'RPA']
  },
  {
    subjectCategory: 'Data Engineering & Big Data',
    learningType: 'ANALYSIS',
    programmingLanguage: null,
    requiredWorkspace: 'MCQ_QUIZ',
    workspaceSupported: true,
    evaluationMethod: 'mcq',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'ANALYSIS'],
    practicalRequirements: ['Lakehouse Architecture', 'Streaming Pipelines', 'ETL & Partitioning', 'Distributed Processing'],
    syllabusPatterns: [/\bdatabricks\b/i, /\bsnowflake\b/i, /\bapache\s*spark\b/i, /\bapache\s*kafka\b/i, /\bdata\s*engineering\b/i, /\bbig\s*data\b/i],
    titlePatterns: [/\bdatabricks\b/i, /\bsnowflake\b/i, /\bspark\b/i, /\bkafka\b/i, /\bdata\s*engineering\b/i],
    techKeywords: ['Databricks', 'Snowflake', 'Apache Spark', 'Apache Kafka', 'Data Engineering']
  },
  {
    subjectCategory: 'Enterprise Software & ERP',
    learningType: 'THEORY_AND_PRACTICE',
    programmingLanguage: null,
    requiredWorkspace: 'MCQ_QUIZ',
    workspaceSupported: true,
    evaluationMethod: 'mcq',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION'],
    practicalRequirements: ['ERP Modules', 'CRM Workflows', 'ITSM & Ticketing', 'Enterprise Integration'],
    syllabusPatterns: [/\bsap\b/i, /\bsalesforce\b/i, /\bservicenow\b/i, /\bdynamics\s*365\b/i, /\boracle\s*erp\b/i, /\berp\b/i],
    titlePatterns: [/\bsap\b/i, /\bsalesforce\b/i, /\bservicenow\b/i, /\bdynamics\s*365\b/i, /\boracle\s*erp\b/i],
    techKeywords: ['SAP S/4HANA', 'Salesforce CRM', 'ServiceNow', 'Dynamics 365', 'Oracle ERP']
  },
  {
    subjectCategory: 'Emerging Technologies',
    learningType: 'THEORY_AND_PRACTICE',
    programmingLanguage: null,
    requiredWorkspace: 'MCQ_QUIZ',
    workspaceSupported: true,
    evaluationMethod: 'mcq',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION'],
    practicalRequirements: ['IoT Protocols', 'Smart Contracts', 'Edge Architecture', 'Digital Twins & Robotics'],
    syllabusPatterns: [/\biot\b/i, /\binternet\s*of\s*things\b/i, /\bblockchain\b/i, /\bedge\s*computing\b/i, /\brobotics\b/i, /\bdigital\s*twin\b/i],
    titlePatterns: [/\biot\b/i, /\binternet\s*of\s*things\b/i, /\bblockchain\b/i, /\bedge\s*computing\b/i, /\brobotics\b/i, /\bdigital\s*twin\b/i],
    techKeywords: ['IoT', 'Blockchain', 'Edge Computing', 'Robotics', 'Digital Twin']
  },
  {
    subjectCategory: 'IT Management & Enterprise Operations',
    learningType: 'THEORY_AND_PRACTICE',
    programmingLanguage: null,
    requiredWorkspace: 'MCQ_QUIZ',
    workspaceSupported: true,
    evaluationMethod: 'mcq',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'ANALYSIS'],
    practicalRequirements: ['Service Management', 'Agile Delivery', 'Stakeholder Analysis', 'Enterprise Architecture'],
    syllabusPatterns: [/\bitil\b/i, /\bproject\s*management\b/i, /\bbusiness\s*analysis\b/i, /\benterprise\s*architecture\b/i, /\bagile\b/i, /\bscrum\b/i],
    titlePatterns: [/\bitil\b/i, /\bagile\b/i, /\bscrum\b/i, /\bproject\s*management\b/i, /\bbusiness\s*analysis\b/i, /\benterprise\s*architecture\b/i],
    techKeywords: ['ITIL 4', 'Agile & Scrum', 'Project Management', 'Business Analysis', 'Enterprise Architecture']
  },
  {
    subjectCategory: 'Communication Skills',
    learningType: 'THEORY_AND_PRACTICE',
    programmingLanguage: null,
    requiredWorkspace: 'TEXT_ANALYSIS_WORKSPACE',
    workspaceSupported: true,
    evaluationMethod: 'conceptual',
    supportedQuestionTypes: ['CONCEPTUAL', 'PRACTICAL', 'SCENARIO_BASED', 'REAL_WORLD_APPLICATION'],
    practicalRequirements: ['Business Writing', 'Presentation Delivery', 'Active Listening', 'Interview Communication'],
    syllabusPatterns: [
      /\bcommunication\b/i, /\bpublic\s*speaking\b/i, /\bsoft\s*skills\b/i, /\bbusiness\s*writing\b/i,
      /\bemail\s*etiquette\b/i, /\binterpersonal\b/i
    ],
    titlePatterns: [/\bcommunication\b/i, /\bsoft\s*skills\b/i, /\benglish\b/i, /\bspoken\b/i],
    techKeywords: ['Business Communication', 'Presentation Skills', 'Professional Writing']
  }
];

function detectProgrammingLanguage(corpus) {
  const s = String(corpus || '').toLowerCase();
  if (/\bfigma\b|\bui\s*\/?\s*ux\b|\bphotoshop\b|\bcanva\b|\bexcel\b|\bpowerpoint\b|\bdigital\s*marketing\b/.test(s)) {
    return null;
  }
  if (/\bpython\b|\bpandas\b|\bnumpy\b|\bdjango\b|\bflask\b/.test(s)) return 'Python';
  if (/\bjava\b(?!script)|\bjvm\b|\bspring\b|\bjdbc\b/.test(s)) return 'Java';
  if (/\bc\+\+\b|\bcpp\b|\bstd::\b/.test(s)) return 'C++';
  if (/\bc\s*programming\b|\bprintf\b|\bmalloc\b|\bpointers\b/.test(s)) return 'C';
  if (/\bmongodb\b|\bmongoose\b|\bnosql\b/.test(s)) return 'MongoDB Query';
  if (/\bsql\b|\bmysql\b|\bpostgresql\b|\bsqlite\b/.test(s)) return 'SQL';
  if (/\bjavascript\b|\btypescript\b|\breact\b|\bnode\b|\bangular\b|\bhtml\b|\bcss\b/.test(s)) return 'JavaScript';
  return null;
}

function resolveWorkspaceForCategory(entry, lang, syllabusCorpus) {
  if (!entry) return { requiredWorkspace: 'UNSUPPORTED_WORKSPACE', workspaceSupported: false };

  // Specialize Database Management between MongoDB and SQL
  if (entry.subjectCategory === 'Database Management') {
    if (/\bmongodb\b|\bnosql\b|\bmongoose\b/i.test(syllabusCorpus)) {
      return { requiredWorkspace: 'MONGODB_WORKSPACE', workspaceSupported: true };
    }
    return { requiredWorkspace: 'SQL_WORKSPACE', workspaceSupported: true };
  }

  // Specialize Office Applications between Excel and PowerPoint
  if (entry.subjectCategory === 'Office Applications') {
    if (/\bpowerpoint\b|\bslide\b|\bpresentation\b/i.test(syllabusCorpus) && !/\bexcel\b|\bspreadsheet\b/i.test(syllabusCorpus)) {
      return { requiredWorkspace: 'PRESENTATION_WORKSPACE', workspaceSupported: true };
    }
    return { requiredWorkspace: 'SPREADSHEET_WORKSPACE', workspaceSupported: true };
  }

  // Specialize Programming compiler by actual language
  if (entry.subjectCategory === 'Programming') {
    if (lang === 'Java') return { requiredWorkspace: 'JAVA_COMPILER', workspaceSupported: true };
    if (lang === 'Python') return { requiredWorkspace: 'PYTHON_COMPILER', workspaceSupported: true };
    if (lang === 'C++') return { requiredWorkspace: 'CPP_COMPILER', workspaceSupported: true };
    if (lang === 'C') return { requiredWorkspace: 'C_COMPILER', workspaceSupported: true };
    if (lang === 'JavaScript') return { requiredWorkspace: 'JS_COMPILER', workspaceSupported: true };
  }

  return {
    requiredWorkspace: entry.requiredWorkspace,
    workspaceSupported: entry.workspaceSupported !== false,
    unsupportedWorkspaceReason: entry.unsupportedWorkspaceReason || ''
  };
}

function extractTechnologies(corpus, entry) {
  const found = new Set();
  const text = String(corpus || '');
  const allCandidates = [
    ...(entry?.techKeywords || []),
    'Java', 'Python', 'C', 'C++', 'JavaScript', 'TypeScript', 'React', 'Angular', 'Node.js', 'Express',
    'MongoDB', 'MySQL', 'PostgreSQL', 'SQLite', 'HTML5', 'CSS3', 'Figma', 'Adobe XD', 'Photoshop',
    'Illustrator', 'Excel', 'PowerPoint', 'Docker', 'Kubernetes', 'Jenkins', 'AWS', 'Azure', 'GCP',
    'Selenium', 'Playwright', 'Scikit-Learn', 'TensorFlow', 'PyTorch', 'Pandas', 'Power BI', 'Tableau',
    'CATIA', 'SolidWorks', 'Creo', 'AutoCAD'
  ];
  for (const kw of allCandidates) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(text)) {
      found.add(kw);
    }
  }
  if (found.size === 0 && entry?.techKeywords?.length) {
    entry.techKeywords.slice(0, 3).forEach(k => found.add(k));
  }
  return Array.from(found);
}

function extractLearningObjectives(course, modules = []) {
  const objectives = [];
  for (const m of modules.slice(0, 8)) {
    if (m?.title) {
      objectives.push(`Master ${m.title}${Array.isArray(m.topics) && m.topics.length ? ` (${m.topics.slice(0, 2).join(', ')})` : ''}`);
    }
  }
  if (objectives.length === 0 && course?.description) {
    objectives.push(String(course.description).slice(0, 180));
  }
  return objectives;
}

/**
 * Classifies a course dynamically from its syllabus, modules, description, and title.
 */
function identifyCourse(course, modules = []) {
  const moduleText = (modules || [])
    .map(m => `${m.title || ''} ${(m.topics || []).join(' ')} ${m.description || ''}`)
    .join(' ');
  const syllabusCorpus = `${moduleText} ${course?.syllabusText || ''} ${course?.description || ''}`.trim();
  const titleText = `${course?.title || ''} ${course?.category || ''}`.trim();
  const combinedCorpus = `${syllabusCorpus} ${titleText}`.trim();

  let bestEntry = null;
  let bestScore = 0;
  let secondScore = 0;

  for (const entry of SUBJECT_CATALOG) {
    let score = 0;
    // Syllabus & modules carry primary weight (never title keywords alone)
    for (const rx of entry.syllabusPatterns) {
      if (rx.test(syllabusCorpus)) score += 18;
    }
    // Title / category provides supporting signal
    for (const rx of entry.titlePatterns) {
      if (rx.test(titleText)) score += 12;
    }

    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      bestEntry = entry;
    } else if (score > secondScore) {
      secondScore = score;
    }
  }

  // Confidence calculation (0-100)
  const margin = bestScore - secondScore;
  const confidence = bestEntry ? Math.min(100, Math.round(bestScore * 1.4 + margin * 0.5)) : 0;
  const needsReview = !bestEntry || confidence < 30;

  const lang = detectProgrammingLanguage(combinedCorpus);
  const ws = resolveWorkspaceForCategory(bestEntry, lang, combinedCorpus);
  const technologies = extractTechnologies(combinedCorpus, bestEntry);
  const learningObjectives = extractLearningObjectives(course, modules);

  return {
    courseId: course?._id ? String(course._id) : null,
    courseTitle: course?.title || '',
    courseDomain: bestEntry && !needsReview ? bestEntry.subjectCategory : (course?.domain || 'Unclassified'),
    subjectCategory: needsReview ? 'Needs Admin Review' : bestEntry.subjectCategory,
    technologies,
    programmingLanguage: lang || bestEntry?.programmingLanguage || null,
    learningObjectives,
    courseLevel: course?.level || 'Intermediate',
    learningType: bestEntry?.learningType || 'THEORY_AND_PRACTICE',
    practicalRequirements: bestEntry?.practicalRequirements || ['Concept Mastery', 'Applied Practice'],
    supportedQuestionTypes: bestEntry?.supportedQuestionTypes || ['CONCEPTUAL', 'SCENARIO_BASED', 'ANALYSIS'],
    requiredWorkspace: ws.requiredWorkspace,
    evaluationMethod: bestEntry?.evaluationMethod || 'conceptual',
    classificationConfidence: confidence,
    classificationStatus: needsReview ? 'needs_review' : 'classified',
    classificationReason: needsReview
      ? 'Insufficient syllabus or objective signals to classify confidently; flagged for admin review.'
      : `Classified as ${bestEntry.subjectCategory} (confidence ${confidence}%) from syllabus modules & course objectives.`,
    workspaceSupported: ws.workspaceSupported,
    unsupportedWorkspaceReason: ws.unsupportedWorkspaceReason || ''
  };
}

/**
 * Identifies a course from MongoDB and persists its `courseProfile` cleanly.
 */
async function identifyAndPersistCourse(courseId) {
  const course = await Course.findById(courseId);
  if (!course) return null;

  const modules = await Module.find({ courseId: course._id }).sort({ order: 1 }).lean();
  const profile = identifyCourse(course, modules);

  course.courseProfile = {
    subjectCategory: profile.subjectCategory,
    technologies: profile.technologies,
    programmingLanguage: profile.programmingLanguage,
    learningObjectives: profile.learningObjectives,
    learningType: profile.learningType,
    practicalRequirements: profile.practicalRequirements,
    supportedQuestionTypes: profile.supportedQuestionTypes,
    requiredWorkspace: profile.requiredWorkspace,
    evaluationMethod: profile.evaluationMethod,
    classificationConfidence: profile.classificationConfidence,
    classificationStatus: profile.classificationStatus,
    classificationReason: profile.classificationReason,
    workspaceSupported: profile.workspaceSupported,
    unsupportedWorkspaceReason: profile.unsupportedWorkspaceReason,
    identifiedAt: new Date()
  };

  // Correct stale/mismatched course.domain if high confidence
  if (profile.classificationStatus === 'classified' && profile.classificationConfidence >= 50) {
    course.domain = profile.subjectCategory;
  }

  await course.save();
  return profile;
}

module.exports = {
  SUBJECT_CATALOG,
  identifyCourse,
  identifyAndPersistCourse,
  detectProgrammingLanguage
};

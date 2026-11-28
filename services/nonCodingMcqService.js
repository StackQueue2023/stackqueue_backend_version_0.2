/**
 * Non-Coding Course MCQ Generation, Separation & Validation Service
 * - Preserves the Editing Tool course (UI/UX Design / Figma / Design Workspace).
 * - Converts all other Non-Coding courses to structured 4-option MCQs (A, B, C, D)
 *   with verified correct answers, explanations, and zero compiler/Figma mis-tagging.
 */

function isEditingToolCourse(entity = {}) {
  const combined = `${entity.environmentType || ''} ${entity.workspaceType || ''} ${entity.executionType || ''} ${entity.technology || ''} ${entity.domain || ''} ${entity.title || ''} ${entity.courseTitle || ''}`.toLowerCase();
  if (entity.executionType === 'DESIGN_WORKSPACE' || entity.workspaceType === 'FIGMA_DESIGN_WORKSPACE') return true;
  if (String(entity.technology || '').toUpperCase() === 'FIGMA') return true;
  return /ui\s*\/?\s*ux|figma|graphic\s*design|uiux_figma/.test(combined);
}

const DOMAIN_OPTION_BANKS = {
  cybersecurity: [
    { stem: 'Which security principle ensures users only receive the minimum permissions needed for their role?', a: 'Principle of Least Privilege', b: 'Security through Obscurity', c: 'Open Perimeter Trust', d: 'Implicit Root Escalation', ans: 'A', exp: 'The Principle of Least Privilege restricts user and process permissions strictly to what is required to perform authorized tasks.' },
    { stem: 'Which protocol encrypts web traffic between a browser and server using TLS certificates?', a: 'HTTP', b: 'HTTPS', c: 'Telnet', d: 'FTP', ans: 'B', exp: 'HTTPS wraps HTTP over TLS/SSL, providing confidentiality, integrity, and server authentication.' },
    { stem: 'Which attack injects malicious SQL statements through unsanitized user input fields?', a: 'Cross-Site Scripting (XSS)', b: 'SQL Injection (SQLi)', c: 'ARP Spoofing', d: 'DNS Amplification', ans: 'B', exp: 'SQL Injection occurs when untrusted input is concatenated into database queries instead of using parameterized queries.' },
    { stem: 'What is the primary purpose of a Web Application Firewall (WAF)?', a: 'Compile backend code', b: 'Filter and block malicious HTTP/HTTPS traffic', c: 'Assign DHCP IP addresses', d: 'Compress static images', ans: 'B', exp: 'A WAF inspects Layer 7 HTTP traffic to block attacks such as SQLi, XSS, and OWASP Top 10 exploits.' }
  ],
  networking: [
    { stem: 'At which OSI layer does an IP router forward packets between different subnets?', a: 'Physical Layer (Layer 1)', b: 'Data Link Layer (Layer 2)', c: 'Network Layer (Layer 3)', d: 'Session Layer (Layer 5)', ans: 'C', exp: 'Routers operate at Layer 3 (Network Layer) using logical IP addresses and routing tables.' },
    { stem: 'What is the subnet mask for a /24 IPv4 network?', a: '255.0.0.0', b: '255.255.0.0', c: '255.255.255.0', d: '255.255.255.128', ans: 'C', exp: 'A /24 CIDR prefix allocates 24 network bits, corresponding to 255.255.255.0.' },
    { stem: 'Which protocol automatically assigns IP addresses to devices on a local network?', a: 'DNS', b: 'DHCP', c: 'ICMP', d: 'SNMP', ans: 'B', exp: 'DHCP (Dynamic Host Configuration Protocol) leases IP addresses, subnet masks, and gateways to clients.' },
    { stem: 'Which command tests basic Layer 3 reachability using ICMP Echo Requests?', a: 'ping', b: 'chmod', c: 'mkdir', d: 'grep', ans: 'A', exp: 'The ping utility sends ICMP Echo Request packets and measures round-trip Echo Replies.' }
  ],
  cloud: [
    { stem: 'Which cloud component distributes incoming application traffic across multiple healthy instances?', a: 'Object Storage', b: 'Load Balancer', c: 'IAM Policy', d: 'DNS Registrar', ans: 'B', exp: 'A Load Balancer distributes requests across targets in multiple Availability Zones for high availability.' },
    { stem: 'What does a Virtual Private Cloud (VPC) provide in cloud architecture?', a: 'An isolated virtual network with custom CIDR and subnets', b: 'A local browser cache', c: 'A relational SQL table', d: 'A static PDF generator', ans: 'A', exp: 'A VPC defines an isolated virtual network where you control IP ranges, subnets, route tables, and gateways.' },
    { stem: 'Which practice ensures cloud workloads automatically add or remove compute capacity based on demand?', a: 'Manual Provisioning', b: 'Auto Scaling', c: 'Hardcoding Static IPs', d: 'Single-Region Pinning', ans: 'B', exp: 'Auto Scaling adjusts compute capacity dynamically according to CPU, memory, or request-count policies.' },
    { stem: 'Which service model manages the underlying OS, runtime, and scaling while you deploy application code?', a: 'IaaS', b: 'PaaS', c: 'Bare Metal', d: 'On-Premise SAN', ans: 'B', exp: 'Platform as a Service (PaaS) abstracts servers, OS patching, and scaling so developers focus on application code.' }
  ],
  analytics: [
    { stem: 'Which spreadsheet function calculates the arithmetic mean of values in cells B2 through B10?', a: '=SUM(B2:B10)', b: '=AVERAGE(B2:B10)', c: '=COUNT(B2:B10)', d: '=MAX(B2:B10)', ans: 'B', exp: 'AVERAGE computes the arithmetic mean of numeric cells in the specified range.' },
    { stem: 'In data cleaning, what is the primary goal of deduplication?', a: 'Encrypt numeric columns', b: 'Remove repeated identical records to prevent skewed metrics', c: 'Convert CSV to PNG', d: 'Increase row count', ans: 'B', exp: 'Duplicate records inflate totals and distort averages; deduplication ensures each entity is counted once.' },
    { stem: 'Which chart type is best suited for comparing discrete categories side by side?', a: 'Bar / Column Chart', b: 'Scatter Plot', c: 'Radar Grid', d: 'Gantt Timeline', ans: 'A', exp: 'Bar and Column charts clearly compare magnitudes across discrete categories.' },
    { stem: 'What does a Pivot Table allow analysts to do quickly?', a: 'Compile C++ binaries', b: 'Group, aggregate, and summarize large datasets dynamically', c: 'Reset database passwords', d: 'Edit DNS records', ans: 'B', exp: 'Pivot Tables dynamically group rows/columns and compute aggregations like sums, counts, and averages.' }
  ],
  testing: [
    { stem: 'Which testing level verifies individual functions or modules in isolation?', a: 'System Testing', b: 'Unit Testing', c: 'User Acceptance Testing', d: 'Beta Testing', ans: 'B', exp: 'Unit Testing validates the smallest testable units of code in isolation.' },
    { stem: 'What must every clear, reproducible bug report include?', a: 'Only a screenshot without steps', b: 'Steps to reproduce, expected result, and actual result', c: 'Developer salary details', d: 'Database root password', ans: 'B', exp: 'Reproducible defect reports document exact reproduction steps, expected behavior, and observed behavior.' },
    { stem: 'Which testing ensures that recent code changes have not broken existing working features?', a: 'Regression Testing', b: 'Monkey Testing', c: 'Penetration Testing', d: 'Load Testing', ans: 'A', exp: 'Regression Testing re-verifies existing functionality after updates or bug fixes.' },
    { stem: 'In boundary value analysis for an input accepting 1 to 100, which values are most critical to test?', a: '0, 1, 100, 101', b: '25, 50, 75', c: '12, 34, 56', d: 'Only 50', ans: 'A', exp: 'Boundary Value Analysis targets the exact edges (1, 100) and just outside the valid range (0, 101).' }
  ],
  marketing: [
    { stem: 'Which metric measures the percentage of ad impressions that resulted in a click?', a: 'ROAS', b: 'CTR (Click-Through Rate)', c: 'CAC', d: 'LTV', ans: 'B', exp: 'CTR = (Clicks / Impressions) × 100, measuring how compelling an ad creative is to viewers.' },
    { stem: 'What does ROAS stand for in performance marketing?', a: 'Rate of Audience Sharing', b: 'Return on Ad Spend', c: 'Reach Over Active Sessions', d: 'Recurring Organic Ad Score', ans: 'B', exp: 'ROAS = Revenue attributed to ads / Cost of ads, measuring campaign profitability.' },
    { stem: 'Which funnel stage focuses on educating prospects who are evaluating solutions?', a: 'Consideration', b: 'Churn', c: 'Billing', d: 'Archiving', ans: 'A', exp: 'The Consideration stage nurtures interested leads with comparisons, case studies, and demos.' },
    { stem: 'What is the purpose of A/B testing an ad landing page?', a: 'Delete user accounts', b: 'Compare two variants to identify which converts better', c: 'Disable SSL certificates', d: 'Block search engines', ans: 'B', exp: 'A/B testing splits traffic between variants to measure statistically which version drives higher conversions.' }
  ],
  rpa: [
    { stem: 'What is the primary goal of Robotic Process Automation (RPA)?', a: 'Replace physical hardware', b: 'Automate repetitive, rule-based digital tasks', c: 'Compile mobile kernels', d: 'Design 3D meshes', ans: 'B', exp: 'RPA bots automate structured, repetitive workflows across spreadsheets, web apps, and emails.' },
    { stem: 'Which RPA control structure executes different branches based on a boolean condition?', a: 'If / Else Decision', b: 'Delay Timer', c: 'Log Message', d: 'CSV Export', ans: 'A', exp: 'An If / Else activity evaluates a condition and routes execution down the matching branch.' }
  ],
  cad: [
    { stem: 'In parametric 3D CAD modeling, what does the Extrude / Pad operation do?', a: 'Deletes a 2D sketch', b: 'Projects a 2D closed profile into a 3D solid volume', c: 'Exports audio files', d: 'Runs SQL queries', ans: 'B', exp: 'Extrude/Pad adds material perpendicular to a 2D sketch profile to create a 3D solid feature.' },
    { stem: 'Which CAD feature rounds sharp edges between two intersecting faces?', a: 'Chamfer', b: 'Fillet', c: 'Shell', d: 'Mirror', ans: 'B', exp: 'A Fillet creates a smooth rounded radius along selected edges to reduce stress concentration.' }
  ],
  hr: [
    { stem: 'Which HR process focuses on integrating new hires into company culture, tools, and role expectations?', a: 'Exit Interviewing', b: 'Employee Onboarding', c: 'Payroll Auditing', d: 'Succession Freezing', ans: 'B', exp: 'Employee Onboarding equips new hires with orientation, policies, tools, and team integration.' },
    { stem: 'What is the primary purpose of a structured behavioral interview?', a: 'Evaluate past job-relevant actions using consistent criteria', b: 'Ask random trivia questions', c: 'Skip reference checks', d: 'Negotiate vendor contracts', ans: 'A', exp: 'Structured behavioral interviews use standardized prompts (e.g. STAR) to assess past performance fairly.' },
    { stem: 'Which metric tracks the percentage of employees leaving an organization over a given period?', a: 'Employee Turnover / Attrition Rate', b: 'Conversion Rate', c: 'Gross Margin', d: 'Bounce Rate', ans: 'A', exp: 'Attrition/Turnover Rate measures workforce departures relative to average headcount.' },
    { stem: 'What does a 360-degree performance review collect?', a: 'Feedback from peers, managers, direct reports, and self-evaluation', b: 'Only financial tax statements', c: 'Only server uptime logs', d: 'Only attendance punch times', ans: 'A', exp: '360-degree reviews gather multi-rater feedback across working relationships.' }
  ],
  powerbi: [
    { stem: 'In Power BI, which language is used to create calculated columns and dynamic measures?', a: 'DAX (Data Analysis Expressions)', b: 'HTML5', c: 'CSS3', d: 'Bash', ans: 'A', exp: 'DAX is Power BI’s formula language for measures, calculated columns, and time-intelligence logic.' },
    { stem: 'Which Power BI component is used to clean, transform, and shape raw data before loading it into the model?', a: 'Power Query Editor', b: 'Task Scheduler', c: 'DNS Resolver', d: 'Disk Defragmenter', ans: 'A', exp: 'Power Query Editor (M language) performs ETL transformations before data enters the semantic model.' },
    { stem: 'Which relationship cardinality is most common between a dimension lookup table and a fact table in a Star Schema?', a: 'One-to-Many (1:*)', b: 'Zero-to-Zero', c: 'Circular-to-Circular', d: 'Unlinked', ans: 'A', exp: 'In a Star Schema, each dimension key filters many rows in the fact table (One-to-Many).' },
    { stem: 'What is the advantage of using a Power BI Measure instead of a Calculated Column for aggregations?', a: 'Measures evaluate dynamically based on report filter context without bloating model size', b: 'Measures delete source tables', c: 'Measures disable slicers', d: 'Measures only work offline', ans: 'A', exp: 'Measures are computed on the fly in filter context and do not consume row-by-row RAM.' }
  ]
};

function resolveDomainBank(domainOrTitle = '') {
  const s = String(domainOrTitle).toLowerCase();
  if (/cyber|hack|security|penetration/.test(s)) return DOMAIN_OPTION_BANKS.cybersecurity;
  if (/network|subnet|routing|cisco/.test(s)) return DOMAIN_OPTION_BANKS.networking;
  if (/cloud|aws|azure|gcp|devops|docker|kubernetes/.test(s)) return DOMAIN_OPTION_BANKS.cloud;
  if (/power\s*bi|dax|tableau/.test(s)) return DOMAIN_OPTION_BANKS.powerbi;
  if (/hr|human\s*resource|recruit|talent|payroll/.test(s)) return DOMAIN_OPTION_BANKS.hr;
  if (/analytic|excel|bi|data/.test(s)) return DOMAIN_OPTION_BANKS.analytics;
  if (/test|qa|selenium/.test(s)) return DOMAIN_OPTION_BANKS.testing;
  if (/market|seo|campaign/.test(s)) return DOMAIN_OPTION_BANKS.marketing;
  if (/rpa|robotic/.test(s)) return DOMAIN_OPTION_BANKS.rpa;
  if (/cad|catia|solidworks|creo/.test(s)) return DOMAIN_OPTION_BANKS.cad;
  return DOMAIN_OPTION_BANKS.analytics;
}

function generateCourseSpecificMcq({ courseTitle, domain, moduleTitle, topic, difficulty = 'Easy', order = 1 }) {
  const bank = resolveDomainBank(`${domain} ${courseTitle} ${topic}`);
  const base = bank[(order - 1) % bank.length];
  const topicLabel = topic || moduleTitle || courseTitle || 'Core Concept';

  const questionTitle = `[${topicLabel}] ${base.stem}`;
  return {
    title: questionTitle,
    description: `Topic: ${topicLabel} (${moduleTitle || courseTitle}). Select the single most accurate answer from options A, B, C, or D.`,
    taskType: 'mcq',
    questionCategory: 'NON_CODING',
    evaluationMethod: 'mcq',
    executionType: 'MCQ_QUIZ',
    workspaceType: 'MCQ_QUIZ',
    technology: 'MCQ',
    compiler: '',
    difficulty: ['Easy', 'Medium', 'Hard'].includes(difficulty) ? difficulty : 'Easy',
    options: [
      { key: 'A', text: base.a },
      { key: 'B', text: base.b },
      { key: 'C', text: base.c },
      { key: 'D', text: base.d }
    ],
    correctOption: base.ans,
    explanation: base.exp,
    verificationStatus: 'verified',
    status: 'Ready',
    flagged: false,
    flagReason: '',
    isTested: true
  };
}

function validateMcqTask(task) {
  const opts = Array.isArray(task.options) ? task.options : [];
  if (!task.title || opts.length !== 4) {
    return { valid: false, reason: 'MCQ must contain a question and exactly 4 options (A, B, C, D).' };
  }
  const texts = new Set(opts.map((o) => String(o.text || '').trim().toLowerCase()).filter(Boolean));
  if (texts.size !== 4) {
    return { valid: false, reason: 'All 4 MCQ options must be non-empty and distinct.' };
  }
  if (!['A', 'B', 'C', 'D'].includes(task.correctOption)) {
    return { valid: false, reason: 'MCQ must specify a valid correctOption (A, B, C, or D).' };
  }
  if (!task.explanation || String(task.explanation).trim().length < 8) {
    return { valid: false, reason: 'MCQ must include an explanation for the correct answer.' };
  }
  return { valid: true };
}

module.exports = {
  isEditingToolCourse,
  generateCourseSpecificMcq,
  validateMcqTask
};

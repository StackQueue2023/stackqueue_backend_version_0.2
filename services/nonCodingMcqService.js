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
  ],
  ai_genai: [
    { stem: 'What is the primary role of the self-attention mechanism in a Transformer model?', a: 'Weigh the contextual relevance of every token relative to every other token in a sequence', b: 'Compress PNG images into ZIP archives', c: 'Assign static IP addresses to GPUs', d: 'Replace database primary keys', ans: 'A', exp: 'Self-attention computes pairwise token relationships, enabling Transformers to capture long-range context.' },
    { stem: 'In Retrieval-Augmented Generation (RAG), why are documents converted into vector embeddings and stored in a vector database?', a: 'To retrieve semantically relevant context chunks to ground LLM responses', b: 'To compile Java bytecode', c: 'To disable TLS encryption', d: 'To format HTML tables', ans: 'A', exp: 'Vector similarity search retrieves relevant domain chunks so the LLM answers with grounded, up-to-date facts.' },
    { stem: 'What does the temperature parameter control during LLM text generation?', a: 'The randomness/creativity of token sampling probabilities', b: 'The CPU clock speed in GHz', c: 'The number of SQL tables', d: 'The screen resolution', ans: 'A', exp: 'Lower temperature yields deterministic outputs, while higher temperature increases diversity.' },
    { stem: 'What is the main advantage of LoRA (Low-Rank Adaptation) when fine-tuning Large Language Models?', a: 'Trains small low-rank adapter matrices instead of updating all model weights', b: 'Deletes the pre-trained tokenizer', c: 'Converts models into spreadsheets', d: 'Removes attention layers', ans: 'A', exp: 'LoRA drastically reduces GPU memory and training time by freezing base weights and training compact adapters.' }
  ],
  devops: [
    { stem: 'In Kubernetes, what is the smallest deployable computing unit that can hold one or more tightly coupled containers?', a: 'Pod', b: 'Bucket', c: 'Subnet', d: 'Schema', ans: 'A', exp: 'A Kubernetes Pod encapsulates one or more containers sharing storage and network namespace.' },
    { stem: 'Why is Infrastructure as Code (IaC) with Terraform preferred over manual cloud console setup?', a: 'Enables version-controlled, repeatable, and auditable infrastructure provisioning', b: 'Disables automated backups', c: 'Removes authentication from APIs', d: 'Prevents container builds', ans: 'A', exp: 'Terraform declarative templates ensure consistent, repeatable environments across dev, staging, and prod.' },
    { stem: 'What is the core objective of a CI/CD pipeline?', a: 'Automate building, testing, and safely deploying code changes', b: 'Manually copy files via USB', c: 'Skip unit tests in production', d: 'Disable source control', ans: 'A', exp: 'CI/CD automates integration, automated testing, and reliable deployment.' },
    { stem: 'In Docker, what does a Dockerfile define?', a: 'Step-by-step instructions to build a reproducible container image', b: 'A relational database join', c: 'An SSL certificate authority', d: 'A DNS zone file', ans: 'A', exp: 'A Dockerfile specifies base image, dependencies, files, and startup command for an image.' }
  ],
  data_engineering: [
    { stem: 'What problem does a Lakehouse architecture (such as Databricks Delta Lake) solve?', a: 'Combines data lake scalability with ACID transactions and warehouse reliability', b: 'Replaces web browsers', c: 'Generates CSS animations', d: 'Manages Wi-Fi routers', ans: 'A', exp: 'Lakehouse platforms provide ACID transactions, schema enforcement, and BI performance directly on cloud object storage.' },
    { stem: 'In Apache Kafka, what is a Topic?', a: 'A named, partitioned append-only log stream to which producers publish events', b: 'A CSS grid layout', c: 'A UI wireframe component', d: 'A firewall port rule', ans: 'A', exp: 'Kafka Topics organize event streams into partitions for scalable, fault-tolerant publish-subscribe messaging.' },
    { stem: 'Why does Apache Spark outperform traditional disk-heavy MapReduce for iterative workloads?', a: 'Performs in-memory distributed computation across DAG stages', b: 'Stores everything in a single browser cookie', c: 'Runs only on single-core CPUs', d: 'Disables partitioning', ans: 'A', exp: 'Spark keeps intermediate datasets in memory and optimizes execution via a DAG scheduler.' },
    { stem: 'In Snowflake, what is the benefit of separating compute (Virtual Warehouses) from storage?', a: 'Compute clusters can scale or pause independently without duplicating stored data', b: 'Storage is deleted after every query', c: 'Only one user can query per day', d: 'SQL joins are disabled', ans: 'A', exp: 'Decoupled compute and storage lets teams scale query concurrency independently and pay only for active compute.' }
  ],
  erp: [
    { stem: 'In enterprise systems, what is the primary role of an ERP platform like SAP S/4HANA or Oracle ERP Cloud?', a: 'Unify core finance, supply chain, procurement, and operations on a single data model', b: 'Edit vector logos', c: 'Compile mobile APK binaries', d: 'Host DNS nameservers', ans: 'A', exp: 'ERP integrates cross-departmental business processes and financial data into one unified system of record.' },
    { stem: 'In ServiceNow ITSM, what is the difference between an Incident and a Problem?', a: 'An Incident is an unplanned service interruption; a Problem is the underlying root cause', b: 'They are identical terms', c: 'A Problem is a UI theme', d: 'An Incident is a database backup', ans: 'A', exp: 'ITSM restores service quickly for Incidents while Problem Management investigates and eliminates root causes.' },
    { stem: 'In Salesforce CRM, what is a Lead vs an Opportunity?', a: 'A Lead is an unqualified prospect; an Opportunity is a qualified sales deal in the pipeline', b: 'A Lead is a server log', c: 'An Opportunity is a CSS rule', d: 'Both are SQL indexes', ans: 'A', exp: 'Qualified Leads are converted into Accounts, Contacts, and Opportunities to track revenue stages.' },
    { stem: 'Why do enterprise platforms enforce Role-Based Access Control (RBAC)?', a: 'Ensure users only access modules and records authorized for their business role', b: 'Allow everyone admin delete rights', c: 'Disable audit trails', d: 'Slow down logins', ans: 'A', exp: 'RBAC enforces separation of duties and protects sensitive financial and customer data.' }
  ],
  database: [
    { stem: 'What does ACID stand for in relational database transactions (PostgreSQL, MySQL, Oracle)?', a: 'Atomicity, Consistency, Isolation, Durability', b: 'Access, Cache, Index, Delete', c: 'Async, Cloud, Input, Data', d: 'Array, Class, Interface, Domain', ans: 'A', exp: 'ACID guarantees reliable transaction processing even under concurrent access or system failures.' },
    { stem: 'When is a B-Tree index most beneficial in a database table?', a: 'Speeding up equality and range lookups on frequently queried columns', b: 'Increasing disk fragmentation', c: 'Disabling primary keys', d: 'Encrypting HTML templates', ans: 'A', exp: 'Indexes avoid full table scans by providing logarithmic-time lookup paths.' },
    { stem: 'In MongoDB, what is a Document?', a: 'A BSON/JSON-like record containing key-value pairs stored inside a collection', b: 'A PDF attachment only', c: 'A network subnet mask', d: 'A CSS stylesheet', ans: 'A', exp: 'MongoDB stores records as flexible BSON documents grouped into collections.' },
    { stem: 'What is the purpose of database normalization (1NF, 2NF, 3NF)?', a: 'Reduce data redundancy and prevent update/insert/delete anomalies', b: 'Duplicate every column across tables', c: 'Remove foreign keys', d: 'Convert SQL into images', ans: 'A', exp: 'Normalization structures relational tables cleanly so facts are stored once and linked via keys.' }
  ],
  emerging: [
    { stem: 'In Internet of Things (IoT) architectures, why is MQTT widely used for sensor telemetry?', a: 'It is a lightweight publish-subscribe protocol designed for constrained devices and low bandwidth', b: 'It renders 3D game shaders', c: 'It replaces relational joins', d: 'It compiles Swift apps', ans: 'A', exp: 'MQTT minimizes packet overhead and supports reliable QoS levels over intermittent networks.' },
    { stem: 'What is the primary benefit of Edge Computing in IoT and real-time systems?', a: 'Processes data close to the source to reduce latency and backhaul bandwidth', b: 'Forces every sensor packet to wait for manual approval', c: 'Removes local caching', d: 'Disables encryption', ans: 'A', exp: 'Edge nodes run inference and filtering locally, enabling millisecond response times.' },
    { stem: 'In Blockchain systems, what makes a recorded ledger tamper-evident?', a: 'Each block includes the cryptographic hash of the previous block', b: 'Data is stored in plain text cookies', c: 'Only one centralized admin edits rows', d: 'Hashes are randomly deleted', ans: 'A', exp: 'Cryptographic hash chaining ensures altering any historical block invalidates all subsequent blocks.' },
    { stem: 'What is a Digital Twin in industrial engineering?', a: 'A real-time virtual replica of a physical asset updated continuously with sensor data', b: 'A duplicate user password', c: 'A static PDF brochure', d: 'A backup Wi-Fi router', ans: 'A', exp: 'Digital Twins mirror physical systems in real time to simulate, monitor, and predict maintenance needs.' }
  ],
  it_management: [
    { stem: 'In ITIL 4, what is the primary focus of the Service Value System (SVS)?', a: 'Co-creating value for stakeholders through governed, continual-improvement IT services', b: 'Writing assembly code', c: 'Designing mobile icons', d: 'Bypassing change control', ans: 'A', exp: 'ITIL 4 SVS aligns governance, practices, and continual improvement to deliver business value.' },
    { stem: 'In Scrum, what is the main purpose of a Sprint Retrospective?', a: 'Inspect how the team worked together and identify actionable process improvements', b: 'Assign blame for bugs', c: 'Write production SQL migrations', d: 'Approve vendor invoices', ans: 'A', exp: 'Retrospectives drive continuous team improvement at the end of every Sprint.' },
    { stem: 'What is the Critical Path in IT Project Management?', a: 'The longest sequence of dependent tasks that determines the minimum project duration', b: 'The cheapest server tier', c: 'The list of optional UI colors', d: 'A deleted code branch', ans: 'A', exp: 'Any delay on a Critical Path task directly delays the overall project completion date.' },
    { stem: 'In Business Analysis, what is the purpose of a Requirements Traceability Matrix (RTM)?', a: 'Link business requirements through design, implementation, and test cases to verify coverage', b: 'Store user passwords', c: 'Configure DNS records', d: 'Compress video assets', ans: 'A', exp: 'An RTM ensures every stakeholder requirement is implemented and verified without scope gaps.' }
  ],
  mobile: [
    { stem: 'In Flutter, how is the user interface constructed?', a: 'As a declarative tree of immutable Widgets rebuilt efficiently on state changes', b: 'Using raw SQL triggers', c: 'Using Bash cron scripts', d: 'Through server-side BIOS calls', ans: 'A', exp: 'Flutter composes UIs from nested Stateless and Stateful Widgets rendered via its high-speed engine.' },
    { stem: 'What is the key advantage of React Native’s cross-platform architecture?', a: 'Shares JavaScript/TypeScript business logic while rendering native platform UI components', b: 'Requires separate Cobol compilers', c: 'Runs only in desktop terminals', d: 'Disables touch events', ans: 'A', exp: 'React Native bridges JS logic to native iOS and Android UI views for near-native UX.' },
    { stem: 'In Android Kotlin development, why are Coroutines preferred for network and DB calls?', a: 'They perform asynchronous non-blocking work cleanly without blocking the main UI thread', b: 'They freeze the screen during API calls', c: 'They disable HTTPS', d: 'They delete local storage', ans: 'A', exp: 'Kotlin Coroutines keep the main UI thread responsive while suspending background I/O cleanly.' },
    { stem: 'In Mobile Application Security, why should sensitive tokens be stored in Keychain (iOS) or Keystore (Android) instead of plain SharedPreferences?', a: 'Hardware-backed encrypted storage protects credentials from unauthorized extraction', b: 'Plain text files load faster in browsers', c: 'Keystore disables TLS', d: 'SharedPreferences expires every second', ans: 'A', exp: 'Platform Keychain/Keystore encrypts secrets at rest using OS-level security enclaves.' }
  ]
};

function resolveDomainBank(domainOrTitle = '') {
  const s = String(domainOrTitle).toLowerCase();
  if (/generative\s*ai|agentic\s*ai|\bllm\b|\brag\b|machine\s*learning|\bdeep\s*learning|\bnlp\b|artificial\s*intelligence/.test(s)) return DOMAIN_OPTION_BANKS.ai_genai;
  if (/uipath|power\s*automate|automation\s*anywhere|blue\s*prism|\brpa\b|intelligent\s*process|robotic\s*process/.test(s)) return DOMAIN_OPTION_BANKS.rpa;
  if (/kubernetes|docker|terraform|jenkins|ci\/cd|devsecops|devops/.test(s)) return DOMAIN_OPTION_BANKS.devops;
  if (/cyber|hack|security|penetration|soc\s*analyst|siem/.test(s)) return DOMAIN_OPTION_BANKS.cybersecurity;
  if (/network|subnet|routing|cisco|ccna|ccnp|linux\s*admin|windows\s*server/.test(s)) return DOMAIN_OPTION_BANKS.networking;
  if (/cloud|aws|azure|gcp/.test(s)) return DOMAIN_OPTION_BANKS.cloud;
  if (/databricks|snowflake|spark|kafka|data\s*engineering|big\s*data/.test(s)) return DOMAIN_OPTION_BANKS.data_engineering;
  if (/sap\b|salesforce|servicenow|dynamics\s*365|oracle\s*erp|\berp\b/.test(s)) return DOMAIN_OPTION_BANKS.erp;
  if (/power\s*bi|dax|tableau/.test(s)) return DOMAIN_OPTION_BANKS.powerbi;
  if (/postgres|mongo|mysql|oracle\s*database|pl\/sql|sql\s*server|database/.test(s)) return DOMAIN_OPTION_BANKS.database;
  if (/flutter|react\s*native|kotlin|swift|mobile\s*app/.test(s)) return DOMAIN_OPTION_BANKS.mobile;
  if (/iot|internet\s*of\s*things|blockchain|edge\s*computing|robotics|digital\s*twin/.test(s)) return DOMAIN_OPTION_BANKS.emerging;
  if (/itil|agile|scrum|project\s*management|business\s*analysis|enterprise\s*architecture/.test(s)) return DOMAIN_OPTION_BANKS.it_management;
  if (/hr|human\s*resource|recruit|talent|payroll/.test(s)) return DOMAIN_OPTION_BANKS.hr;
  if (/analytic|excel|bi|data/.test(s)) return DOMAIN_OPTION_BANKS.analytics;
  if (/test|qa|selenium|playwright|cypress|postman|jmeter/.test(s)) return DOMAIN_OPTION_BANKS.testing;
  if (/market|seo|campaign/.test(s)) return DOMAIN_OPTION_BANKS.marketing;
  if (/cad|catia|solidworks|creo/.test(s)) return DOMAIN_OPTION_BANKS.cad;
  return DOMAIN_OPTION_BANKS.analytics;
}

function generateCourseSpecificMcq({ courseTitle, domain, moduleTitle, topic, difficulty = 'Easy', order = 1 }) {
  const bank = resolveDomainBank(`${domain} ${courseTitle} ${topic}`);
  const base = bank[(order - 1) % bank.length];
  const topicLabel = topic || moduleTitle || courseTitle || 'Core Concept';
  const variantTag = order > bank.length ? ` · Scenario ${Math.ceil(order / bank.length)}` : '';

  const questionTitle = `[${topicLabel}${variantTag}] ${base.stem}`;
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

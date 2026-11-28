/**
 * STACK QUEUE — UI/UX (Figma) Non-Coding Question Specification & Verification Engine
 *
 * Generates genuine UI/UX Design & Figma tasks (Conceptual, Practical Figma Design,
 * Application-Based) with tailored 100-mark evaluation rubrics, design requirements,
 * expected deliverables, and required Figma features.
 * Never assigns programming compilers or coding test cases.
 */

const TOPIC_LIBRARY = [
  {
    match: /welcome|overview|introduction\s+to\s+(?:ui|ux|figma)|setting\s+up/i,
    formats: [
      {
        format: 'Conceptual',
        titleSuffix: 'UI vs UX & Figma Workspace Fundamentals',
        problemStatement: (t) => `Explain the difference between User Interface (UI) design and User Experience (UX) design in the context of **${t}**, and describe how Figma's cloud workspace, frames, and shared libraries support modern product teams.`,
        designRequirements: [
          'Define UI and UX with clear real-world product examples.',
          'Explain how Figma frames, pages, and real-time collaboration differ from traditional desktop tools.',
          'Identify at least two common beginner usability mistakes and how to avoid them.'
        ],
        expectedDeliverables: [
          'Structured written explanation comparing UI vs UX.',
          'Annotated Figma workspace setup checklist or starter frame screenshot.'
        ],
        requiredFigmaFeatures: ['Figma Workspace', 'Frames', 'Pages', 'Cloud Collaboration'],
        referenceSolution: 'UI focuses on visual presentation (typography, color, spacing, interactive controls), while UX focuses on user research, information architecture, flows, and usability. Figma unifies both in a browser-based vector & prototyping workspace using Frames, Components, and real-time multiplayer editing.',
        rubric: [
          { criterion: 'UI vs UX Distinction Clarity', maxMarks: 30, description: 'Accurate comparison with concrete examples.' },
          { criterion: 'Figma Workspace Understanding', maxMarks: 25, description: 'Correct explanation of frames, pages, and cloud collaboration.' },
          { criterion: 'Usability Problem Identification', maxMarks: 25, description: 'Relevant usability issues and practical fixes.' },
          { criterion: 'Structure & Communication', maxMarks: 20, description: 'Clear formatting and design terminology.' }
        ]
      },
      {
        format: 'Practical Figma Task',
        titleSuffix: 'First Figma Workspace & Frame Setup',
        problemStatement: (t) => `Create a structured Figma project file for **${t}** containing organized pages (Research, Wireframes, High-Fidelity UI) and responsive mobile + desktop artboard Frames.`,
        designRequirements: [
          'Create separate pages for Research, Wireframes, and Final UI.',
          'Add at least one Mobile (390x844) and one Desktop (1440x900) Frame.',
          'Apply a 4-column mobile grid and 12-column desktop layout grid.'
        ],
        expectedDeliverables: [
          'Shareable Figma project URL with view access.',
          'Screenshot showing the Pages panel, Frames, and Layout Grids.'
        ],
        requiredFigmaFeatures: ['Pages', 'Frames', 'Layout Grids', 'Rulers & Guides'],
        referenceSolution: 'Organize the Figma file into dedicated pages, use Frame presets (iPhone 14/15 and Desktop 1440px), enable Layout Grid (Columns: 4 on mobile, 12 on desktop with 16-24px gutters), and name all frames semantically.',
        rubric: [
          { criterion: 'Page & File Organization', maxMarks: 25, description: 'Logical page hierarchy and clean frame naming.' },
          { criterion: 'Frame Sizing & Presets', maxMarks: 25, description: 'Accurate mobile and desktop frame dimensions.' },
          { criterion: 'Layout Grid Configuration', maxMarks: 30, description: 'Proper column count, margins, and gutters.' },
          { criterion: 'Visual Clarity & Readiness', maxMarks: 20, description: 'Clean presentation ready for UI design.' }
        ]
      }
    ]
  },
  {
    match: /login|auth|sign\s*in|first\s+project|basic\s+project|final\s+project/i,
    formats: [
      {
        format: 'Practical Figma Task',
        titleSuffix: 'Mobile & Web Login Screen Design',
        problemStatement: (t) => `Design a clean, accessible login screen in Figma for **${t}** featuring email/password inputs, validation error state, primary CTA button, and social sign-in options.`,
        designRequirements: [
          'Use an 8px spacing system with consistent padding and alignment.',
          'Design default, focus, and error states for email and password fields.',
          'Ensure WCAG AA color contrast for text and primary CTA button.',
          'Organize all layers and group header, form, and footer sections cleanly.'
        ],
        expectedDeliverables: [
          'Figma project link with Login Screen & Error State frames.',
          'Exported PNG screenshot of the final login interface.'
        ],
        requiredFigmaFeatures: ['Frames', 'Auto Layout', 'Text Styles', 'Color Styles', 'Components'],
        referenceSolution: 'Create a 390x844 mobile frame with 24px horizontal margins, stack form elements using Auto Layout (16px gap), define reusable Text and Color Styles, build Input and Button components with state variants (Default, Focus, Error), and verify contrast ratios >= 4.5:1.',
        rubric: [
          { criterion: 'Layout and Alignment', maxMarks: 20, description: 'Consistent 8px spacing and grid alignment.' },
          { criterion: 'Typography', maxMarks: 15, description: 'Clear hierarchy between heading, labels, and helper text.' },
          { criterion: 'Color Consistency', maxMarks: 15, description: 'Cohesive palette with accessible contrast.' },
          { criterion: 'Input and Button Design', maxMarks: 20, description: 'Clear states (default, focus, error) and touch targets.' },
          { criterion: 'Usability', maxMarks: 20, description: 'Intuitive flow, clear feedback, and password visibility toggle.' },
          { criterion: 'Component Organization', maxMarks: 10, description: 'Clean layer naming and reusable component structure.' }
        ]
      }
    ]
  },
  {
    match: /auto\s*layout|constraint|responsive/i,
    formats: [
      {
        format: 'Practical Figma Task',
        titleSuffix: 'Responsive Auto Layout Card & Navigation',
        problemStatement: (t) => `Build a responsive card and navigation bar in Figma for **${t}** using Auto Layout and Constraints so the layout adapts smoothly from mobile (375px) to desktop (1280px) without clipping.`,
        designRequirements: [
          'Use nested Auto Layout frames with Hug Contents and Fill Container resizing.',
          'Configure Left/Right and Top/Bottom Constraints for sticky header elements.',
          'Test frame resizing across mobile, tablet, and desktop widths.'
        ],
        expectedDeliverables: [
          'Figma project URL demonstrating responsive resizing.',
          'Screenshots comparing Mobile (375px) and Desktop (1280px) views.'
        ],
        requiredFigmaFeatures: ['Auto Layout', 'Resizing (Fill / Hug)', 'Constraints', 'Min/Max Width'],
        referenceSolution: 'Wrap card elements in Auto Layout (vertical on mobile, horizontal wrap or flex on desktop), set inner text layers to Fill Container so text wraps naturally, and apply Left+Right constraints to the top navbar container.',
        rubric: [
          { criterion: 'Auto Layout Nesting & Resizing', maxMarks: 30, description: 'Proper Fill Container and Hug Contents behavior.' },
          { criterion: 'Constraint Configuration', maxMarks: 25, description: 'Elements stay anchored cleanly on resize.' },
          { criterion: 'Responsive Breakpoint Adaptation', maxMarks: 25, description: 'No overlapping or clipped content at 375px and 1280px.' },
          { criterion: 'Spacing & Visual Polish', maxMarks: 20, description: 'Consistent padding, gap, and alignment.' }
        ]
      }
    ]
  },
  {
    match: /component|variant|design\s+system|librar/i,
    formats: [
      {
        format: 'Practical Figma Task',
        titleSuffix: 'Reusable Component & Variant System',
        problemStatement: (t) => `Create a reusable Button and Input component set in Figma for **${t}** using Variants and Component Properties (size, state, icon toggle) and publish it cleanly inside a Design System frame.`,
        designRequirements: [
          'Create Variants for Primary, Secondary, and Disabled states.',
          'Add boolean Component Properties for leading/trailing icons.',
          'Use consistent Design Tokens (Color Styles & Text Styles) across all variants.'
        ],
        expectedDeliverables: [
          'Figma URL linking to the Component & Variants library page.',
          'Screenshot of the Component Set and Variants panel.'
        ],
        requiredFigmaFeatures: ['Components', 'Variants', 'Component Properties', 'Design Tokens / Styles'],
        referenceSolution: 'Build a base button with Auto Layout, convert to Component, add Variant properties (Type: Primary/Secondary, State: Default/Hover/Disabled, Size: SM/MD/LG), bind Color/Text styles, and expose an icon boolean property.',
        rubric: [
          { criterion: 'Variant Structure & Naming', maxMarks: 25, description: 'Clean property/value naming conventions.' },
          { criterion: 'Component Properties & Reusability', maxMarks: 25, description: 'Effective use of boolean/text properties.' },
          { criterion: 'Style & Token Consistency', maxMarks: 25, description: 'Shared color and typography tokens applied.' },
          { criterion: 'State Completeness', maxMarks: 25, description: 'Default, hover, focus, and disabled states covered.' }
        ]
      }
    ]
  },
  {
    match: /typograph|color|style|effect|opacity|blend|mask|vector|shape|bezier|pen|image|icon|layer/i,
    formats: [
      {
        format: 'Practical Figma Task',
        titleSuffix: 'Visual Craft, Hierarchy & Vector Styling',
        problemStatement: (t) => `Design a clean UI showcase frame in Figma demonstrating **${t}**, including a structured visual hierarchy, custom vector/layer styling, and reusable Figma styles.`,
        designRequirements: [
          'Apply clean layer naming and grouping for every visual element.',
          'Create and reuse at least 3 Figma Styles (Typography, Color, or Effect).',
          'Maintain visual balance, contrast, and crisp vector alignment.'
        ],
        expectedDeliverables: [
          'Figma project URL with the showcase frame.',
          'Exported screenshot + brief rationale of design choices.'
        ],
        requiredFigmaFeatures: ['Vector / Pen Tool', 'Layer Hierarchy', 'Masks / Blend Modes', 'Styles & Effects'],
        referenceSolution: 'Use Figma Pen/Shape tools with boolean operations or masks, organize layers into semantic groups, define reusable Color/Text/Drop-Shadow styles, and verify visual hierarchy and contrast.',
        rubric: [
          { criterion: 'Visual Hierarchy & Balance', maxMarks: 25, description: 'Clear focal point and readable layout.' },
          { criterion: 'Figma Tooling & Layer Hygiene', maxMarks: 25, description: 'Proper use of styles, masks, vectors, and named layers.' },
          { criterion: 'Color & Typography Craft', maxMarks: 25, description: 'Consistent contrast, scale, and alignment.' },
          { criterion: 'Design Rationale', maxMarks: 25, description: 'Clear explanation of styling decisions.' }
        ]
      }
    ]
  },
  {
    match: /prototyp|animat|microinteraction|wirefram|research|usability|accessib|dashboard|workflow|client|feedback/i,
    formats: [
      {
        format: 'Application-Based',
        titleSuffix: 'Interactive Flow, Usability & Redesign Analysis',
        problemStatement: (t) => `Analyze and design a user-centered solution for **${t}** in Figma: identify key usability bottlenecks, map the user flow, and build an interactive prototype or annotated redesign.`,
        designRequirements: [
          'Document 3+ specific usability or navigation improvements.',
          'Connect screens using Figma Prototype interactions (On Click / Smart Animate).',
          'Ensure clear feedback states and intuitive navigation paths.'
        ],
        expectedDeliverables: [
          'Figma Prototype link demonstrating end-to-end user flow.',
          'Written summary of usability findings and redesign improvements.'
        ],
        requiredFigmaFeatures: ['Prototyping', 'Smart Animate', 'Interactive Flows', 'Comments / Annotations'],
        referenceSolution: 'Map the primary user task flow, reduce unnecessary steps, wire interactive transitions in Figma Prototype tab using Smart Animate (250–300ms ease-out), and annotate key usability improvements.',
        rubric: [
          { criterion: 'Usability Problem Analysis', maxMarks: 25, description: 'Accurate identification of friction points.' },
          { criterion: 'Flow & Navigation Logic', maxMarks: 25, description: 'Intuitive user journey without dead ends.' },
          { criterion: 'Prototype & Interaction Quality', maxMarks: 25, description: 'Smooth transitions and realistic feedback states.' },
          { criterion: 'Accessibility & Clarity', maxMarks: 25, description: 'Clear labels, contrast, and actionable controls.' }
        ]
      }
    ]
  }
];

function pickTopicDefinition(topic = '') {
  const t = String(topic || '').toLowerCase();
  for (const entry of TOPIC_LIBRARY) {
    if (entry.match.test(t)) return entry;
  }
  // General UI/UX Figma fallback (still 100% Figma & UI/UX!)
  return {
    formats: [
      {
        format: 'Practical Figma Task',
        titleSuffix: 'UI/UX Design & Figma Execution',
        problemStatement: (top) => `Create a clean, user-friendly Figma design artifact for **${top}**, applying core UI/UX principles (hierarchy, spacing, contrast) and reusable Figma components.`,
        designRequirements: [
          'Structure the design inside properly sized Figma Frames with a layout grid.',
          'Apply consistent typography, color styles, and 8px spacing.',
          'Name layers semantically and organize reusable elements as Components.'
        ],
        expectedDeliverables: [
          'Shareable Figma project URL.',
          'Screenshot of the completed frame + short design explanation.'
        ],
        requiredFigmaFeatures: ['Frames', 'Auto Layout', 'Components', 'Text & Color Styles'],
        referenceSolution: `Design ${topic} inside a responsive Figma frame using an 8px spacing grid, reusable Text/Color styles, and well-named Auto Layout components to ensure clarity and usability.`,
        rubric: [
          { criterion: 'Topic Alignment & Completeness', maxMarks: 25, description: 'Directly addresses the syllabus topic.' },
          { criterion: 'Layout & Visual Hierarchy', maxMarks: 25, description: 'Clean grid alignment, spacing, and readability.' },
          { criterion: 'Figma Structure & Reusability', maxMarks: 25, description: 'Proper frames, styles, and component usage.' },
          { criterion: 'Usability & Explanation', maxMarks: 25, description: 'User-friendly design supported by clear rationale.' }
        ]
      }
    ]
  };
}

function generateFigmaQuestionSpec({
  topic = 'UI/UX Design',
  subtitle = '',
  moduleTitle = '',
  difficulty = 'Easy',
  variationIndex = 0
} = {}) {
  const cleanTopic = String(topic || moduleTitle || 'UI/UX Design').trim().slice(0, 80);
  const def = pickTopicDefinition(`${cleanTopic} ${moduleTitle}`);
  const fmt = def.formats[Math.abs(Number(variationIndex) || 0) % def.formats.length];

  const vSuffixes = ['Core Exercise', 'Applied Practice', 'Design Critique', 'System Refinement'];
  const vTag = variationIndex > 0 ? ` — ${vSuffixes[variationIndex % vSuffixes.length]}` : '';
  const problemText = fmt.problemStatement(cleanTopic);
  const totalMarks = fmt.rubric.reduce((sum, r) => sum + r.maxMarks, 0);

  return {
    topic: cleanTopic,
    subtitle: String(subtitle || '').trim(),
    categoryKey: 'figma_design',
    questionType: 'non_coding',
    questionCategory: 'NON_CODING',
    evaluationMethod: 'conceptual',
    executionType: 'DESIGN_WORKSPACE',
    technology: 'FIGMA',
    compiler: 'DESIGN_WORKSPACE',
    titleSuffix: `${fmt.titleSuffix}${vTag}`,
    problemStatement: `### ${fmt.format}: ${cleanTopic} — ${fmt.titleSuffix}\n\n${problemText}`,
    designRequirements: fmt.designRequirements,
    expectedDeliverables: fmt.expectedDeliverables,
    requiredFigmaFeatures: fmt.requiredFigmaFeatures,
    designRubric: fmt.rubric,
    evaluationRubric: {
      expectedAnswer: fmt.referenceSolution,
      mandatoryKeywords: cleanTopic.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3).slice(0, 5),
      keyConcepts: fmt.requiredFigmaFeatures.map(f => f.toLowerCase()),
      maxMarks: totalMarks
    },
    inputFormat: 'Figma Project URL and/or Design Screenshot + Written Design Rationale.',
    outputFormat: 'Evaluated against the 100-mark UI/UX Design Rubric.',
    constraints: 'Design in Figma using clean layers, Auto Layout, and accessible contrast.',
    sampleInput: '',
    sampleOutput: '',
    sampleInput2: '',
    sampleOutput2: '',
    explanation: fmt.referenceSolution,
    starterCode: '',
    referenceSolution: fmt.referenceSolution,
    testCases: [],
    points: difficulty === 'Hard' ? 25 : difficulty === 'Medium' ? 15 : 10
  };
}

/**
 * Dedicated Non-Coding Design Verification Engine for UI/UX (Figma) questions.
 * Checks 10 quality gates without running a programming compiler.
 */
function verifyNonCodingFigmaQuestion(question = {}, seenTitlesSet = new Set()) {
  const checks = {};
  const title = String(question.title || question.questionTitle || '').trim();
  const topic = String(question.topic || '').trim();
  const problem = String(question.problemStatement || '').trim();
  const ref = String(question.referenceSolution || question.explanation || '').trim();
  const reqs = Array.isArray(question.designRequirements) ? question.designRequirements.filter(Boolean) : [];
  const delivs = Array.isArray(question.expectedDeliverables) ? question.expectedDeliverables.filter(Boolean) : [];
  const features = Array.isArray(question.requiredFigmaFeatures) ? question.requiredFigmaFeatures.filter(Boolean) : [];
  const rubric = Array.isArray(question.designRubric) ? question.designRubric : [];
  const rubricTotal = rubric.reduce((s, r) => s + (Number(r.maxMarks) || 0), 0);

  // 1. Topic relevance
  checks.topicRelevance = Boolean(topic.length >= 2);
  // 2. Technical accuracy (must not be coding/compiler/python/java/cpp/sql boilerplate)
  const hasCodingPollution = /\b(public\s+class\s+Main|def\s+solution\(|#include\s*<|System\.out\.println|SELECT\s+\*\s+FROM|prompt\(")\b/i.test(`${problem} ${ref}`);
  checks.technicalAccuracy = !hasCodingPollution && (question.questionCategory === 'NON_CODING' || question.executionType === 'DESIGN_WORKSPACE');
  // 3. Figma feature correctness
  checks.figmaFeatures = features.length >= 1;
  // 4. Problem statement clarity (reject generic placeholder)
  const isPlaceholder = /Comprehensive module covering/i.test(problem) && problem.length < 180;
  checks.problemClarity = problem.length >= 30 && !isPlaceholder;
  // 5. Design requirements completeness
  checks.designRequirements = reqs.length >= 2;
  // 6. Expected deliverables
  checks.expectedDeliverables = delivs.length >= 1;
  // 7. Reference answer correctness
  checks.referenceAnswer = ref.length >= 25 && !/^Comprehensive module covering/i.test(ref);
  // 8. Evaluation rubric completeness
  checks.rubricCompleteness = rubric.length >= 3 && rubricTotal === 100;
  // 9. Duplicate question detection
  const normTitle = title.toLowerCase().replace(/\s+/g, ' ');
  checks.uniqueQuestion = Boolean(normTitle) && !seenTitlesSet.has(normTitle);
  if (normTitle) seenTitlesSet.add(normTitle);
  // 10. Difficulty appropriateness
  checks.difficultyValid = ['easy', 'medium', 'hard'].includes(String(question.difficulty || 'Easy').toLowerCase());

  const failedChecks = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  const isValid = failedChecks.length === 0;

  return {
    isValid,
    status: isValid ? 'verified' : 'flagged',
    isTested: isValid,
    flagged: !isValid,
    flagReason: isValid ? '' : `Figma non-coding verification failed checks: ${failedChecks.join(', ')}.`,
    checks
  };
}

module.exports = {
  generateFigmaQuestionSpec,
  verifyNonCodingFigmaQuestion
};

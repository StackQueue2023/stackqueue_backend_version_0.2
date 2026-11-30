const Module = require('../models/Module');
const DomainTask = require('../models/DomainTask');

/**
 * Auto-generate starter syllabus modules and tasks for a course or internship
 * when no modules exist yet.
 */
async function autoGenerateSyllabusModules(courseOrInternship, type = 'course') {
  try {
    const courseId = type === 'course' ? courseOrInternship._id : null;
    const domainSlug = (courseOrInternship.slug || courseOrInternship.domain || courseOrInternship.title).toLowerCase().replace(/[^a-z0-9]/g, '');

    // Check if modules already exist for THIS specific course (or domain for internship)
    const query = type === 'course' ? { courseId: courseOrInternship._id } : { domain: domainSlug };
    const existing = await Module.find(query);

    if (existing && existing.length > 0) return;

    const moduleTemplates = [
      {
        order: 1,
        title: `Module 1: ${courseOrInternship.title} Fundamentals & Core Syntax`,
        description: `Introduction to environment setup, basic syntax, and foundational concepts for ${courseOrInternship.title}.`,
        tasks: [
          { order: 1, title: 'Environment Setup and Hello World Output', diff: 'Easy', pts: 10, input: 'World', output: 'Hello World!' },
          { order: 2, title: 'Variable Definitions and Basic Data Types', diff: 'Easy', pts: 10, input: '10 20', output: '30' },
          { order: 3, title: 'Input Parsing and Formatting Operations', diff: 'Easy', pts: 10, input: 'Alice 25', output: 'Name: Alice, Age: 25' }
        ]
      },
      {
        order: 2,
        title: `Module 2: Control Structures & Logic Building`,
        description: `Conditional statements, decision trees, and loop constructs for ${courseOrInternship.title}.`,
        tasks: [
          { order: 1, title: 'Conditional Branching and Range Evaluation', diff: 'Easy', pts: 10, input: '15', output: 'Odd Positive' },
          { order: 2, title: 'Iterative Processing with For and While Loops', diff: 'Medium', pts: 15, input: '5', output: '15' },
          { order: 3, title: 'Nested Loop Patterns and Search Algorithms', diff: 'Medium', pts: 15, input: '4', output: '*\n**\n***\n****' }
        ]
      },
      {
        order: 3,
        title: `Module 3: Functions & Modular Code Design`,
        description: `Defining functions, parameter passing, return values, and modular structuring in ${courseOrInternship.title}.`,
        tasks: [
          { order: 1, title: 'Function Declarations and Reusable Utilities', diff: 'Easy', pts: 10, input: '4 5', output: '20' },
          { order: 2, title: 'Array/List Traversals and In-Place Mutations', diff: 'Medium', pts: 15, input: '1,2,3,4,5', output: '15' },
          { order: 3, title: 'Recursion and Memory Stack Trace Analysis', diff: 'Hard', pts: 20, input: '5', output: '120' }
        ]
      },
      {
        order: 4,
        title: `Module 4: Advanced Concepts & Mini Capstone`,
        description: `Object-oriented principles, error handling, and end-to-end practical project exercises for ${courseOrInternship.title}.`,
        tasks: [
          { order: 1, title: 'Class Instantiation and Attribute Encapsulation', diff: 'Medium', pts: 15, input: 'Bank 1000', output: 'Balance: 1000' },
          { order: 2, title: 'Exception Handling and Robust Error Management', diff: 'Hard', pts: 20, input: '10 0', output: 'Error: Division by zero' },
          { order: 3, title: 'End-to-End Hands-on Practical Coding Project', diff: 'Hard', pts: 25, input: 'Project Alpha', output: 'Project Configured Successfully' }
        ]
      }
    ];

    const modsToCreate = moduleTemplates.map(mData => ({
      courseId,
      domain: domainSlug,
      title: mData.title,
      description: mData.description,
      order: mData.order,
      isPublished: true
    }));
    const createdMods = await Module.insertMany(modsToCreate, { ordered: true });

    const allStarterTasks = [];
    for (let idx = 0; idx < moduleTemplates.length; idx++) {
      const mData = moduleTemplates[idx];
      const mod = createdMods[idx];

      for (const tData of mData.tasks) {
        allStarterTasks.push({
          moduleId: mod._id,
          courseId: courseId || mod._id,
          domain: domainSlug,
          title: tData.title,
          description: `Practical task exercise covering ${tData.title} in ${courseOrInternship.title}.`,
          sampleInput: tData.input,
          sampleOutput: tData.output,
          expectedOutput: tData.output,
          difficulty: tData.diff,
          points: tData.pts,
          order: tData.order,
          isEnabled: true,
          isActive: true,
          isTested: true,
          verificationStatus: 'tested',
          status: 'Ready',
          flagged: false,
          flagReason: '',
          testCases: [
            { input: tData.input, expectedOutput: tData.output, isHidden: false, explanation: 'Sample verification test case.' },
            { input: tData.input + ' extra', expectedOutput: tData.output, isHidden: true, explanation: 'Hidden verification test case.' }
          ]
        });
      }
    }

    if (allStarterTasks.length > 0) {
      await DomainTask.insertMany(allStarterTasks, { ordered: false });
    }
  } catch (err) {
    console.error('autoGenerateSyllabusModules error:', err);
  }
}

module.exports = { autoGenerateSyllabusModules };

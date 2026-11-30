const { generateQuestionSpec } = require('./questionSpecificationEngine');
const { analyzeModuleScope, buildTopicId } = require('./moduleScopeEngine');
const { identifyCourse } = require('./courseIdentificationEngine');
const { mapQuestionWorkspace } = require('./workspaceMappingEngine');
const { validateQuestionUniqueness, computeSemanticFingerprint } = require('./questionUniquenessService');
const { isEditingToolCourse, generateCourseSpecificMcq, validateMcqTask } = require('./nonCodingMcqService');

/**
 * syllabusGeneratorService.js
 * Extracts text from PDF syllabus, splits into modules,
 * and auto-generates 10-15 comprehensive, sequential tasks per module.
 */

// Common tech keywords to craft context-aware tasks
const TECH_KEYWORDS = {
  java: ['JVM', 'OOP', 'Inheritance', 'Collections', 'HashMap', 'Streams', 'Exceptions', 'Threads', 'Spring Boot', 'REST API', 'Hibernate', 'JDBC'],
  python: ['Syntax', 'Lists', 'Dictionaries', 'Functions', 'Comprehensions', 'OOP', 'Decorators', 'Generators', 'Django', 'FastAPI', 'Pandas', 'NumPy'],
  cpp: ['Pointers', 'References', 'Memory Allocation', 'Classes', 'Constructors', 'Operator Overloading', 'STL Vector', 'STL Map', 'Templates', 'Smart Pointers', 'RAII'],
  react: ['JSX', 'Components', 'Props', 'useState', 'useEffect', 'Custom Hooks', 'Context API', 'Redux', 'Tailwind', 'Routing', 'Formik', 'API Integration']
};

/**
 * Checks whether text extracted from a PDF is genuine readable syllabus content,
 * rather than unparsed binary streams, byte-clusters, or PDF header artifacts.
 */
function isReadableSyllabusText(text) {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length < 35) return false;

  // Reject raw PDF binary headers, markers, and unparsed stream artifacts
  if (/%?PDF-[\d.]+/i.test(trimmed)) return false;
  if (/^%[A-Z0-9_\-+]{3,}/i.test(trimmed)) return false;
  if (/\b(?:xref|endobj|trailer|startxref)\b/i.test(trimmed)) return false;

  // Reject JPEG Huffman binary tables, Adobe font stream bytes, and XML/RDF metadata dumped into text
  if (/CDEFGHIJSTUVWXYZ/i.test(trimmed)) return false;
  if (/<rdf:Description/i.test(trimmed)) return false;
  if (/<x:xmpmeta/i.test(trimmed)) return false;

  // Check character distribution: readable text should be predominantly standard letters, digits, punctuation, and bullets
  const printableMatches = trimmed.match(/[a-zA-Z0-9\s.,!?:;()\-–—'"/\\&#+@_%[\]|•●▪◦→⇒’‘“”\u00A0]/g) || [];
  const printableRatio = printableMatches.length / trimmed.length;
  if (printableRatio < 0.72) return false;

  // Must have a healthy ratio of regular alphabetic characters (at least 25% letters)
  const alphaMatches = trimmed.match(/[a-zA-Z]/g) || [];
  const alphaRatio = alphaMatches.length / trimmed.length;
  if (alphaRatio < 0.25) return false;

  // Check for binary gibberish symbols clustering (e.g. 7Y!fk& &9+7]|w{ TTZx)
  const suspiciousClusters = trimmed.match(/[%&|{}\]\[\\^~`$*]{3,}/g);
  if (suspiciousClusters && suspiciousClusters.length > 2) return false;

  // Count recognizable words of length >= 3
  const words = trimmed.split(/\s+/).filter(w => /^[a-zA-Z]{3,}$/.test(w));
  if (words.length < 5) return false;

  return true;
}

/**
 * Synthesizes a structured syllabus from domain curriculum knowledge base
 * when uploaded PDF contains scanned raster images or unextractable text streams.
 */
function generateDomainSyllabusText(courseTitle = 'Java', domainKey = 'java') {
  const normKey = (domainKey || courseTitle || '').toLowerCase();
  const title = courseTitle || 'Course';

  let resolvedKey = 'general';
  if (normKey.includes('python')) resolvedKey = 'python';
  else if (normKey.includes('java') && !normKey.includes('script')) resolvedKey = 'java';
  else if (normKey.includes('cpp') || normKey.includes('c++') || normKey === 'c' || normKey.includes('clanguage')) resolvedKey = 'cpp';
  else if (normKey.includes('sql') || normKey.includes('database') || normKey.includes('rdbms')) resolvedKey = 'sql';
  else if (normKey.includes('react') || normKey.includes('web') || normKey.includes('frontend') || normKey.includes('mern') || normKey.includes('javascript')) resolvedKey = 'react';
  else if (normKey.includes('data') || normKey.includes('learning') || normKey.includes('ai') || normKey.includes('machine')) resolvedKey = 'datascience';

  const domainCurriculums = {
    java: `Module 1: Java Enum (30 mins)
- Java Enum Declaration, Values, ValueOf, and Enum Methods

Module 2: Networking and Sockets (1 hr)
- Networking and Sockets, Client-Server Communication, and TCP Sockets

Module 3: Stream (1 hr)
- Stream API, Filtering, Mapping, Collectors, and Parallel Streams

Module 4: Servlet Basics (30 mins)
- Servlet Basics, Architecture, and Request-Response Handling

Module 5: Web Terminology, Need of Server - Side Programming (30 mins)
- Web Terminology and Need of Server-Side Programming

Module 6: Servlet Life Cycle (1 hr)
- Servlet Life Cycle, init, service, and destroy Methods

Module 7: Servlet Hello World Application , Deployment Descriptor/Web.xml Structure (1 hr)
- Servlet Hello World Application and Deployment Descriptor Web.xml Structure

Module 8: Servlets Annotations , Directives, HttpServletRequest, HttpServletResponse (1.5 hrs)
- Servlets Annotations, Directives, HttpServletRequest, and HttpServletResponse

Module 9: Design Patterns (5 hrs)
- Enterprise Design Patterns: Singleton, Factory, DAO, and MVC

Module 10: Build Tool - MAVEN (3 hrs)
- Build Tool MAVEN, POM.xml, Dependencies, and Lifecycle

Module 11: JSP Basics (30 mins)
- JSP Basics, Architecture, and Lifecycle

Module 12: Scriplet Tag , Declaration Tag (30 mins)
- Scriplet Tag and Declaration Tag in JSP

Module 13: JSTL - JSP Standard Tag Library (30 mins)
- JSTL - JSP Standard Tag Library, Core Tags, and Expression Language

Module 14: JSP Registration Form JDBC - MySQL, Apache Tomcat (1 hr)
- JSP Registration Form, JDBC Connection to MySQL, and Apache Tomcat Deployment

Module 15: HTML (Hypertext Markup Language) (3 hrs)
- HTML Forms, Input Elements, and Web Page Layouts

Module 16: XML (Extensible Markup Language) (3 hrs)
- XML Structure, Elements, Attributes, and Parsing

Module 17: EJB (Enterprise JavaBeans) (3 hrs)
- EJB (Enterprise JavaBeans), Session Beans, and Enterprise Containers

Module 18: Introduction to Spring Framework (1 hr)
- Introduction to Spring Framework and Inversion of Control

Module 19: Dependency Injection (DI) and Inversion of Control (IoC) (1 hr)
- Dependency Injection (DI) and Inversion of Control (IoC) Implementation

Module 20: Spring MVC for web application development (2 hrs)
- Spring MVC Architecture, Controllers, Model, and View Resolvers

Module 21: Spring Boot for rapid application development (2 hrs)
- Spring Boot Auto-Configuration, Starters, and Rapid Application Setup

Module 22: Hibernate ORM (Object - Relational Mapping) (5 hrs)
- Hibernate ORM, Entity Mapping, SessionFactory, and HQL Queries

Module 23: JUnit - Mockito Framework (3 hrs)
- Unit Testing with JUnit and Mocking with Mockito Framework

Module 24: Project (Until completed)
- Enterprise Capstone Project Implementation and Architecture

Module 25: Mock Interview (1 hr)
- Advance Java Mock Interview, Technical Assessment, and System Design`,

    python: `Module 1: Python Fundamentals & Data Structures
- Python Interpreter, Syntax, Variables, and Dynamic Typing
- Control Flow: Conditionals, Loops, and Loop Control Statements
- Built-in Collections: Lists, Tuples, Sets, and Dictionaries
- Comprehensions (List, Set, Dict), Slicing, and Built-in Functions

Module 2: Functions, Modules & Functional Programming
- Defining Functions, Parameters, *args, and **kwargs
- Scope Rules (LEGB), First-Class Functions, and Closures
- Lambda Functions, Map, Filter, and Reduce Operations
- Creating and Importing Modules, Standard Library Packages

Module 3: Object-Oriented Python & Design Patterns
- Classes, Instances, Attributes, and the '__init__' Constructor
- Inheritance, Method Resolution Order (MRO), and Polymorphism
- Magic Methods (__str__, __repr__, __len__, __getitem__)
- Properties, Getters, Setters, and Class vs Static Methods

Module 4: Error Handling, File Operations & Generators
- Try, Except, Else, and Finally Blocks, Custom Exceptions
- Working with Files: Text and Binary File I/O, Context Managers ('with')
- Iterators, Iterable Protocol, and Generator Functions ('yield')
- Decorators: Function Decorators and Decorators with Arguments

Module 5: Database Operations & Web Development
- Relational Database Operations using SQLite and PostgreSQL (psycopg2)
- Object Relational Mapping (ORM) with SQLAlchemy
- Building RESTful Web APIs using FastAPI / Flask
- Request Handling, Data Validation (Pydantic), and JSON Responses

Module 6: Advanced Topics & Capstone Project
- Concurrency: Threading, Multiprocessing, and Asyncio
- Data Manipulation and Analysis with Pandas and NumPy
- Unit Testing with Pytest and Mocking External Services
- Capstone Project: Production-Ready Asynchronous API Application`,

    cpp: `Module 1: C & C++ Fundamentals & Compilers (2 hrs)
- C/C++ Architecture, Preprocessor Directives, and Basic I/O

Module 2: Control Flow & Logic Statements (3 hrs)
- Conditional Branches, Loops, and Loop Control

Module 3: Functions, Storage Classes & Scope (2.5 hrs)
- Function Signatures, Call by Value/Reference, and Recursion

Module 4: Arrays, Memory Representation & Strings (3 hrs)
- Fixed Arrays, Multidimensional Buffers, and C-Style Strings

Module 5: Pointers & Dynamic Memory Management (4 hrs)
- Pointer Arithmetic, malloc, calloc, free, new, and delete

Module 6: Classes, Objects & Constructors (4 hrs)
- Object-Oriented Principles, Constructors, and Destructors

Module 7: Operator Overloading & Polymorphism (5 hrs)
- Function Overloading, Operator Overloading, and Virtual Tables

Module 8: Standard Template Library (STL) Containers (4 hrs)
- Vectors, Lists, Maps, Sets, and Generic Algorithms`,

    sql: `Module 1: Relational Database Concepts & Schema Design (2 hrs)
- RDBMS Fundamentals, Tables, Primary Keys, and Foreign Keys

Module 2: DDL Statements & Data Types (3 hrs)
- CREATE, ALTER, DROP, TRUNCATE, and Column Constraints

Module 3: DML Operations & Data Manipulation (2 hrs)
- INSERT, UPDATE, DELETE, and Transactional Integrity

Module 4: Filtering, Sorting & Expressions (3 hrs)
- SELECT Queries, WHERE Clauses, Operators, and ORDER BY

Module 5: Aggregate Calculations & Group Summaries (3 hrs)
- COUNT, SUM, AVG, MIN, MAX, GROUP BY, and HAVING

Module 6: Multi-Table Joins & Relationships (4 hrs)
- INNER JOIN, LEFT JOIN, RIGHT JOIN, and FULL OUTER JOIN

Module 7: Subqueries, Nested Queries & CTEs (3 hrs)
- Correlated Subqueries, IN, EXISTS, and Common Table Expressions

Module 8: Database Integrity, Views & Optimization (4 hrs)
- Indexes, Views, Stored Procedures, and Query Optimization`,

    react: `Module 1: Modern Web Standards, HTML5 & CSS Layouts (2 hrs)
- Semantic HTML, Responsive Design, and CSS Grid/Flexbox

Module 2: JavaScript ES6+ Core & DOM Manipulation (3 hrs)
- Arrow Functions, Destructuring, Promises, and DOM Events

Module 3: React Architecture & Component Foundations (3 hrs)
- JSX, Component Trees, Props, and Pure Rendering

Module 4: State Management & Component Lifecycle (4 hrs)
- useState, useEffect, and Controlled Input Forms

Module 5: Advanced Hooks & Performance Optimization (3 hrs)
- useContext, useReducer, useMemo, and useCallback

Module 6: API Integration & Fullstack Project (5 hrs)
- REST API Consumption, Error Boundaries, and Production Build`,

    datascience: `Module 1: Data Science Foundations & Python Environment (2 hrs)
- Python for Data Science, Jupyter Notebooks, and Virtual Envs

Module 2: Numerical Computing with NumPy (3 hrs)
- Arrays, Vectorization, Broadcasting, and Linear Algebra

Module 3: Data Analysis & Manipulation with Pandas (4 hrs)
- Series, DataFrames, Data Cleaning, and Groupby Aggregations

Module 4: Data Visualization & Exploratory Data Analysis (3 hrs)
- Matplotlib, Seaborn, Histograms, and Scatter Plots

Module 5: Machine Learning Algorithms & Scikit-Learn (5 hrs)
- Supervised Learning, Regression, Classification, and Metrics

Module 6: Capstone Model Deployment & Evaluation (4 hrs)
- Hyperparameter Tuning, Cross-Validation, and Model Serving`
  };

  if (domainCurriculums[resolvedKey]) {
    return domainCurriculums[resolvedKey];
  }
  if (domainCurriculums[normKey]) {
    return domainCurriculums[normKey];
  }

  return `Module 1: Foundational Principles & Architecture of ${title}
- Overview of ${title}, Core Concepts, and Development Environment
- Core Syntax, Primitives, Variables, and Operational Foundations
- Standard Workflows, Best Practices, and Tooling Setup
- Guided Milestone Exercise and Practical Fundamentals

Module 2: Core Components & Functional Logic
- Structural Design, Modular Components, and Data Handling
- Execution Control Flow, Error Recovery, and Validation Logic
- Reusable Modules, Standard Library Integration, and Utilities
- Hands-on Lab: Core Component Implementation

Module 3: Advanced Patterns & Data Operations
- Advanced Technical Paradigms, State Management, and Architecture
- Persistent Storage, Database Integration, and API Communication
- Asynchronous Processing, Performance Optimization, and Security
- Hands-on Lab: Scalable Data Pipelines & Services

Module 4: Testing, Verification & Quality Assurance
- Unit Testing, Integration Testing, and Automated Verification
- Code Quality, Static Analysis, and Defensive Programming
- CI/CD Deployment Workflows and Production Readiness
- Milestone Lab: Comprehensive Test Suite & Validation

Module 5: Production Capstone Project
- End-to-End System Design and Domain Architecture
- Full Feature Implementation covering all Course Modules
- Real-world Deployment, Documentation, and Optimization
- Comprehensive Technical Assessment & Interview Readiness`;
}

/**
 * Native pure-Node PDF text extractor fallback (for serverless environments where pdf-parse worker/canvas fails).
 * Decompresses FlateDecode streams with zlib and extracts text from Tj / TJ / hex operators.
 */
function extractPdfTextNative(buffer) {
  const zlib = require('zlib');
  if (!buffer || !Buffer.isBuffer(buffer)) return '';

  const unescapePdfString = (str) => {
    let out = '';
    for (let i = 0; i < str.length; i++) {
      if (str[i] === '\\' && i + 1 < str.length) {
        const next = str[i + 1];
        if (next === 'n') { out += '\n'; i++; }
        else if (next === 'r') { out += '\r'; i++; }
        else if (next === 't') { out += '\t'; i++; }
        else if (next === 'b') { out += '\b'; i++; }
        else if (next === 'f') { out += '\f'; i++; }
        else if (next === '(' || next === ')' || next === '\\') { out += next; i++; }
        else if (/[0-7]/.test(next)) {
          const oct = str.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)[0];
          out += String.fromCharCode(parseInt(oct, 8));
          i += oct.length;
        } else {
          out += next;
          i++;
        }
      } else {
        out += str[i];
      }
    }
    return out;
  };

  const decodeUtf16Hex = (hex) => {
    const clean = hex.replace(/\s+/g, '');
    if (!clean) return '';
    const buf = Buffer.from(clean.length % 2 === 1 ? clean + '0' : clean, 'hex');
    if (buf.length >= 2 && buf.length % 2 === 0) {
      let s = '';
      for (let i = 0; i + 1 < buf.length; i += 2) {
        const code = (buf[i] << 8) | buf[i + 1];
        if (code > 0) s += String.fromCharCode(code);
      }
      return s;
    }
    return buf.toString('latin1');
  };

  const raw = buffer.toString('latin1');

  // Step 1: Parse all ToUnicode CMap streams (by PDF objId and merged fallback)
  const cmapsByObj = new Map();
  const mergedCmap = new Map();
  const objStreamRe = /(\d+)\s+\d+\s+obj\b[\s\S]{0,600}?stream\r?\n([\s\S]*?)\r?\n?endstream/g;
  const parseCmapContent = (cmapText) => {
    const map = new Map();
    const bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g;
    let bfc;
    while ((bfc = bfcharRe.exec(cmapText)) !== null) {
      const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
      let pr;
      while ((pr = pairRe.exec(bfc[1])) !== null) {
        const src = pr[1].toUpperCase().padStart(4, '0');
        const dst = decodeUtf16Hex(pr[2]);
        if (dst) { map.set(src, dst); mergedCmap.set(src, dst); }
      }
    }
    const bfrangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
    let bfr;
    while ((bfr = bfrangeRe.exec(cmapText)) !== null) {
      const rangeRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]+)\])/g;
      let rg;
      while ((rg = rangeRe.exec(bfr[1])) !== null) {
        const start = parseInt(rg[1], 16);
        const end = parseInt(rg[2], 16);
        if (rg[3]) {
          let dstCode = parseInt(rg[3], 16);
          for (let c = start; c <= end && (c - start) <= 512; c++, dstCode++) {
            const src = c.toString(16).toUpperCase().padStart(4, '0');
            const ch = String.fromCharCode(dstCode);
            map.set(src, ch);
            mergedCmap.set(src, ch);
          }
        } else if (rg[4]) {
          const arrHex = rg[4].match(/<([0-9a-fA-F]+)>/g) || [];
          for (let idx = 0; idx < arrHex.length && (start + idx) <= end; idx++) {
            const src = (start + idx).toString(16).toUpperCase().padStart(4, '0');
            const dst = decodeUtf16Hex(arrHex[idx].slice(1, -1));
            if (dst) { map.set(src, dst); mergedCmap.set(src, dst); }
          }
        }
      }
    }
    return map;
  };

  let om;
  while ((om = objStreamRe.exec(raw)) !== null) {
    const objId = om[1];
    const sBuf = Buffer.from(om[2], 'latin1');
    let dec = '';
    try { dec = zlib.inflateSync(sBuf).toString('latin1'); } catch (_) {
      try { dec = zlib.inflateRawSync(sBuf).toString('latin1'); } catch (__) { dec = om[2]; }
    }
    if (dec.includes('beginbfchar') || dec.includes('beginbfrange')) {
      cmapsByObj.set(objId, parseCmapContent(dec));
    }
  }

  // Map font names (/F1, /F2, ...) -> CMap via /ToUnicode <objId> 0 R
  const fontCmaps = new Map();
  const fontRefRe = /\/(F\d+)\s+(\d+)\s+\d+\s+R/g;
  const fontObjToUnicode = new Map();
  const toUniObjRe = /(\d+)\s+\d+\s+obj\b[\s\S]{0,800}?\/ToUnicode\s+(\d+)\s+\d+\s+R/g;
  let tu;
  while ((tu = toUniObjRe.exec(raw)) !== null) {
    fontObjToUnicode.set(tu[1], tu[2]);
  }
  let fr;
  while ((fr = fontRefRe.exec(raw)) !== null) {
    const cmapObjId = fontObjToUnicode.get(fr[2]);
    if (cmapObjId && cmapsByObj.has(cmapObjId)) {
      fontCmaps.set(fr[1], cmapsByObj.get(cmapObjId));
    }
  }

  const decodeHexPdfString = (hex, activeFont) => {
    const clean = hex.replace(/\s+/g, '').toUpperCase();
    if (!clean) return '';
    const cmap = (activeFont && fontCmaps.get(activeFont)) || mergedCmap;
    if (cmap && cmap.size > 0 && clean.length >= 4 && clean.length % 4 === 0) {
      let mapped = '';
      let hits = 0;
      for (let i = 0; i < clean.length; i += 4) {
        const code = clean.slice(i, i + 4);
        if (cmap.has(code)) {
          mapped += cmap.get(code);
          hits++;
        } else {
          const fallbackCode = parseInt(code, 16);
          if (fallbackCode >= 32 && fallbackCode <= 126) mapped += String.fromCharCode(fallbackCode);
        }
      }
      if (hits > 0) return mapped;
    }
    const buf = Buffer.from(clean.length % 2 === 1 ? clean + '0' : clean, 'hex');
    if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
      let s = '';
      for (let i = 2; i + 1 < buf.length; i += 2) {
        s += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
      }
      return s;
    }
    return buf.toString('latin1');
  };

  const streamRegex = /stream\r?\n([\s\S]*?)\r?\n?endstream/g;
  const extractedChunks = [];

  let match;
  while ((match = streamRegex.exec(raw)) !== null) {
    const streamStr = match[1];
    const streamBuf = Buffer.from(streamStr, 'latin1');
    let content = '';
    try {
      content = zlib.inflateSync(streamBuf).toString('latin1');
    } catch (_) {
      try {
        content = zlib.inflateRawSync(streamBuf).toString('latin1');
      } catch (__) {
        content = streamStr;
      }
    }

    if (!content.includes('BT') && !content.includes('Tj') && !content.includes('TJ')) continue;

    // Extract text tokens in order from BT...ET or whole stream, tracking active font /F...
    const opRegex = /\/(F\d+)\s+[\d.]+\s+Tf|\(((?:\\.|[^\\()])*)\)\s*(?:Tj|'|")|\[((?:[^\[\]]|\((?:\\.|[^\\()])*\)|<[0-9a-fA-F\s]*>)*)\]\s*TJ|<([0-9a-fA-F\s]+)>\s*Tj|\b(T\*|Td|TD|Tm|ET)\b/g;
    let lineBuf = '';
    let activeFont = null;
    let op;
    while ((op = opRegex.exec(content)) !== null) {
      if (op[1] !== undefined) {
        activeFont = op[1];
      } else if (op[2] !== undefined) {
        lineBuf += unescapePdfString(op[2]);
      } else if (op[3] !== undefined) {
        const arr = op[3];
        const elemRe = /\(((?:\\.|[^\\()])*)\)|<([0-9a-fA-F\s]+)>|(-?\d+(?:\.\d+)?)/g;
        let el;
        while ((el = elemRe.exec(arr)) !== null) {
          if (el[1] !== undefined) lineBuf += unescapePdfString(el[1]);
          else if (el[2] !== undefined) lineBuf += decodeHexPdfString(el[2], activeFont);
          else if (el[3] !== undefined && Number(el[3]) < -120) lineBuf += ' ';
        }
      } else if (op[4] !== undefined) {
        lineBuf += decodeHexPdfString(op[4], activeFont);
      } else if (op[5]) {
        if (lineBuf.trim()) {
          extractedChunks.push(lineBuf.trim());
          lineBuf = '';
        }
      }
    }
    if (lineBuf.trim()) extractedChunks.push(lineBuf.trim());
  }

  return extractedChunks.join('\n').trim();
}

/**
 * 1. Extract plain text from PDF buffer
 * Extracts clean, human-readable text using pdf-parse, with native zlib fallback.
 * Strictly performs line-by-line validation, rejecting PDF stream headers, binary noise,
 * and encrypted glyph artifacts.
 */
async function extractTextFromPdf(buffer) {
  if (!buffer || !Buffer.isBuffer(buffer)) return '';
  let rawExtracted = '';

  // Strategy 1: Modern pdf-parse class constructor (v2+) or classic function
  try {
    const pdfParseModule = require('pdf-parse');
    if (pdfParseModule && pdfParseModule.PDFParse) {
      const parser = new pdfParseModule.PDFParse({ data: buffer, verbosity: 0 });
      const res = await parser.getText();
      let txt = '';
      if (res && Array.isArray(res.pages) && res.pages.length > 0) {
        txt = res.pages.map(p => (p && p.text) ? p.text : '').join('\n\n').trim();
      } else if (res && res.text) {
        txt = res.text.trim();
      } else if (typeof res === 'string') {
        txt = res.trim();
      }
      await parser.destroy().catch(() => {});
      if (txt) rawExtracted = txt;
    } else if (typeof pdfParseModule === 'function') {
      const data = await pdfParseModule(buffer);
      if (data && data.text) rawExtracted = data.text.trim();
    } else if (pdfParseModule && typeof pdfParseModule.default === 'function') {
      const data = await pdfParseModule.default(buffer);
      if (data && data.text) rawExtracted = data.text.trim();
    }
  } catch (err) {
    console.warn('[PDFParse extraction error, trying native fallback]:', err.message);
  }

  // Strategy 2: Native pure-Node zlib stream text extraction fallback
  if (!rawExtracted || !rawExtracted.trim()) {
    try {
      rawExtracted = extractPdfTextNative(buffer);
    } catch (nativeErr) {
      console.warn('[Native PDF extraction error]:', nativeErr.message);
    }
  }

  if (!rawExtracted || !rawExtracted.trim()) {
    return '';
  }

  // Pre-filter: strip XML metadata blocks and unprintable control characters
  let sanitized = rawExtracted
    .replace(/<x:xmpmeta[\s\S]*?<\/x:xmpmeta>/gi, '')
    .replace(/<rdf:RDF[\s\S]*?<\/rdf:RDF>/gi, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]/g, ' ');

  // Line-by-line validation: reject lines containing PDF headers, binary noise, or unparsed stream tokens
  const rawLines = sanitized.split(/\r?\n/);
  const cleanLines = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Reject PDF stream markers or header lines
    if (/%?PDF-[\d.]+/i.test(trimmed)) continue;
    if (/^%[A-Z0-9_\-+]{2,}/i.test(trimmed)) continue;
    if (/\b(?:xref|endobj|trailer|startxref|flatedecode|fontfile|fontdescriptor)\b/i.test(trimmed)) continue;

    // Strip inline PDF header artifacts if they appear inside a line
    const strippedLine = trimmed.replace(/%?PDF-[\d.]+[^\r\n]*/gi, '').trim();
    if (!strippedLine) continue;

    // Line-level noise rejection
    if (isCorruptedOrNoise(strippedLine)) {
      continue;
    }

    cleanLines.push(strippedLine);
  }

  if (cleanLines.length < 2) {
    return '';
  }

  const finalCleanText = cleanLines.join('\n').trim();
  if (!isReadableSyllabusText(finalCleanText)) {
    return '';
  }

  return finalCleanText;
}

/**
 * Helper: Detect and skip table header lines
 */
function isTableHeaderLine(line) {
  if (!line) return true;
  const l = line.toLowerCase().trim();
  if (l.startsWith('s.no') || l.startsWith('sno') || l.startsWith('sl.no') || l === 's.no.' || l === '#' || l === 'no.') return true;
  if (l.includes('s.no') && (l.includes('description') || l.includes('duration') || l.includes('topic'))) return true;
  if (/^(?:s\.?no\.?|sl\.?no\.?|serial no\.?|no\.?|#)\s*[\t\s|.-]*\s*(?:description|topic|module|title|subject)\s*[\t\s|.-]*\s*(?:duration|hours?|hrs?|time)?$/i.test(l)) return true;
  if (/^(?:python|java|cpp|c\+\+|react|web|node|data science)\s+syllabus$/i.test(l)) return true;
  if (/\b(?:course\s*fees?|tuition\s*fees?|fee\s*structure|total\s*fees?|course\s*duration)\b/i.test(l)) return true;
  if (/^(?:rs\.?|inr|₹|\$)\s*[\d,.\s\/-]+$/i.test(l)) return true;
  return false;
}

/**
 * Helper: Combine table cells split across lines by pdf-parse
 */
function normalizeTableLines(rawText) {
  if (!rawText || !rawText.trim()) return [];
  const rawLines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const lines = [];
  const durOnlyRe = /^(?:\d+(?:\.\d+)?\s*(?:hrs?|hours?|h|mins?|minutes?)|Until\s+completed|-)$/i;

  for (let i = 0; i < rawLines.length; i++) {
    const l1 = rawLines[i];
    const l2 = rawLines[i + 1];
    const l3 = rawLines[i + 2];

    // Case 1: pdf-parse / native split 3 columns into 3+ lines: "1", "Introduction to Python", ..., "3 hrs" (or "Until completed")
    if (/^\d{1,3}[.)]?$/.test(l1) && l2 && !/^\d{1,3}[.)]?$/.test(l2)) {
      const parts = [l1.replace(/[.)]$/, '')];
      let j = i + 1;
      let joined = false;
      while (j < rawLines.length && (j - i) <= 5) {
        const cur = rawLines[j];
        if (/^\d{1,3}[.)]?$/.test(cur)) break;
        parts.push(cur);
        if (durOnlyRe.test(cur)) {
          lines.push(parts.join(' '));
          i = j;
          joined = true;
          break;
        }
        j++;
      }
      if (joined) continue;
      // Case 2: 2 columns without duration: "1", "Introduction to React"
      if (!durOnlyRe.test(l2)) {
        lines.push(`${l1.replace(/[.)]$/, '')} ${l2}`);
        i += 1;
        continue;
      }
    }
    // Case 3: Pipe or multi-tab delimited row -> normalize separators to single spaces while keeping duration at end
    if (l1.includes('|') || l1.includes('\t')) {
      const cells = l1.split(/\||\t+/).map(c => c.trim()).filter(Boolean);
      lines.push(cells.join(' '));
    } else {
      lines.push(l1);
    }
  }

  return lines;
}

/**
 * 2. Parse syllabus text and intelligently split into modules.
 * Strictly preserves the original syllabus topics from uploaded PDF.
 * Never creates unnecessary nested subtopics or artificial filler modules.
 */
function splitTextIntoModules(rawText, domainKey = 'general') {
  if (!rawText || !rawText.trim()) {
    return [];
  }

  // 1. Clean repetitive institute headers, addresses, fees, and footer text
  let cleaned = rawText
    .replace(/STACK\s+QUEUE[\s\S]*?(?:Salem(?:\s*-\s*\d+)?|636010|Tamil\s+Nadu(?:\s*\d+)?)/gi, '\n')
    .replace(/(?:First\s+Floor|Calicut|Sankari\s+Main\s+R(?:oa)?d|Kondalampatti|bus\s+stop\s+opp\.?|Salem\s*-\s*\d+|Kalikottai|Sandaipet|Tamil\s+Nadu|636010)/gi, ' ')
    .replace(/\bCourse\s+Fees?\s*(?::\s*)?(?:(?:\bRs\.?|\bINR|₹|\$)\s*[\d\s,.]+(?:\/\s*-?)?)?/gi, ' ')
    .replace(/\b(?:Tuition\s+Fees?|Total\s+Fees?|Fee\s+Structure)\s*(?::\s*)?(?:(?:\bRs\.?|\bINR|₹|\$)\s*[\d\s,.]+(?:\/\s*-?)?)?/gi, ' ')
    .replace(/(?:\bRs\.?|\bINR|₹)\s*[\d,]+(?:\.\d+)?\s*(?:\/-)?/gi, ' ')
    .replace(/Course\s+Duration\s*(?::\s*)?[\d+.\s]*(?:hours?|hrs?)?/gi, ' ')
    .replace(/(?:ADVANCE|CORE|FULL\s+STACK)?\s*(?:JAVA|PYTHON|REACT|WEB|NODE|ANGULAR|C\+\+|CPP|MONGODB|FULL\s+STACK\s+WEB\s+DEVELOPMENT)?\s*(?:\([^)]*\))?\s*SYLLABUS/gi, ' ')
    .replace(/S\.?No\.?\s*Description\s*Duration/gi, '\n')
    .replace(/Two\s+or\s+Three\s+projects\s+will\s+be\s+done[\s\S]*$/gi, '')
    .replace(/\b636010\b/g, ' ')
    .replace(/\\+/g, ')') // Fix escaped parentheses from pdf-parse like (Hypertext Markup Language\
    .trim();

  // Normalize split digits like '1 6 Structure' -> '16 Structure', '2 1 Memory' -> '21 Memory'
  cleaned = cleaned.replace(/(?:^|\s)(\d)\s+(\d)(?=\s+[A-Za-z])/g, ' $1$2');

  // Strip HR numbers (hr1., hr6.), Task/Concept Primer labels, and Session/Schedule labels before module splitting
  cleaned = cleaned
    .replace(/\bTask[ \t]*\d+[ \t]*[—–\-:]?[ \t]*/gi, ' ')
    .replace(/\b(?:Concept[ \t]+Primer|Basic[ \t]+Implementation|Structured[ \t]+Practice|Hands-on[ \t]+Lab|Module[ \t]+Mastery)[ \t]*[:—–\-]?[ \t]*/gi, ' ')
    .replace(/\bhr[ \t]*\d+[.):\-]?[ \t]*/gi, ' ')
    .replace(/\b(?:Session|Schedule|Day|Week|Slot|Lecture)[ \t]*\d+[.):\-]?[ \t]*/gi, ' ')
    .replace(/[ \t]{2,}/g, ' ');

  // 2A-HIERARCHICAL: Line-by-line Section Heading + Numbered Topics Parser
  // Preserves exact PDF hierarchy (e.g. "Front End Technologies" -> topics 1..15, "Databases" -> topics 1..10)
  const rawSectionLines = normalizeTableLines(cleaned);
  const mergedLines = [];
  const durEndRe = /\b(\d+(?:\.\d+)?[ \t]*(?:hrs?|hours?|mins?|minutes?)|Until[ \t]+completed)\s*$/i;
  const numStartRe = /^\d{1,3}\s*[.)]?\s+(?=[A-Za-z])/;

  for (let i = 0; i < rawSectionLines.length; i++) {
    const line = rawSectionLines[i];
    if (isTableHeaderLine(line) || isMetadataOnly(line) || isCorruptedOrNoise(line)) continue;
    const prev = mergedLines[mergedLines.length - 1];
    // Join wrapped continuation line onto previous numbered topic if previous didn't end with duration
    if (
      prev &&
      numStartRe.test(prev) &&
      !durEndRe.test(prev) &&
      !numStartRe.test(line) &&
      (durEndRe.test(line) || /^[a-z(]/.test(line))
    ) {
      mergedLines[mergedLines.length - 1] = `${prev} ${line}`.replace(/\s{2,}/g, ' ').trim();
    } else {
      mergedLines.push(line);
    }
  }

  // Check if there are >= 2 section headings followed by numbered topics
  const sectionCandidates = [];
  let currentSec = null;
  for (let i = 0; i < mergedLines.length; i++) {
    const line = mergedLines[i];
    const isNumbered = numStartRe.test(line);
    const hasDurationEnd = durEndRe.test(line);

    if (!isNumbered && !hasDurationEnd && line.length >= 3 && line.length <= 70) {
      // Look ahead to see if numbered topics follow
      const nextLine = mergedLines[i + 1] || '';
      if (numStartRe.test(nextLine)) {
        if (currentSec && currentSec.topics.length > 0) sectionCandidates.push(currentSec);
        currentSec = {
          title: sanitizeTopicString(line, line),
          topics: [],
          subtitles: [],
          totalMinutes: 0
        };
        continue;
      }
    }

    if (currentSec && isNumbered) {
      let body = line.replace(durEndRe, (m, d) => {
        const numMatch = d.match(/(\d+(?:\.\d+)?)/);
        if (numMatch) {
          const val = parseFloat(numMatch[1]);
          currentSec.totalMinutes += /min/i.test(d) ? val : val * 60;
        }
        return '';
      }).trim();

      // Split multiple numbered topics if accidentally combined on one line (e.g. "6. NoSQL Databases , 7. Introduction to NoSQL")
      const parts = body.split(/,\s*(?=\d{1,3}\s*[.)]\s+)/);
      for (const part of parts) {
        const { title: tTitle, subtitle: tSub } = extractTitleAndSubtitle(part);
        const cleanT = sanitizeTopicString(tTitle || part, '');
        if (cleanT && cleanT.length >= 2 && !isMetadataOnly(cleanT) && !isCorruptedOrNoise(cleanT)) {
          currentSec.topics.push(cleanT);
          if (tSub) currentSec.subtitles.push(tSub);
        }
      }
    }
  }
  if (currentSec && currentSec.topics.length > 0) sectionCandidates.push(currentSec);

  if (sectionCandidates.length >= 2) {
    return sectionCandidates.map((sec, idx) => {
      const hrs = Math.max(1, Math.round(sec.totalMinutes / 60));
      const uniqueTopics = Array.from(new Set(sec.topics));
      return finalizeModule({
        order: idx + 1,
        title: sec.title,
        duration: `${hrs} ${hrs === 1 ? 'hr' : 'hrs'}`,
        description: `Comprehensive module covering ${uniqueTopics.slice(0, 4).join(', ')}.`,
        topics: uniqueTopics,
        subtitles: sec.subtitles
      });
    });
  }

  // 2A. PRIMARY FLAT STRATEGY: Sequential entries with explicit durations (e.g., 1 Introduction to C++ 3 hrs ... 22 Templates 12 hrs)
  // Note: Never match the number inside "3 hrs" as the next entry's order number!
  const flatCleaned = cleaned.replace(/\s+/g, ' ').trim();
  const entryWithDurationRegex = /(?:^|\s)(\d{1,2})\s*[.)]?\s+([A-Za-z][A-Za-z0-9\s()&/,\-–—+.#]+?)\s*(\d+(?:\.\d+)?\s*(?:hrs?|hours?|mins?|minutes?)|Until\s+completed)(?=\s+\d{1,2}\b|$)/gi;
  const durationModules = [];
  let dm;

  while ((dm = entryWithDurationRegex.exec(flatCleaned)) !== null) {
    const order = parseInt(dm[1], 10);
    const rawCandidate = dm[2].replace(/^[-–—:\s|,]+|[-–—:\s|,]+$/g, '').trim();
    const duration = dm[3].replace(/\s+/g, ' ').trim();

    const { title: extractedTitle, subtitle: extractedSubtitle } = extractTitleAndSubtitle(rawCandidate);
    const cleanT = sanitizeTopicString(extractedTitle || rawCandidate, '');

    if (cleanT && cleanT.length >= 2 && !isMetadataOnly(cleanT) && !isCorruptedOrNoise(cleanT)) {
      const modTopics = extractedSubtitle ? [cleanT, extractedSubtitle] : [cleanT];
      const modDesc = extractedSubtitle
        ? `${cleanT} — ${extractedSubtitle}`
        : `Comprehensive module covering ${cleanT}.`;
      durationModules.push(finalizeModule({
        order: durationModules.length + 1,
        title: cleanT,
        duration: duration || '1 hr',
        description: modDesc,
        topics: modTopics
      }));
    }
  }

  if (durationModules.length >= 2) {
    return durationModules;
  }

  // 2B. SECONDARY STRATEGY: Sequential numbered syllabus entries with sub-topics (e.g., 1. Java Enum ... 25. Mock Interview)
  const entryRegex = /(?:^|\s)(\d{1,3})\s*[.)]\s+([\s\S]*?)(?=(?:\s\d{1,3}\s*[.)]\s+|$))/g;
  const numberedModules = [];
  let m;

  while ((m = entryRegex.exec(cleaned)) !== null) {
    const order = parseInt(m[1], 10);
    let body = m[2].trim();

    // Strip any residual header fragments inside the body
    body = body
      .replace(/STACK\s+QUEUE[\s\S]*?(?:Salem(?:\s*-\s*\d+)?|636010|Tamil\s+Nadu(?:\s*\d+)?)/gi, '')
      .replace(/(?:First\s+Floor|Calicut|Sankari\s+Main\s+R(?:oa)?d|Kondalampatti|bus\s+stop\s+opp\.?|Salem\s*-\s*\d+|Kalikottai|Sandaipet|Tamil\s+Nadu|636010)/gi, '')
      .replace(/\b(?:Salem|Tamil\s+Nadu|636010)\b/gi, '')
      .trim();

    // Duration extraction from end of entry: e.g. "30 mins", "1 hr", "1.5 hrs", "5 hrs", "Until completed", "-"
    let duration = '';
    const durRegex = /\b(\d+(?:\.\d+)?\s*(?:hrs?|hours?|mins?|minutes?|hr\s*s)|U\s*ntil\s*completed|-)\s*$/i;
    const durMatch = body.match(durRegex);
    if (durMatch) {
      duration = durMatch[1].replace(/\s+/g, ' ').replace(/hr s/i, 'hrs').trim();
      body = body.slice(0, durMatch.index).trim();
    }

    if (duration.toLowerCase().includes('until')) {
      duration = 'Until completed';
    } else if (duration === '-') {
      duration = '1 hr';
    }

    // Separate primary title from sub-bullets / topics
    const bodyLines = body.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    let title = '';
    const extractedTopics = [];

    for (const bLine of bodyLines) {
      if (/%?PDF-[\d.]+/i.test(bLine) || isCorruptedOrNoise(bLine)) continue;

      if (bLine.startsWith('-') || bLine.startsWith('•') || bLine.startsWith('*')) {
        const cleanT = sanitizeTopicString(bLine.replace(/^[-•*\s]+/, '').trim(), '');
        if (cleanT && cleanT.length > 2 && !isCorruptedOrNoise(cleanT)) extractedTopics.push(cleanT);
      } else if (!title) {
        const cleanCandidate = sanitizeTopicString(bLine.replace(/^[-–—:\s|,]+|[-–—:\s|,]+$/g, '').trim(), '');
        if (cleanCandidate && cleanCandidate.length > 2 && !isCorruptedOrNoise(cleanCandidate)) {
          title = cleanCandidate;
        }
      } else {
        const cleanT = sanitizeTopicString(bLine, '');
        if (cleanT && cleanT.length > 2 && !isCorruptedOrNoise(cleanT)) extractedTopics.push(cleanT);
      }
    }

    if (!title && bodyLines.length > 0) {
      for (const bl of bodyLines) {
        if (!/%?PDF-[\d.]+/i.test(bl) && !isCorruptedOrNoise(bl)) {
          const cT = sanitizeTopicString(bl.replace(/^[-•*–—:\s|,]+/, '').trim(), '');
          if (cT && cT.length > 2 && !isCorruptedOrNoise(cT)) {
            title = cT;
            break;
          }
        }
      }
    }
    title = (title || '').replace(/\bDeploymen\s+t\b/gi, 'Deployment');

    const finalTopics = extractedTopics.length > 0 ? extractedTopics : (title ? [title] : []);

    if (title && title.length > 1 && !isCorruptedOrNoise(title)) {
      const cleanDesc = extractedTopics.length > 0
        ? `Comprehensive module covering ${extractedTopics.join(', ').slice(0, 160)}.`
        : `Comprehensive module covering ${title}.`;

      numberedModules.push(finalizeModule({
        order,
        title,
        duration: duration || '1 hr',
        description: cleanDesc,
        topics: finalTopics
      }));
    }
  }

  // If numbered entries were detected (e.g. 25 Advance Java entries), return them directly!
  if (numberedModules.length >= 2) {
    // Sort by order to guarantee original syllabus sequence
    numberedModules.sort((a, b) => a.order - b.order);
    return numberedModules;
  }

  // 3. SECONDARY STRATEGY: Line-by-line Module Header or Table Row parsing
  const lines = normalizeTableLines(cleaned);
  const modules = [];

  const moduleHeaderRegex = /^(?:module|unit|chapter|week|section|part)\s*(\d+)[:\s.-]*(.*)$/i;
  const tableRowRegex = /^(\d+)[\t\s|.-]+([A-Za-z0-9\s&,/()\--]+?)(?:[\t\s|.-]+\d+\s*(?:hrs?|hours?|h|mins?|minutes?))?$/i;

  let currentModule = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isTableHeaderLine(line)) continue;

    const matchModule = line.match(moduleHeaderRegex);
    const matchTableRow = !matchModule && line.match(tableRowRegex);

    if (matchModule || matchTableRow) {
      if (currentModule && currentModule.title) {
        modules.push(finalizeModule(currentModule));
      }

      const rawNum = matchModule ? matchModule[1] : matchTableRow[1];
      const modOrder = parseInt(rawNum, 10);
      let rawTitle = matchModule ? matchModule[2] : matchTableRow[2];

      rawTitle = (rawTitle || '').replace(/\b\d+\s*(?:hrs?|hours?|h|mins?|minutes?)\b/gi, '').replace(/^[-–—:\s|]+|[-–—:\s|]+$/g, '').trim();

      if (!rawTitle || rawTitle.length < 2) {
        rawTitle = `Module ${modOrder}`;
      }

      currentModule = {
        order: modOrder || modules.length + 1,
        title: rawTitle,
        duration: '1 hr',
        description: `Comprehensive module covering ${rawTitle}.`,
        topics: [rawTitle]
      };
    } else if (currentModule) {
      if (/%?PDF-[\d.]+/i.test(line) || isCorruptedOrNoise(line)) {
        continue;
      }
      if (line.startsWith('-') || line.startsWith('•') || line.startsWith('*') || /^\d+\.\d+/.test(line)) {
        const cleanTopic = sanitizeTopicString(line.replace(/^[-•*\d.]+\s*/, '').trim(), '');
        if (cleanTopic && cleanTopic.length > 2 && !isCorruptedOrNoise(cleanTopic)) {
          currentModule.topics.push(cleanTopic);
        }
      } else if (!currentModule.description || currentModule.description.startsWith('Comprehensive module')) {
        if (line.length > 15 && !line.match(/^\d+\s*hrs?/i) && !isCorruptedOrNoise(line)) {
          const cleanDesc = sanitizeTopicString(line, `Comprehensive module covering ${currentModule.title}.`);
          if (cleanDesc && !isCorruptedOrNoise(cleanDesc)) {
            currentModule.description = cleanDesc;
          }
        }
      } else if (line.length > 3 && line.length < 80 && !line.match(/^\d+\s*hrs?/i) && !isCorruptedOrNoise(line)) {
        const cleanT = sanitizeTopicString(line, '');
        if (cleanT && cleanT.length > 2 && !isCorruptedOrNoise(cleanT)) {
          currentModule.topics.push(cleanT);
        }
      }
    }
  }

  if (currentModule && currentModule.title) {
    modules.push(finalizeModule(currentModule));
  }

  if (modules.length === 0) {
    return segmentDynamicModulesFromLines(lines);
  }

  return modules;
}

const {
  isCorruptedOrNoise,
  isMetadataOnly,
  extractTitleAndSubtitle,
  sanitizeTopicString,
  KNOWN_VALID_TERMS,
  KNOWN_PROGRAMMING_ACRONYMS
} = require('./syllabusTextSanitizer');

function finalizeModule(m) {
  const { title: splitTitle, subtitle: splitSub } = extractTitleAndSubtitle(m.title || '');
  const cleanTitle = sanitizeTopicString(splitTitle || m.title, `Module ${m.order}`);
  let cleanDesc = (m.description || '').trim();

  // Guard against unparsed raw text, address headers, fees, or overly long blobs in descriptions
  if (
    !cleanDesc ||
    isCorruptedOrNoise(cleanDesc) ||
    isMetadataOnly(cleanDesc) ||
    cleanDesc.length > 250 ||
    /STACK\s+QUEUE|Salem|Calicut|Kondalampatti|Course\s+Fees|S\.No\./i.test(cleanDesc) ||
    cleanDesc.includes('\n')
  ) {
    cleanDesc = splitSub
      ? `${cleanTitle} — ${splitSub}`
      : `Comprehensive module covering ${cleanTitle}.`;
  }

  const rawTopics = [...(m.topics || []), ...(splitSub ? [splitSub] : [])];
  const cleanTopics = Array.from(new Set(
    rawTopics
      .map(t => {
        const { title: subT, subtitle: subS } = extractTitleAndSubtitle(String(t || ''));
        return sanitizeTopicString(subT || subS || t, '');
      })
      .filter(t => t && !isMetadataOnly(t) && !isCorruptedOrNoise(t) && t.length >= 2 && !/STACK\s+QUEUE|Salem|Calicut|Kondalampatti/i.test(t))
  ));

  return {
    order: m.order,
    title: cleanTitle.length >= 2 ? cleanTitle : `Module ${m.order}`,
    duration: m.duration || '1 hr',
    description: cleanDesc || `Comprehensive module covering ${cleanTitle}.`,
    topics: cleanTopics.length > 0 ? cleanTopics : [cleanTitle]
  };
}

/**
 * Dynamic module generator from syllabus lines when no "Module X" headers or numbered entries exist.
 * Synthesizes modules and topics directly from the actual uploaded text lines.
 * NEVER uses hardcoded course-template fallbacks (Java, Python, C++, React).
 */
function segmentDynamicModulesFromLines(lines) {
  if (!lines || lines.length === 0) return [];

  // Filter and sanitize lines, removing binary noise, header lines, and metadata
  const cleanLines = lines
    .map(l => sanitizeTopicString(l, ''))
    .filter(l => l && l.length >= 3 && !isTableHeaderLine(l));

  if (cleanLines.length === 0) return [];

  // If there are very few lines (1 to 4), create modules directly from each line
  if (cleanLines.length <= 4) {
    return cleanLines.map((line, idx) => ({
      order: idx + 1,
      title: line,
      duration: '1 hr',
      description: `Comprehensive module covering ${line}.`,
      topics: [line]
    }));
  }

  // Determine optimal number of modules (between 3 and 8)
  const targetModuleCount = Math.min(8, Math.max(3, Math.ceil(cleanLines.length / 5)));
  const chunkSize = Math.max(2, Math.ceil(cleanLines.length / targetModuleCount));
  const modules = [];

  for (let i = 0; i < cleanLines.length; i += chunkSize) {
    const chunk = cleanLines.slice(i, i + chunkSize);
    if (chunk.length === 0) continue;

    const order = modules.length + 1;
    // Derive a clean, descriptive title from the first topic or two topics in this chunk
    let title = chunk[0];
    if (title.length < 25 && chunk[1] && chunk[1].length < 25) {
      title = `${chunk[0]} & ${chunk[1]}`;
    }
    if (title.length > 70) {
      title = title.slice(0, 67) + '...';
    }

    modules.push({
      order,
      title,
      duration: '1 hr',
      description: `Comprehensive module covering ${chunk.join(', ').slice(0, 160)}.`,
      topics: chunk
    });
  }

  return modules;
}

/**
 * 3. Generate 10 to 15 strict module-scoped questions/tasks for each module
 */
function generateTasksForModule(mod, domainKey = 'java', questionsCount = 12, allModules = [], course = null, existingCourseQuestions = []) {
  const count = Math.min(15, Math.max(10, questionsCount));
  const cleanModTitle = sanitizeTopicString(mod.title, `Module ${mod.order || 1}`);
  const rawTopics = (mod.topics && mod.topics.length > 0) ? mod.topics : [cleanModTitle];
  const cleanTopics = rawTopics
    .map(t => sanitizeTopicString(t, cleanModTitle))
    .filter(t => t && !isCorruptedOrNoise(t) && t.length >= 2);
  const topics = cleanTopics.length > 0 ? cleanTopics : [cleanModTitle];

  const courseProfile = identifyCourse(course || { slug: domainKey, domain: domainKey, title: domainKey }, allModules);
  const scope = analyzeModuleScope(mod, allModules, course || { slug: domainKey, domain: domainKey, title: domainKey });

  // Content-first technology and compiler resolution
  const modContent = `${cleanModTitle} ${topics.join(' ')}`.toLowerCase();
  let normalizedCompiler = scope?.compilerId || scope?.language || 'javascript';
  let effectiveTech = scope?.technology || 'JavaScript';

  if (courseProfile?.subjectCategory === 'UI/UX Design' || modContent.includes('figma') || modContent.includes('ui/ux') || modContent.includes('ui ux') || `${course?.title || ''}`.toLowerCase().includes('figma')) {
    normalizedCompiler = 'DESIGN_WORKSPACE';
    effectiveTech = 'FIGMA';
  } else if (modContent.includes('mongo') || modContent.includes('nosql') || modContent.includes('bson')) {
    normalizedCompiler = 'mongodb';
    effectiveTech = 'MongoDB';
  } else if (modContent.includes('angular') || modContent.includes('typescript')) {
    normalizedCompiler = 'javascript';
    effectiveTech = 'Angular';
  } else if (modContent.includes('react') || modContent.includes('jsx')) {
    normalizedCompiler = 'javascript';
    effectiveTech = 'React';
  } else if (modContent.includes('python') || modContent.includes('django') || modContent.includes('flask') || /\b(?:generative\s*ai|agentic\s*ai|machine\s*learning|deep\s*learning|llm|rag)\b/i.test(`${modContent} ${course?.title || ''} ${course?.domain || ''}`)) {
    normalizedCompiler = 'python';
    effectiveTech = 'Python';
  } else if (modContent.includes('cpp') || modContent.includes('c++')) {
    normalizedCompiler = 'cpp';
    effectiveTech = 'C++';
  } else if (modContent.includes('sql') || modContent.includes('database')) {
    normalizedCompiler = 'sql';
    effectiveTech = 'SQL';
  } else if (modContent.includes('java') && !modContent.includes('javascript')) {
    normalizedCompiler = 'java';
    effectiveTech = 'Core Java';
  } else if (scope?.compiler) {
    const sc = String(scope.compiler).toLowerCase();
    if (sc.includes('java') && !sc.includes('script')) { normalizedCompiler = 'java'; effectiveTech = 'Core Java'; }
    else if (sc.includes('python')) { normalizedCompiler = 'python'; effectiveTech = 'Python'; }
    else if (sc.includes('sql')) { normalizedCompiler = 'sql'; effectiveTech = 'SQL'; }
    else if (sc.includes('cpp') || sc.includes('c++')) { normalizedCompiler = 'cpp'; effectiveTech = 'C++'; }
  } else {
    const courseStr = `${course?.title || ''} ${course?.domain || ''} ${domainKey || ''}`.toLowerCase();
    if (courseStr.includes('python')) { normalizedCompiler = 'python'; effectiveTech = 'Python'; }
    else if (courseStr.includes('java') && !courseStr.includes('script')) { normalizedCompiler = 'java'; effectiveTech = 'Core Java'; }
    else if (courseStr.includes('sql')) { normalizedCompiler = 'sql'; effectiveTech = 'SQL'; }
    else if (courseStr.includes('cpp') || courseStr.includes('c++')) { normalizedCompiler = 'cpp'; effectiveTech = 'C++'; }
  }

  // 30% Easy / 40% Medium / 30% Hard difficulty distribution
  const difficultyDistribution = [
    { diff: 'Easy', type: 'reading', pts: 10, time: '15 mins', prefix: 'Concept Primer' },
    { diff: 'Easy', type: 'coding', pts: 10, time: '20 mins', prefix: 'Basic Implementation' },
    { diff: 'Easy', type: 'coding', pts: 10, time: '20 mins', prefix: 'Core Practice' },
    { diff: 'Medium', type: 'coding', pts: 15, time: '25 mins', prefix: 'Structured Practice' },
    { diff: 'Medium', type: 'practical', pts: 15, time: '30 mins', prefix: 'Hands-on Lab' },
    { diff: 'Medium', type: 'practical', pts: 15, time: '30 mins', prefix: 'Applied Scenario' },
    { diff: 'Medium', type: 'coding', pts: 20, time: '30 mins', prefix: 'Problem Solving' },
    { diff: 'Hard', type: 'challenge', pts: 25, time: '35 mins', prefix: 'Module Mastery' },
    { diff: 'Hard', type: 'challenge', pts: 25, time: '40 mins', prefix: 'Real-World Challenge' },
    { diff: 'Hard', type: 'challenge', pts: 30, time: '45 mins', prefix: 'Capstone Integration' }
  ];

  const supportedFormats = (courseProfile?.supportedQuestionTypes && courseProfile.supportedQuestionTypes.length > 0)
    ? courseProfile.supportedQuestionTypes
    : ['CONCEPTUAL', 'PRACTICAL', 'PROBLEM_SOLVING', 'SCENARIO_BASED'];

  const tasks = [];
  const seenInRun = [...(Array.isArray(existingCourseQuestions) ? existingCourseQuestions : [])];
  let duplicateRejectedCount = 0;

  for (let i = 0; i < count; i++) {
    const topicIdx = i % topics.length;
    let topic = sanitizeTopicString(topics[topicIdx] || cleanModTitle, cleanModTitle);
    if (isCorruptedOrNoise(topic)) topic = cleanModTitle;

    const lvl = difficultyDistribution[i % difficultyDistribution.length];
    let createdTask = null;

    // Retry up to 5 variations if semantic duplicate is detected
    for (let attempt = 0; attempt < 5; attempt++) {
      const questionFormat = supportedFormats[(i + attempt) % supportedFormats.length];
      const variationIndex = i + attempt * 11;

      const wsMap = mapQuestionWorkspace({ courseProfile, topic, questionFormat });

      const spec = generateQuestionSpec({
        title: `${topic} (${lvl.diff})`,
        topic,
        moduleTitle: cleanModTitle,
        moduleDescription: mod.description || '',
        moduleTopics: topics,
        primaryCategories: scope.primaryCategories,
        courseTitle: effectiveTech || course?.title || domainKey,
        domain: normalizedCompiler || domainKey,
        taskIndex: i + 1 + attempt * 100,
        variationIndex,
        difficulty: lvl.diff,
        scope,
        forceCoding: courseProfile?.learningType === 'CODING'
      });

      const taskTitle = `Task ${i + 1} — ${lvl.prefix}: ${topic} (${spec.titleSuffix} · ${questionFormat.replace(/_/g, ' ')})`;
      const topicId = buildTopicId(mod._id, topic, topicIdx);

      const specCategory = spec.questionCategory || wsMap.questionCategory || 'CODING';
      const specTechLang = String(spec.technology || '').toLowerCase();
      const specCompilerHint = ['python', 'java', 'javascript', 'c', 'cpp', 'sql', 'mongodb', 'html'].includes(specTechLang) ? specTechLang : '';
      const resolvedCompiler = spec.compiler || specCompilerHint || normalizedCompiler || wsMap.compiler;
      const supportedCompilers = ['python', 'java', 'javascript', 'c', 'cpp', 'sql', 'mongodb', 'html'];
      const hasValidCodingPayload =
        specCategory !== 'NON_CODING' &&
        Array.isArray(spec.testCases) &&
        spec.testCases.length > 0 &&
        supportedCompilers.includes(String(resolvedCompiler || '').toLowerCase());

      const isEditingWorkspace = isEditingToolCourse({
        ...course,
        ...courseProfile,
        executionType: wsMap.executionType || spec.executionType || 'COMPILER',
        workspaceType: wsMap.workspaceType || 'CODE_COMPILER',
        domain: domainKey
      });

      const resolvedCategory = isEditingWorkspace
        ? 'NON_CODING'
        : (hasValidCodingPayload ? 'CODING' : 'NON_CODING');
      const resolvedExecType = isEditingWorkspace
        ? 'DESIGN_WORKSPACE'
        : (resolvedCategory === 'NON_CODING' ? 'MCQ_QUIZ' : (wsMap.executionType || spec.executionType || 'COMPILER'));
      const resolvedWorkspaceType = isEditingWorkspace
        ? 'FIGMA_DESIGN_WORKSPACE'
        : (resolvedCategory === 'NON_CODING' ? 'MCQ_QUIZ' : (wsMap.workspaceType || 'CODE_COMPILER'));
      const isNonCodingMcq = resolvedCategory === 'NON_CODING' && !isEditingWorkspace;

      let candidate;
      if (isNonCodingMcq) {
        const mcq = generateCourseSpecificMcq({
          courseTitle: course?.title || effectiveTech || domainKey,
          domain: domainKey || course?.domain || '',
          moduleTitle: cleanModTitle,
          topic,
          difficulty: lvl.diff,
          order: i + 1 + attempt * 4
        });
        const mcqCheck = validateMcqTask(mcq);
        candidate = {
          order: i + 1,
          title: mcq.title,
          topic,
          topicId,
          questionFormat: 'CONCEPTUAL',
          learningObjective: `Demonstrate ${lvl.diff.toLowerCase()}-level mastery of ${topic} in ${cleanModTitle}.`,
          description: mcq.description,
          instructions: `1. Read the ${topic} question carefully.\n2. Select one option from A, B, C, or D.\n3. Click Submit Answer to validate your choice.`,
          problemStatement: mcq.title,
          inputFormat: '',
          outputFormat: '',
          constraints: '',
          sampleInput: '',
          sampleOutput: '',
          expectedOutput: '',
          starterCode: '',
          referenceSolution: '',
          testingSolution: '',
          testCases: [],
          options: mcq.options,
          correctOption: mcq.correctOption,
          explanation: mcq.explanation,
          taskType: 'mcq',
          difficulty: lvl.diff,
          points: lvl.pts,
          maxMarks: 100,
          estimatedTime: lvl.time,
          technology: 'MCQ',
          compiler: '',
          executionType: 'MCQ_QUIZ',
          workspaceType: 'MCQ_QUIZ',
          verificationMethod: 'mcq_answer_check',
          questionCategory: 'NON_CODING',
          evaluationMethod: 'mcq',
          verificationStatus: mcqCheck.valid ? 'tested' : 'pending',
          flagged: false,
          flagReason: '',
          isTested: mcqCheck.valid,
          isActive: true,
          isEnabled: true
        };
      } else {
        const formatFraming = {
          CONCEPTUAL: `Conceptual Deep Dive (${lvl.diff}): Explain the core principles, trade-offs, and mental model of ${topic}.`,
          PRACTICAL: `Hands-On Implementation (${lvl.diff}): Build and validate a working ${topic} deliverable.`,
          PROBLEM_SOLVING: `Problem-Solving Challenge (${lvl.diff}): Solve a structured ${topic} problem with edge-case handling.`,
          SCENARIO_BASED: `Scenario-Based Task (${lvl.diff}): Apply ${topic} to a realistic production workflow scenario.`,
          REAL_WORLD_APPLICATION: `Real-World Application (${lvl.diff}): Deliver an industry-grade ${topic} solution.`,
          PROJECT_BASED: `Mini-Project Milestone (${lvl.diff}): Integrate ${topic} into a cohesive module deliverable.`,
          ANALYSIS: `Analytical Review (${lvl.diff}): Evaluate, compare, and optimize ${topic} decisions.`,
          TROUBLESHOOTING: `Troubleshooting Lab (${lvl.diff}): Diagnose and resolve common ${topic} issues.`
        }[questionFormat] || '';

        const isNonCodingDesign = resolvedCategory === 'NON_CODING';
        candidate = {
          order: i + 1,
          title: taskTitle,
          topic,
          topicId,
          questionFormat,
          learningObjective: `Demonstrate ${lvl.diff.toLowerCase()}-level mastery of ${topic} in ${cleanModTitle} (${courseProfile.subjectCategory || effectiveTech}).`,
          description: `Focused ${lvl.diff.toLowerCase()} practice strictly covering ${topic} within ${cleanModTitle}.`,
          instructions: isNonCodingDesign
            ? `1. Review ${topic} requirements carefully.\n2. Complete the ${resolvedWorkspaceType.replace(/_/g, ' ').toLowerCase()} deliverable.\n3. Verify against all rubric criteria before submitting.`
            : `1. Review ${topic} concepts.\n2. Implement your solution using ${effectiveTech || cleanModTitle} concepts.\n3. Verify all sample and hidden test cases pass.`,
          problemStatement: formatFraming ? `${formatFraming}\n\n${spec.problemStatement}` : spec.problemStatement,
          inputFormat: spec.inputFormat,
          outputFormat: spec.outputFormat,
          constraints: spec.constraints,
          sampleInput: spec.sampleInput,
          sampleOutput: spec.sampleOutput,
          sampleInput2: spec.sampleInput2,
          sampleOutput2: spec.sampleOutput2,
          expectedOutput: spec.sampleOutput,
          starterCode: spec.starterCode,
          referenceSolution: spec.referenceSolution,
          testingSolution: spec.referenceSolution,
          explanation: spec.explanation,
          testCases: spec.testCases,
          taskType: lvl.type,
          difficulty: lvl.diff,
          points: lvl.pts,
          maxMarks: 100,
          estimatedTime: lvl.time,
          technology: spec.technology || effectiveTech,
          compiler: resolvedCompiler,
          executionType: resolvedExecType,
          workspaceType: resolvedWorkspaceType,
          verificationMethod: wsMap.verificationMethod || 'automated_compiler',
          evaluationCriteria: Array.isArray(spec.designRubric) && spec.designRubric.length > 0
            ? spec.designRubric.map(r => `${r.criterion} (${r.maxMarks} pts)`)
            : [`Correctness & Completeness (${lvl.pts} pts)`, 'Technical Accuracy', 'Edge-Case / Best-Practice Adherence'],
          designRequirements: spec.designRequirements || [],
          expectedDeliverables: spec.expectedDeliverables || [],
          requiredFigmaFeatures: spec.requiredFigmaFeatures || [],
          designRubric: spec.designRubric || [],
          subtitle: spec.subtitle || '',
          questionCategory: resolvedCategory,
          evaluationMethod: spec.evaluationMethod || wsMap.evaluationMethod || 'coding',
          evaluationRubric: spec.evaluationRubric || null,
          practiceDatabase: spec.practiceDatabase || null,
          verificationStatus: ((isNonCodingDesign && wsMap.isWorkspaceSupported !== false) || (Boolean(spec.referenceSolution && String(spec.referenceSolution).trim().length > 5) && Array.isArray(spec.testCases) && spec.testCases.length > 0) || resolvedCategory === 'CODING_LAB') ? 'tested' : 'pending',
          flagged: false,
          flagReason: '',
          isTested: Boolean((isNonCodingDesign && wsMap.isWorkspaceSupported !== false) || (Boolean(spec.referenceSolution && String(spec.referenceSolution).trim().length > 5) && Array.isArray(spec.testCases) && spec.testCases.length > 0) || resolvedCategory === 'CODING_LAB'),
          isActive: true,
          isEnabled: true
        };
      }

      candidate.semanticFingerprint = computeSemanticFingerprint(candidate);
      const uniqueCheck = validateQuestionUniqueness(candidate, seenInRun);
      if (uniqueCheck.isUnique) {
        createdTask = candidate;
        seenInRun.push(candidate);
        break;
      } else {
        duplicateRejectedCount++;
      }
    }

    if (createdTask) {
      tasks.push(createdTask);
    }
  }

  tasks.duplicateRejectedCount = duplicateRejectedCount;
  return tasks;
}

module.exports = {
  extractTextFromPdf,
  extractPdfTextNative,
  isReadableSyllabusText,
  isCorruptedOrNoise,
  sanitizeTopicString,
  splitTextIntoModules,
  generateTasksForModule,
  generateDomainSyllabusText
};

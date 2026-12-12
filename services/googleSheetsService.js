const crypto = require('crypto');
const User = require('../models/User');
const InternshipBatch = require('../models/InternshipBatch');
const InternshipStudent = require('../models/InternshipStudent');

function normalizeBatchGroupingPart(val) {
  return String(val || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function buildBatchGroupKey({ collegeName, courseName, batchSession = '' }) {
  const col = normalizeBatchGroupingPart(collegeName) || 'unassigned-college';
  const crs = normalizeBatchGroupingPart(courseName) || 'general';
  const ses = normalizeBatchGroupingPart(batchSession);
  return ses ? `${col}::${crs}::${ses}` : `${col}::${crs}`;
}

function groupStudentsByCollegeAndCourse(students = [], fallbackCourse = '') {
  const groupMap = new Map();
  for (const st of students) {
    const collegeName = String(st.collegeName || st.college || '').replace(/\s+/g, ' ').trim() || 'Not Available';
    const courseName = String(st.courseName || fallbackCourse || '').replace(/\s+/g, ' ').trim() || 'General Software Engineering';
    const batchSession = String(st.batchSession || st.batchDetails || '').replace(/\s+/g, ' ').trim();
    const groupKey = buildBatchGroupKey({ collegeName, courseName, batchSession });

    if (!groupMap.has(groupKey)) {
      groupMap.set(groupKey, {
        groupKey,
        collegeName,
        courseName,
        batchSession,
        students: []
      });
    }
    groupMap.get(groupKey).students.push({
      ...st,
      college: collegeName,
      collegeName,
      courseName,
      batchSession,
      groupKey
    });
  }
  return Array.from(groupMap.values());
}

function sanitizeSheetTabTitle(raw, usedTitles) {
  let base = String(raw || 'Batch')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90) || 'Batch';
  let candidate = base;
  let counter = 2;
  while (usedTitles.has(candidate.toLowerCase())) {
    const suffix = ` (${counter++})`;
    candidate = `${base.slice(0, 100 - suffix.length)}${suffix}`;
  }
  usedTitles.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Creates a destination Google Sheet with one tab per (College + Course) batch
 * when Google Service Account credentials are configured in environment variables.
 */
async function createBatchWiseGoogleSheet({ sheetName, groups }) {
  let clientEmail = process.env.GOOGLE_CLIENT_EMAIL || '';
  let privateKey = process.env.GOOGLE_PRIVATE_KEY || '';

  if ((!clientEmail || !privateKey) && process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    try {
      const parsed = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
      clientEmail = parsed.client_email || clientEmail;
      privateKey = parsed.private_key || privateKey;
    } catch (e) {
      throw new Error(`Invalid GOOGLE_SERVICE_ACCOUNT_JSON: ${e.message}`);
    }
  }

  if (!clientEmail || !privateKey) {
    return { created: false, reason: 'GOOGLE_SHEETS_API_NOT_CONFIGURED' };
  }

  privateKey = privateKey.replace(/\\n/g, '\n');

  const now = Math.floor(Date.now() / 1000);
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claimB64 = Buffer.from(JSON.stringify({
    iss: clientEmail,
    scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.file',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now
  })).toString('base64url');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${headerB64}.${claimB64}`);
  const signatureB64 = signer.sign(privateKey, 'base64url');
  const jwt = `${headerB64}.${claimB64}.${signatureB64}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt
    })
  });
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(`Google Sheets API authentication failed: ${tokenData.error_description || tokenData.error || tokenRes.statusText}`);
  }

  const accessToken = tokenData.access_token;
  const usedTitles = new Set();
  const tabMeta = groups.map(g => {
    const tabTitle = sanitizeSheetTabTitle(`${g.collegeName} - ${g.courseName}${g.batchSession ? ` (${g.batchSession})` : ''}`, usedTitles);
    return { groupKey: g.groupKey, tabTitle, students: g.students };
  });

  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      properties: { title: sheetName },
      sheets: tabMeta.map((t, idx) => ({ properties: { sheetId: idx + 1, title: t.tabTitle } }))
    })
  });
  const createData = await createRes.json();
  if (!createRes.ok || !createData.spreadsheetId) {
    throw new Error(`Google Sheet creation failed: ${createData.error?.message || createRes.statusText}`);
  }

  const spreadsheetId = createData.spreadsheetId;
  const spreadsheetUrl = createData.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

  const valueRanges = tabMeta.map(t => ({
    range: `'${t.tabTitle.replace(/'/g, "''")}'!A1`,
    majorDimension: 'ROWS',
    values: [
      ['Student Name', 'Email', 'Phone', 'College Name', 'Course Name', 'Domain', 'Batch', 'Duration', 'Fee', 'Paid Amount', 'Payment Status'],
      ...t.students.map(s => [
        s.studentName || '',
        s.email || '',
        s.phone || s.mobileNumber || '',
        s.collegeName || s.college || '',
        s.courseName || '',
        s.internshipDomain || '',
        s.batchName || '',
        s.duration || '',
        Number(s.fee || 0),
        Number(s.paidAmount || 0),
        s.paymentStatus || 'Fully Paid'
      ])
    ]
  }));

  const updateRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      valueInputOption: 'USER_ENTERED',
      data: valueRanges
    })
  });
  const updateData = await updateRes.json();
  if (!updateRes.ok) {
    throw new Error(`Google Sheet tab population failed: ${updateData.error?.message || updateRes.statusText}`);
  }

  return {
    created: true,
    spreadsheetId,
    spreadsheetUrl,
    sheetName,
    tabDetails: tabMeta.map(t => ({ groupKey: t.groupKey, tabTitle: t.tabTitle, studentCount: t.students.length }))
  };
}

/**
 * Extracts Google Sheet ID and GID from any Google Sheets URL
 */
function parseGoogleSheetUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new Error('Please provide a valid Google Sheet URL.');
  }

  const url = rawUrl.trim();

  // Published to web format: /spreadsheets/d/e/2PACX-.../pub?output=csv
  if (url.includes('/spreadsheets/d/e/')) {
    const pubMatch = url.match(/\/spreadsheets\/d\/e\/([a-zA-Z0-9-_]+)/);
    if (pubMatch && pubMatch[1]) {
      return {
        sheetId: pubMatch[1],
        gid: '0',
        isPublished: true,
        directCsvUrl: url.includes('output=csv') ? url : url.replace(/\/pubhtml|\/pub/, '/pub?output=csv')
      };
    }
  }

  // Standard sheet format: /spreadsheets/d/<SHEET_ID>/...
  const match = url.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!match || !match[1]) {
    throw new Error('Invalid Google Sheet URL format. Expected URL containing "/spreadsheets/d/<SHEET_ID>".');
  }

  const sheetId = match[1];

  // Extract gid (tab identifier) if available
  let gid = '0';
  const gidMatch = url.match(/[#?&]gid=([0-9]+)/);
  if (gidMatch && gidMatch[1]) {
    gid = gidMatch[1];
  }

  return {
    sheetId,
    gid,
    isPublished: false,
    directCsvUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`,
    gvizCsvUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${gid}`
  };
}

/**
 * Fetches raw CSV data from the Google Sheet
 */
async function fetchSheetCsv(rawUrl) {
  const parsed = parseGoogleSheetUrl(rawUrl);
  const candidateUrls = parsed.isPublished
    ? [parsed.directCsvUrl]
    : [parsed.directCsvUrl, parsed.gvizCsvUrl];

  let lastError = null;
  for (const url of candidateUrls) {
    try {
      const response = await fetch(url, {
        headers: {
          'Accept': 'text/csv,text/plain,*/*',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) STACK-QUEUE-Internship-Importer/1.0'
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000)
      });

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new Error('ACCESS_DENIED');
        }
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }

      const contentType = response.headers.get('content-type') || '';
      const text = await response.text();

      // If Google redirected to an HTML login page
      if (text.includes('accounts.google.com') || (text.includes('<html') && text.includes('Sign in'))) {
        throw new Error('ACCESS_DENIED');
      }

      // Check if response looks like valid CSV (has commas/newlines and not pure HTML error)
      if (contentType.includes('html') && text.includes('<html')) {
        throw new Error('Received HTML webpage instead of CSV. Ensure the sheet is shared publicly.');
      }

      return {
        sheetId: parsed.sheetId,
        gid: parsed.gid,
        csvText: text
      };
    } catch (err) {
      if (err.message === 'ACCESS_DENIED') {
        throw new Error(
          'Google Sheet Access Denied: The spreadsheet is private. In Google Sheets, click "Share" (top-right), change General Access to "Anyone with the link can view", and submit again.'
        );
      }
      lastError = err;
    }
  }

  throw new Error(`Failed to access Google Sheet: ${lastError ? lastError.message : 'Unknown network failure'}`);
}

/**
 * Robust CSV parser that handles quotes, escaped quotes, commas, and multi-line values
 */
function parseCsv(text) {
  const cleanText = text.replace(/^\uFEFF/, '').trim(); // Remove UTF-8 BOM
  if (!cleanText) return [];

  const rows = [];
  let currentRow = [];
  let currentVal = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const char = cleanText[i];
    const nextChar = cleanText[i + 1];

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        currentVal += '"';
        i++; // skip escaped quote
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      currentRow.push(currentVal.trim());
      currentVal = '';
    } else if ((char === '\r' || char === '\n') && !inQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++; // handle CRLF
      }
      currentRow.push(currentVal.trim());
      if (currentRow.some(c => c.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentVal = '';
    } else {
      currentVal += char;
    }
  }

  if (currentVal || currentRow.length > 0) {
    currentRow.push(currentVal.trim());
    if (currentRow.some(c => c.length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

/**
 * Intelligent Column Detection based on Header Keywords
 */
function escapeRegex(str) {
  return String(str || '').replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
}

function isDateLikeValue(val) {
  const s = String(val || '').trim();
  if (!s) return false;
  return /\d{1,2}[./-]\d{1,2}[./-]\d{2,4}/.test(s) || /^\d{4}[./-]\d{1,2}[./-]\d{1,2}/.test(s);
}

function parseCommencementDateRange(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return { startDate: '', endDate: '', displayRange: '' };
  const parts = clean.split(/\s*(?:\bto\b|[-–—])\s*/i).map(p => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return {
      startDate: parts[0],
      endDate: parts[parts.length - 1],
      displayRange: `${parts[0]} - ${parts[parts.length - 1]}`
    };
  }
  return { startDate: clean, endDate: '', displayRange: clean };
}

// Per-course in-process mutex to serialize concurrent batch creation for the same course
const courseBatchLocks = new Map();
async function withCourseBatchLock(courseName, fn) {
  const key = String(courseName || 'general').trim().toLowerCase();
  const prev = courseBatchLocks.get(key) || Promise.resolve();
  let release;
  const next = new Promise((resolve) => { release = resolve; });
  courseBatchLocks.set(key, next);
  try {
    await prev;
    return await fn();
  } finally {
    release();
    if (courseBatchLocks.get(key) === next) {
      courseBatchLocks.delete(key);
    }
  }
}

/**
 * Computes the next sequential batch number and name for a course:
 * Format: "[Course Name] Internship Batch [Sequential Number]"
 * Uses highest existing batch sequence number + 1 for that specific course.
 */
async function getNextBatchSequenceForCourse(courseName) {
  const cleanCourse = String(courseName || '').trim();
  const existingBatches = await InternshipBatch.find({
    courseName: { $regex: new RegExp(`^${escapeRegex(cleanCourse)}$`, 'i') }
  }).select('batchName batchSequence').lean();

  let maxSeq = 0;
  for (const b of existingBatches) {
    if (typeof b.batchSequence === 'number' && !Number.isNaN(b.batchSequence) && b.batchSequence > maxSeq) {
      maxSeq = b.batchSequence;
    }
    const match = String(b.batchName || '').match(/\bBatch\s+(\d+)\s*$/i);
    if (match && match[1]) {
      const n = parseInt(match[1], 10);
      if (!Number.isNaN(n) && n > maxSeq) maxSeq = n;
    }
  }

  let nextSeq = maxSeq + 1;
  while (true) {
    const candidateName = `${cleanCourse} Internship Batch ${nextSeq}`;
    const dup = await InternshipBatch.exists({
      batchName: { $regex: new RegExp(`^${escapeRegex(candidateName)}$`, 'i') }
    });
    if (!dup) {
      return { batchSequence: nextSeq, batchName: candidateName };
    }
    nextSeq++;
  }
}

function identifyColumns(headerRow) {
  const mapping = {
    timestampIdx: -1,
    nameIdx: -1,
    collegeIdx: -1,
    academicYearIdx: -1,
    academicDegreeIdx: -1,
    photoIdx: -1,
    emailIdx: -1,
    registerNumberIdx: -1,
    phoneIdx: -1,
    commencementDateIdx: -1,
    internshipDomainIdx: -1,
    preferredTimingsIdx: -1,
    internshipModeIdx: -1,
    paymentScreenshotIdx: -1,
    courseIdx: -1,
    deptIdx: -1,
    batchIdx: -1,
    feeIdx: -1,
    paidIdx: -1,
    pendingIdx: -1,
    statusIdx: -1,
    dateIdx: -1,
    durationIdx: -1,
    refIdx: -1
  };

  headerRow.forEach((col, idx) => {
    const h = String(col || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    if (mapping.timestampIdx === -1 && (h === 'timestamp' || h.includes('timestamp'))) {
      mapping.timestampIdx = idx;
      return;
    }

    // Commencement Date / Duration matchers first so date columns are never confused with Course
    if (
      mapping.commencementDateIdx === -1 &&
      (h.includes('commencement') || h.includes('fromdatetodate') || (h.includes('internship') && h.includes('date')) || h.includes('daterange'))
    ) {
      mapping.commencementDateIdx = idx;
      return;
    }
    if (mapping.durationIdx === -1 && (h.includes('duration') || h.includes('period'))) {
      mapping.durationIdx = idx;
      return;
    }

    // Course Name (strictly Course, never Domain or Degree or Date)
    if (
      mapping.courseIdx === -1 &&
      !h.includes('date') &&
      !h.includes('duration') &&
      !h.includes('period') &&
      !h.includes('fee') &&
      !h.includes('batch') &&
      !h.includes('domain') &&
      !h.includes('degree') &&
      (h === 'coursename' || h === 'course' || h.includes('course'))
    ) {
      mapping.courseIdx = idx;
      return;
    }

    // Internship Domain (separate from Course Name)
    if (
      mapping.internshipDomainIdx === -1 &&
      (h === 'internshipdomain' || h === 'domain' || (h.includes('domain') && !h.includes('course')))
    ) {
      mapping.internshipDomainIdx = idx;
      return;
    }

    // Student Name
    if (mapping.nameIdx === -1 && /^(name|studentname|studentsname|candidatename|fullname|student)$/.test(h)) {
      mapping.nameIdx = idx;
      return;
    }
    if (mapping.nameIdx === -1 && h.includes('name') && !h.includes('course') && !h.includes('college') && !h.includes('batch')) {
      mapping.nameIdx = idx;
      return;
    }

    // College Register No. (check BEFORE College Name so it is never confused with College Name)
    if (mapping.registerNumberIdx === -1 && (h.includes('register') || h.includes('regno') || h.includes('regnumber') || h.includes('rollno'))) {
      mapping.registerNumberIdx = idx;
      return;
    }

    // College Name
    if (
      mapping.collegeIdx === -1 &&
      (h.includes('college') || h.includes('institution') || h.includes('university') || h.includes('campus'))
    ) {
      mapping.collegeIdx = idx;
      return;
    }

    // Academic Year
    if (mapping.academicYearIdx === -1 && (h.includes('academicyear') || h === 'year' || h.includes('studyyear'))) {
      mapping.academicYearIdx = idx;
      return;
    }

    // Academic Degree
    if (mapping.academicDegreeIdx === -1 && (h.includes('academicdegree') || h.includes('degree') || h.includes('qualification'))) {
      mapping.academicDegreeIdx = idx;
      return;
    }

    // Passport Size Photo
    if (mapping.photoIdx === -1 && (h.includes('photo') || h.includes('passport') || h.includes('avatar'))) {
      mapping.photoIdx = idx;
      return;
    }

    // Email ID
    if (mapping.emailIdx === -1 && (h.includes('email') || h.includes('mail'))) {
      mapping.emailIdx = idx;
      return;
    }

    // Mobile Number
    if (mapping.phoneIdx === -1 && (h.includes('phone') || h.includes('mobile') || h.includes('contact') || h.includes('whatsapp') || h === 'phno')) {
      mapping.phoneIdx = idx;
      return;
    }

    // Internship Preferred Timings
    if (mapping.preferredTimingsIdx === -1 && (h.includes('timing') || h.includes('preferredtime') || h.includes('slot'))) {
      mapping.preferredTimingsIdx = idx;
      return;
    }

    // Mode of Internship
    if (mapping.internshipModeIdx === -1 && (h.includes('modeofinternship') || h === 'mode' || h.includes('internshipmode'))) {
      mapping.internshipModeIdx = idx;
      return;
    }

    // Payment Screenshot
    if (mapping.paymentScreenshotIdx === -1 && (h.includes('screenshot') || h.includes('paymentproof'))) {
      mapping.paymentScreenshotIdx = idx;
      return;
    }

    // Department matchers
    if (mapping.deptIdx === -1 && (h.includes('dept') || h.includes('department') || h.includes('branch'))) {
      mapping.deptIdx = idx;
    }

    // Batch identifier in sheet
    if (mapping.batchIdx === -1 && (h.includes('batch') || h.includes('cohort'))) {
      mapping.batchIdx = idx;
    }

    // Total Fee matchers
    if (mapping.feeIdx === -1 && (h.includes('totalfee') || h.includes('expectedfee') || h.includes('coursefee') || h.includes('totalamount') || h === 'fee' || h === 'fees' || h === 'amount')) {
      mapping.feeIdx = idx;
    }

    // Amount Paid matchers
    if (mapping.paidIdx === -1 && (h.includes('paidamount') || h.includes('amountpaid') || h === 'paid' || h.includes('feespaid'))) {
      mapping.paidIdx = idx;
    }

    // Amount Pending matchers
    if (mapping.pendingIdx === -1 && (h.includes('pending') || h.includes('balance') || h.includes('due'))) {
      mapping.pendingIdx = idx;
    }

    // Payment Status matchers
    if (mapping.statusIdx === -1 && (h.includes('paymentstatus') || h.includes('paystatus') || h === 'status')) {
      mapping.statusIdx = idx;
    }

    // Payment Date matchers
    if (mapping.dateIdx === -1 && (h.includes('date') || h.includes('paiddate') || h.includes('paymentdate'))) {
      mapping.dateIdx = idx;
    }

    // Transaction / Reference matchers
    if (mapping.refIdx === -1 && (h.includes('txn') || h.includes('transaction') || h.includes('ref') || h.includes('receipt') || h.includes('utr'))) {
      mapping.refIdx = idx;
    }
  });

  return mapping;
}

/**
 * Cleans numbers from currency symbols, commas, or spaces (e.g. "₹ 1,200.00" -> 1200)
 */
function parseCurrency(val) {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const cleaned = String(val).replace(/[^0-9.-]+/g, '');
  const parsed = parseFloat(cleaned);
  return isNaN(parsed) ? 0 : Math.max(0, parsed);
}

/**
 * Cleans name for username generation: removes accents, symbols, spaces and capitalizes
 */
function sanitizeNameForUsername(name) {
  if (!name) return 'Student';
  return name
    .replace(/[^a-zA-Z0-9]/g, '')
    .trim();
}

/**
 * Cleans course name into short, compact identifier (e.g. "Java Full Stack Development" -> "Java")
 */
function sanitizeCourseForUsername(course) {
  if (!course) return 'Intern';
  const c = course.trim();
  const firstWord = c.split(/[\s(/\\-]+/)[0];
  const cleaned = firstWord.replace(/[^a-zA-Z0-9]/g, '');
  return cleaned ? (cleaned.charAt(0).toUpperCase() + cleaned.slice(1)) : 'Intern';
}

/**
 * Formats a sequential username: StudentName + CourseName + StudentCount
 * Example: Arun + Java + 0001 -> ArunJava0001
 */
function formatUsername(studentName, courseName, sequentialNum) {
  const cleanName = sanitizeNameForUsername(studentName);
  const cleanCourse = sanitizeCourseForUsername(courseName);
  const paddedCount = String(sequentialNum).padStart(4, '0');
  return `${cleanName}${cleanCourse}${paddedCount}`;
}

/**
 * Generates a secure, cryptographically random temporary password
 */
function generateSecureTemporaryPassword(length = 12) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*';
  let pwd = '';
  const randomBytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i++) {
    pwd += chars[randomBytes[i] % chars.length];
  }
  return pwd;
}

/**
 * Core Service: Preview Google Sheet, parse records, and validate against database
 */
async function previewGoogleSheet(googleSheetUrl, options = {}) {
  const { sheetId, gid, csvText } = await fetchSheetCsv(googleSheetUrl);
  const rows = parseCsv(csvText);

  if (rows.length < 2) {
    throw new Error('The spreadsheet appears empty or contains only a single header row without student data.');
  }

  const headerRow = rows[0];
  const dataRows = rows.slice(1);
  const colMap = identifyColumns(headerRow);

  if (colMap.nameIdx === -1 && colMap.emailIdx === -1) {
    throw new Error(
      `Could not identify Student Name or Email columns. Detected columns: [${headerRow.join(', ')}]. Please ensure your sheet has headers like "Name" and "Email".`
    );
  }

  // Detect dominant internship domain separately from Course Name
  let detectedInternshipDomain = '';
  for (const r of dataRows) {
    const domVal = colMap.internshipDomainIdx !== -1 ? (r[colMap.internshipDomainIdx] || '').trim() : '';
    if (domVal && !isDateLikeValue(domVal)) {
      detectedInternshipDomain = domVal;
      break;
    }
  }

  // Detect dominant course from "Course name" column (ignoring any date-like values!)
  const courseCounts = {};
  dataRows.forEach(r => {
    const c = colMap.courseIdx !== -1 ? (r[colMap.courseIdx] || '').trim() : '';
    if (c && !isDateLikeValue(c)) {
      courseCounts[c] = (courseCounts[c] || 0) + 1;
    }
  });

  const overrideClean = (options.courseOverride || '').trim();
  if (overrideClean && isDateLikeValue(overrideClean)) {
    throw new Error('Course Name cannot be a date range. Please enter a valid course name (e.g. Java, Python, Cyber Security).');
  }

  let detectedCourse = overrideClean || 'Not Assigned';
  if (detectedCourse === 'Not Assigned') {
    let maxCount = 0;
    for (const [c, count] of Object.entries(courseCounts)) {
      if (count > maxCount) {
        maxCount = count;
        detectedCourse = c;
      }
    }
  }

  // Fallback: if sheet has no separate "Course name" column, derive clean course name from "Internship Domain" (strip "- Rs 1200" suffix)
  if ((detectedCourse === 'Not Assigned' || !detectedCourse) && detectedInternshipDomain) {
    const cleanedFromDomain = detectedInternshipDomain
      .replace(/\s*[-–—]\s*(?:rs\.?|inr|₹)?\s*\d[\d,.]*\s*$/i, '')
      .trim();
    if (cleanedFromDomain && !isDateLikeValue(cleanedFromDomain)) {
      detectedCourse = cleanedFromDomain;
    }
  }

  if (!detectedCourse || detectedCourse === 'Not Assigned' || isDateLikeValue(detectedCourse)) {
    throw new Error(
      'Course Name is missing or invalid in the Google Sheet. Please ensure the "Course name" column has a valid course title (e.g. Java, Python, Cyber Security) or specify it in Course Override.'
    );
  }

  // Detect commencement date range / duration separately from Course Name
  let detectedDuration = '';
  let detectedStartDate = '';
  let detectedEndDate = '';
  for (const r of dataRows) {
    const rawRange =
      (colMap.commencementDateIdx !== -1 ? (r[colMap.commencementDateIdx] || '').trim() : '') ||
      (colMap.durationIdx !== -1 ? (r[colMap.durationIdx] || '').trim() : '') ||
      (colMap.dateIdx !== -1 ? (r[colMap.dateIdx] || '').trim() : '');
    if (rawRange) {
      const parsedRange = parseCommencementDateRange(rawRange);
      detectedDuration = parsedRange.displayRange || rawRange;
      detectedStartDate = parsedRange.startDate;
      detectedEndDate = parsedRange.endDate;
      break;
    }
  }

  // Detect primary / unique College Name(s) from College Name column
  const collegeCounts = {};
  dataRows.forEach(r => {
    const colVal = colMap.collegeIdx !== -1 ? (r[colMap.collegeIdx] || '').trim() : '';
    if (colVal && !isDateLikeValue(colVal)) {
      collegeCounts[colVal] = (collegeCounts[colVal] || 0) + 1;
    }
  });
  let detectedCollegeName = '';
  let maxColCount = 0;
  for (const [colVal, count] of Object.entries(collegeCounts)) {
    if (count > maxColCount) {
      maxColCount = count;
      detectedCollegeName = colVal;
    }
  }

  // Check if a batch already exists for this exact Google Sheet
  const existingBatch = await InternshipBatch.findOne({
    $or: [
      { googleSheetUrl: googleSheetUrl.trim() },
      { googleSheetId: sheetId }
    ]
  });

  // Calculate next sequential batch number for this course: [Course Name] Internship Batch [Sequential Number]
  const { batchSequence, batchName: nextCourseBatchName } = await getNextBatchSequenceForCourse(detectedCourse);

  let existingBatchStudentCount = 0;
  if (existingBatch) {
    existingBatchStudentCount = await InternshipStudent.countDocuments({ batchId: existingBatch._id });
  }
  const hasStandardBatchName = existingBatch?.batchName && /\bInternship Batch\s+\d+\s*$/i.test(existingBatch.batchName);
  const existingBatchNameSafe =
    existingBatch?.batchName &&
    !isDateLikeValue(existingBatch.batchName) &&
    (existingBatchStudentCount > 0 || hasStandardBatchName)
      ? existingBatch.batchName
      : '';
  const detectedBatchName = existingBatchNameSafe || nextCourseBatchName;

  const cleanCourseCode = detectedCourse.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'INT';
  const detectedBatchCode = existingBatch
    ? existingBatch.batchCode
    : `INT-${cleanCourseCode}-${String(batchSequence).padStart(3, '0')}`;

  // Pre-fetch all existing users with emails in this sheet to detect duplicates
  const candidateEmails = dataRows
    .map(r => (colMap.emailIdx !== -1 ? (r[colMap.emailIdx] || '').trim().toLowerCase() : ''))
    .filter(e => e && e.includes('@'));

  const existingUsers = await User.find({ email: { $in: candidateEmails } }).select('email name username').lean();
  const existingEmailMap = new Map(existingUsers.map(u => [u.email.toLowerCase(), u]));
  const existingInternshipStudents = await InternshipStudent.find({ email: { $in: candidateEmails } })
    .select('_id email courseName batchCode batchName batchId college fee paidAmount pendingAmount paymentStatus')
    .populate('batchId', 'batchName batchCode courseName')
    .lean();
  const existingIntMap = new Map(existingInternshipStudents.map(s => [s.email.toLowerCase(), s]));

  // Get current student count for this course across system to calculate sequential numbers
  const currentTotalForCourse = await InternshipStudent.countDocuments({
    courseName: { $regex: new RegExp(`^${escapeRegex(detectedCourse)}$`, 'i') }
  });

  let sequentialCounter = currentTotalForCourse + 1;

  // Process rows
  const studentsPreview = [];
  let totalExpectedFees = 0;
  let totalCollectedFees = 0;
  let totalPendingFees = 0;
  let fullyPaidCount = 0;
  let partiallyPaidCount = 0;
  let unpaidCount = 0;

  dataRows.forEach((r, idx) => {
    const rawName = colMap.nameIdx !== -1 ? (r[colMap.nameIdx] || '').trim() : '';
    const rawEmail = colMap.emailIdx !== -1 ? (r[colMap.emailIdx] || '').trim() : '';
    const rawPhone = colMap.phoneIdx !== -1 ? (r[colMap.phoneIdx] || '').trim() : '';
    const emailLower = rawEmail.toLowerCase();
    const isExisting = existingEmailMap.has(emailLower);
    const existingUserData = isExisting ? existingEmailMap.get(emailLower) : null;
    const existingIntData = existingIntMap.get(emailLower) || null;

    const rawDomain = colMap.internshipDomainIdx !== -1 ? (r[colMap.internshipDomainIdx] || '').trim() : detectedInternshipDomain;
    const cleanedRowDomain = rawDomain
      .replace(/\s*[-–—]\s*(?:rs\.?|inr|₹)?\s*\d[\d,.]*\s*$/i, '')
      .trim();
    const rawCourseCell = colMap.courseIdx !== -1 && r[colMap.courseIdx] ? r[colMap.courseIdx].trim() : '';
    const rowCourse = overrideClean ||
      (rawCourseCell && !isDateLikeValue(rawCourseCell) ? rawCourseCell : '') ||
      (cleanedRowDomain && !isDateLikeValue(cleanedRowDomain) ? cleanedRowDomain : '') ||
      detectedCourse;
    const rawCollege = colMap.collegeIdx !== -1 ? (r[colMap.collegeIdx] || '').trim() : '';
    const rawDept = colMap.deptIdx !== -1 ? (r[colMap.deptIdx] || '').trim() : '';
    const rawAcademicYear = colMap.academicYearIdx !== -1 ? (r[colMap.academicYearIdx] || '').trim() : '';
    const rawAcademicDegree = colMap.academicDegreeIdx !== -1 ? (r[colMap.academicDegreeIdx] || '').trim() : '';
    const rawPhoto = colMap.photoIdx !== -1 ? (r[colMap.photoIdx] || '').trim() : '';
    const rawRegNo = colMap.registerNumberIdx !== -1 ? (r[colMap.registerNumberIdx] || '').trim() : '';
    const rawTimings = colMap.preferredTimingsIdx !== -1 ? (r[colMap.preferredTimingsIdx] || '').trim() : '';
    const rawMode = colMap.internshipModeIdx !== -1 ? (r[colMap.internshipModeIdx] || '').trim() : '';
    const rawPaymentScreenshot = colMap.paymentScreenshotIdx !== -1 ? (r[colMap.paymentScreenshotIdx] || '').trim() : '';
    const rawTimestamp = colMap.timestampIdx !== -1 ? (r[colMap.timestampIdx] || '').trim() : '';
    const rawCommencement = colMap.commencementDateIdx !== -1
      ? (r[colMap.commencementDateIdx] || '').trim()
      : (colMap.durationIdx !== -1 ? (r[colMap.durationIdx] || '').trim() : '');
    const parsedCommencement = parseCommencementDateRange(rawCommencement);

    const dbCourseSafe = existingIntData?.courseName && !isDateLikeValue(existingIntData.courseName) ? existingIntData.courseName : '';
    const dbBatchSafe =
      (existingIntData?.batchId?.batchName && !isDateLikeValue(existingIntData.batchId.batchName) ? existingIntData.batchId.batchName : '') ||
      (existingIntData?.batchName && !isDateLikeValue(existingIntData.batchName) ? existingIntData.batchName : '');
    const resolvedCourse = dbCourseSafe || rowCourse;
    const rawBatchSession = colMap.batchIdx !== -1 ? (r[colMap.batchIdx] || '').trim() : '';
    const resolvedCollege = existingIntData?.college || rawCollege;
    const groupKey = buildBatchGroupKey({
      collegeName: resolvedCollege,
      courseName: resolvedCourse,
      batchSession: rawBatchSession
    });
    const resolvedBatch = dbBatchSafe || `${resolvedCourse} (${resolvedCollege || 'Batch'})`;

    // Payments — extract fee from Fee column OR from Internship Domain suffix (e.g. "-Rs.500", "- Rs 1200"), else default 1200
    const domainFeeMatch = rawDomain.match(/[-–—]\s*(?:rs\.?|inr|₹)?\s*(\d[\d,.]*)\s*$/i);
    const parsedDomainFee = domainFeeMatch ? parseCurrency(domainFeeMatch[1]) : 0;
    let fee = colMap.feeIdx !== -1
      ? parseCurrency(r[colMap.feeIdx])
      : (parsedDomainFee > 0 ? parsedDomainFee : 1200);
    let paid = colMap.paidIdx !== -1 ? parseCurrency(r[colMap.paidIdx]) : fee;
    const rawSheetStatus = colMap.statusIdx !== -1 ? (r[colMap.statusIdx] || '').trim() : '';

    if (fee === 0 && paid > 0) {
      fee = paid;
    }

    let sheetPaymentStatus = 'Fully Paid';
    if (/^(unpaid|pending|not paid)$/i.test(rawSheetStatus)) {
      sheetPaymentStatus = 'Unpaid';
      paid = 0;
    } else if (/^(partially paid|partial)$/i.test(rawSheetStatus)) {
      sheetPaymentStatus = 'Partially Paid';
    } else if (colMap.paidIdx !== -1 && paid === 0 && fee > 0) {
      sheetPaymentStatus = 'Unpaid';
    } else if (colMap.paidIdx !== -1 && paid > 0 && paid < fee) {
      sheetPaymentStatus = 'Partially Paid';
    } else {
      sheetPaymentStatus = 'Fully Paid';
      paid = fee;
    }

    const effectiveFee = existingIntData?.fee !== undefined ? existingIntData.fee : fee;
    const effectivePaid = existingIntData?.paidAmount !== undefined ? existingIntData.paidAmount : paid;
    const effectivePending = existingIntData?.pendingAmount !== undefined ? existingIntData.pendingAmount : Math.max(0, effectiveFee - effectivePaid);
    const effectivePaymentStatus = existingIntData?.paymentStatus || sheetPaymentStatus;

    if (effectivePaymentStatus === 'Fully Paid') fullyPaidCount++;
    else if (effectivePaymentStatus === 'Partially Paid') partiallyPaidCount++;
    else unpaidCount++;

    totalExpectedFees += effectiveFee;
    totalCollectedFees += effectivePaid;
    totalPendingFees += effectivePending;

    const displayPaymentStatus =
      effectivePaymentStatus === 'Fully Paid' ? 'Paid' : effectivePaymentStatus;

    // Generated Username (kept internal for DB registration, never shown in preview/PDF)
    const previewUsername = existingUserData?.username || formatUsername(rawName, resolvedCourse, sequentialCounter);
    if (!isExisting) {
      sequentialCounter++;
    }

    // Validation flags
    const errors = [];
    if (!rawName) errors.push('Missing Student Name');
    if (!rawEmail) errors.push('Missing Email Address');
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) errors.push('Invalid Email Format');
    if (!resolvedCourse || resolvedCourse === 'Not Assigned' || isDateLikeValue(resolvedCourse)) {
      errors.push('Invalid or Missing Course Name');
    }
    if (!resolvedCollege) {
      errors.push('Missing College Name');
    }

    studentsPreview.push({
      rowIndex: idx + 2,
      studentId: existingIntData?._id ? String(existingIntData._id) : null,
      studentName: rawName || 'Unknown Student',
      email: rawEmail,
      phone: rawPhone,
      mobileNumber: rawPhone,
      courseName: resolvedCourse,
      batchName: resolvedBatch,
      batchSession: rawBatchSession,
      groupKey,
      batchId: existingIntData?.batchId?._id ? String(existingIntData.batchId._id) : (existingBatch?._id ? String(existingBatch._id) : null),
      duration: parsedCommencement.displayRange || detectedDuration,
      internshipStartDate: parsedCommencement.startDate || detectedStartDate,
      internshipEndDate: parsedCommencement.endDate || detectedEndDate,
      college: resolvedCollege,
      collegeName: resolvedCollege,
      department: rawDept || rawAcademicDegree,
      academicYear: rawAcademicYear,
      academicDegree: rawAcademicDegree,
      registerNumber: rawRegNo,
      photo: rawPhoto,
      internshipDomain: rawDomain,
      preferredTimings: rawTimings,
      internshipMode: rawMode,
      paymentScreenshot: rawPaymentScreenshot,
      sheetTimestamp: rawTimestamp,
      fee: effectiveFee,
      paidAmount: effectivePaid,
      pendingAmount: effectivePending,
      paymentStatus: effectivePaymentStatus,
      displayPaymentStatus,
      paymentMode: colMap.refIdx !== -1 && r[colMap.refIdx] ? 'Online Ref' : 'Standard',
      transactionRef: colMap.refIdx !== -1 ? (r[colMap.refIdx] || '').trim() : '',
      paymentDate: colMap.dateIdx !== -1 ? (r[colMap.dateIdx] || '').trim() : '',
      proposedUsername: previewUsername,
      isExistingUser: isExisting,
      isValid: errors.length === 0,
      validationErrors: errors
    });
  });

  const validStudentsCount = studentsPreview.filter(s => s.isValid).length;
  const invalidStudentsCount = studentsPreview.filter(s => !s.isValid).length;
  const existingStudentsCount = studentsPreview.filter(s => s.isExistingUser).length;
  const groupedBatches = groupStudentsByCollegeAndCourse(
    studentsPreview.filter(s => s.isValid),
    detectedCourse
  ).map(g => ({
    groupKey: g.groupKey,
    collegeName: g.collegeName,
    courseName: g.courseName,
    batchSession: g.batchSession,
    studentCount: g.students.length,
    totalExpectedFees: g.students.reduce((sum, s) => sum + Number(s.fee || 0), 0)
  }));

  return {
    success: true,
    sheetId,
    gid,
    googleSheetUrl,
    detectedBatchName,
    detectedBatchCode,
    batchSequence,
    detectedCourse,
    detectedCollegeName,
    detectedInternshipDomain,
    detectedDuration,
    detectedStartDate,
    detectedEndDate,
    isExistingBatch: !!existingBatch,
    existingBatchId: existingBatch?._id || null,
    totalRows: dataRows.length,
    validCount: validStudentsCount,
    validStudentsCount,
    invalidStudentsCount,
    duplicateCount: existingStudentsCount,
    existingStudentsCount,
    missingCount: invalidStudentsCount,
    newStudentsCount: studentsPreview.filter(s => s.isValid && !s.isExistingUser).length,
    batchGroups: groupedBatches,
    batchGroupCount: groupedBatches.length,
    headers: headerRow,
    columnMapping: {
      studentName: colMap.nameIdx !== -1 ? headerRow[colMap.nameIdx] : 'Not Found',
      email: colMap.emailIdx !== -1 ? headerRow[colMap.emailIdx] : 'Not Found',
      collegeName: colMap.collegeIdx !== -1 ? headerRow[colMap.collegeIdx] : 'Not Found',
      courseName: colMap.courseIdx !== -1 ? headerRow[colMap.courseIdx] : (overrideClean ? 'Manual Override' : 'Not Found'),
      internshipDomain: colMap.internshipDomainIdx !== -1 ? headerRow[colMap.internshipDomainIdx] : 'Not Found',
      commencementDate: colMap.commencementDateIdx !== -1 ? headerRow[colMap.commencementDateIdx] : 'Not Found',
      academicYear: colMap.academicYearIdx !== -1 ? headerRow[colMap.academicYearIdx] : 'Not Found',
      academicDegree: colMap.academicDegreeIdx !== -1 ? headerRow[colMap.academicDegreeIdx] : 'Not Found',
      registerNumber: colMap.registerNumberIdx !== -1 ? headerRow[colMap.registerNumberIdx] : 'Not Found',
      mobileNumber: colMap.phoneIdx !== -1 ? headerRow[colMap.phoneIdx] : 'Not Found'
    },
    mappedColumns: {
      name: colMap.nameIdx !== -1 ? headerRow[colMap.nameIdx] : 'Not Found',
      email: colMap.emailIdx !== -1 ? headerRow[colMap.emailIdx] : 'Not Found',
      phone: colMap.phoneIdx !== -1 ? headerRow[colMap.phoneIdx] : 'Not Found',
      course: colMap.courseIdx !== -1 ? headerRow[colMap.courseIdx] : 'Not Found',
      college: colMap.collegeIdx !== -1 ? headerRow[colMap.collegeIdx] : 'Not Found',
      internshipDomain: colMap.internshipDomainIdx !== -1 ? headerRow[colMap.internshipDomainIdx] : 'Not Found',
      commencementDate: colMap.commencementDateIdx !== -1 ? headerRow[colMap.commencementDateIdx] : 'Not Found',
      fee: colMap.feeIdx !== -1 ? headerRow[colMap.feeIdx] : 'Auto Standard',
      paid: colMap.paidIdx !== -1 ? headerRow[colMap.paidIdx] : 'Not Found',
      pending: colMap.pendingIdx !== -1 ? headerRow[colMap.pendingIdx] : 'Calculated'
    },
    financialSummary: {
      totalExpectedFees,
      totalCollectedFees,
      totalPendingFees,
      fullyPaidCount,
      partiallyPaidCount,
      unpaidCount
    },
    students: studentsPreview
  };
}

module.exports = {
  parseGoogleSheetUrl,
  fetchSheetCsv,
  previewGoogleSheet,
  formatUsername,
  generateSecureTemporaryPassword,
  getNextBatchSequenceForCourse,
  withCourseBatchLock,
  isDateLikeValue,
  escapeRegex,
  normalizeBatchGroupingPart,
  buildBatchGroupKey,
  groupStudentsByCollegeAndCourse,
  createBatchWiseGoogleSheet
};

/**
 * Shared Tracking Session Metrics, Immutable Snapshot & Consolidated PDF Report Service
 * Guarantees 100% consistency between the PDF Report and Data Analytics Dashboard.
 */
const PDFDocument = require('pdfkit');
// Ensure Vercel's NFT bundler traces pdfkit's dynamically loaded standard fonts
try {
  require('pdfkit/js/standard-fonts/Helvetica.cjs');
  require('pdfkit/js/standard-fonts/Helvetica-Bold.cjs');
} catch (_) {}
const InternshipBatch = require('../models/InternshipBatch');
const InternshipStudent = require('../models/InternshipStudent');

function formatDurationMs(ms) {
  if (!ms || ms < 0) return '0s';
  const totalSec = Math.floor(ms / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

function getBatchInsertionTimestampMs(batch) {
  const raw = batch?.importedAt || batch?.importHistory?.[0]?.importedAt || batch?.createdAt || null;
  if (!raw) return null;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Sorts batches chronologically by actual insertion date/timestamp (oldest first),
 * preserving original Google Sheet / session.batchIds insertion order when timestamps
 * are equal or missing.
 */
function sortBatchesChronologically(batches, batchIdOrder = []) {
  const indexMap = new Map();
  (Array.isArray(batchIdOrder) ? batchIdOrder : []).forEach((id, idx) => {
    const key = String(id);
    if (!indexMap.has(key)) indexMap.set(key, idx);
  });

  return [...batches].sort((a, b) => {
    const timeA = getBatchInsertionTimestampMs(a);
    const timeB = getBatchInsertionTimestampMs(b);

    if (timeA !== null && timeB !== null && timeA !== timeB) {
      return timeA - timeB;
    }

    const idA = String(a._id || a.batchId || '');
    const idB = String(b._id || b.batchId || '');
    const idxA = indexMap.has(idA) ? indexMap.get(idA) : Number.MAX_SAFE_INTEGER;
    const idxB = indexMap.has(idB) ? indexMap.get(idB) : Number.MAX_SAFE_INTEGER;
    if (idxA !== idxB) return idxA - idxB;

    if (timeA === null && timeB !== null) return -1;
    if (timeA !== null && timeB === null) return 1;
    return 0;
  });
}

/**
 * Ensures an existing (possibly finalized) snapshot's batches are ordered chronologically
 * by insertion timestamp without mutating any counts, fees, or totals.
 */
async function ensureSnapshotChronologicalOrder(session, snapshot) {
  if (!snapshot || !Array.isArray(snapshot.batches) || snapshot.batches.length <= 1) {
    return { snapshot, reordered: false };
  }

  const batchIds = snapshot.batches.map((b) => b.batchId).filter(Boolean);
  const dbBatches = batchIds.length > 0
    ? await InternshipBatch.find({ _id: { $in: batchIds } })
        .select('_id createdAt importedAt importHistory')
        .lean()
    : [];
  const metaById = new Map(dbBatches.map((b) => [String(b._id), b]));

  const enriched = snapshot.batches.map((row) => {
    const meta = row.batchId ? metaById.get(String(row.batchId)) : null;
    return {
      ...row,
      createdAt: row.createdAt || meta?.createdAt || null,
      importedAt: row.importedAt || meta?.importedAt || meta?.importHistory?.[0]?.importedAt || meta?.createdAt || null
    };
  });

  const sorted = sortBatchesChronologically(enriched, session?.batchIds || []);
  const reordered = sorted.some((row, idx) => {
    const orig = snapshot.batches[idx];
    return String(row.batchId || row.batchNo) !== String(orig?.batchId || orig?.batchNo);
  });

  return {
    snapshot: { ...snapshot, batches: sorted },
    reordered
  };
}

/**
 * Computes consistent batch rows, summary totals, and chart aggregations
 * from actual database records for a given tracking session.
 */
async function computeSessionSnapshot(session) {
  const batchIdList = Array.isArray(session.batchIds) ? session.batchIds : [];
  const rawBatches = batchIdList.length > 0
    ? await InternshipBatch.find({ _id: { $in: batchIdList } }).lean()
    : [];
  const batches = sortBatchesChronologically(rawBatches, batchIdList);

  const students = batchIdList.length > 0
    ? await InternshipStudent.find({ batchId: { $in: batchIdList } })
        .select('batchId email studentName fee college courseName internshipDomain')
        .lean()
    : [];

  const uniqueEmails = new Set(students.map((s) => String(s.email || s._id).toLowerCase()));
  const countByBatch = new Map();
  const feeSumByBatch = new Map();
  const studentColleges = new Set();
  const studentDomains = new Set();

  students.forEach((s) => {
    const k = String(s.batchId);
    countByBatch.set(k, (countByBatch.get(k) || 0) + 1);
    feeSumByBatch.set(k, (feeSumByBatch.get(k) || 0) + Number(s.fee || 0));
    if (s.college && String(s.college).trim() && s.college !== 'Not Available') {
      studentColleges.add(String(s.college).trim());
    }
    const dom = (s.internshipDomain || s.courseName || '').trim();
    if (dom && dom !== 'Not Available') {
      studentDomains.add(dom);
    }
  });

  const batchRows = batches.map((b) => {
    const k = String(b._id);
    const studentsCount = countByBatch.has(k) ? countByBatch.get(k) : Number(b.totalStudents || 0);
    const hasFee = b.feePerStudent !== null && b.feePerStudent !== undefined && !Number.isNaN(Number(b.feePerStudent));
    const fees = hasFee ? Number(b.feePerStudent) : null;
    const totalAmountInBatch = feeSumByBatch.has(k)
      ? feeSumByBatch.get(k)
      : (fees !== null ? fees * studentsCount : Number(b.totalExpectedFees || 0));

    return {
      batchId: k,
      batchNo: b.batchName || b.batchCode,
      batchCode: b.batchCode,
      courseName: b.courseName || 'Not Available',
      domain: b.internshipDomain || b.courseName || 'Not Available',
      duration: b.duration || 'Not Available',
      fees: fees !== null ? fees : (studentsCount > 0 ? Math.round(totalAmountInBatch / studentsCount) : null),
      collegeName: b.collegeName || 'Not Available',
      studentsCount,
      totalAmountInBatch,
      createdAt: b.createdAt || null,
      importedAt: b.importedAt || b.importHistory?.[0]?.importedAt || b.createdAt || null
    };
  });

  const uniqueDomains = new Set([
    ...studentDomains,
    ...batchRows.map((r) => r.domain).filter((d) => d && d !== 'Not Available')
  ]);
  const uniqueColleges = new Set([
    ...studentColleges,
    ...batchRows.map((r) => r.collegeName).filter((c) => c && c !== 'Not Available')
  ]);
  const overallTotalAmount = batchRows.reduce((sum, r) => sum + (r.totalAmountInBatch !== null ? r.totalAmountInBatch : 0), 0);

  const imports = Array.isArray(session.imports) ? session.imports : [];
  const totalNewRecords = imports.reduce((s, i) => s + Number(i.newRecords || 0), 0);
  const totalUpdatedRecords = imports.reduce((s, i) => s + Number(i.updatedRecords || 0), 0);
  const duplicatesPrevented = imports.reduce((s, i) => s + Number(i.duplicatesPrevented || 0), 0);

  return {
    batches: batchRows,
    summary: {
      totalBatches: batchRows.length,
      totalDomains: uniqueDomains.size,
      totalColleges: uniqueColleges.size,
      totalUniqueStudents: uniqueEmails.size || batchRows.reduce((s, r) => s + r.studentsCount, 0),
      totalNewRecords,
      totalUpdatedRecords,
      duplicatesPrevented,
      totalSheetsProcessed: imports.length,
      overallTotalAmount
    }
  };
}

/**
 * Generates the consolidated multi-page A4 Landscape PDF for a Tracking Session
 * Strictly uses the exact 7 columns:
 *   BATCH NO | DOMAIN | DURATION | FEES | COLLEGE NAME | STUDENTS COUNT | TOTAL AMOUNT IN BATCH
 * Plus a Grand Total row below the table summing TOTAL AMOUNT IN BATCH across all batches.
 */
function generateTrackingSessionPdfBuffer(session, snapshot) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: 34,
        bufferPages: true
      });

      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageWidth = doc.page.width - 68;
      const pageBottom = doc.page.height - 46;
      const summary = snapshot.summary || {};
      const batchRows = snapshot.batches || [];

      const fmtDate = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' }) : 'N/A');

      // 1. PDF Header
      doc.rect(34, 28, pageWidth, 68).fill('#F8FAFC').stroke('#CBD5E1');
      doc.fillColor('#7C3AED').font('Helvetica-Bold').fontSize(10).text('STACK QUEUE • INCLUSIVE LEARNING', 46, 36);
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(15).text('Google Sheet Batch Tracking Report', 46, 50);
      doc.fillColor('#475569').font('Helvetica').fontSize(8.5).text(
        `Session ID: ${session.sessionId}   |   Sheets Processed: ${summary.totalSheetsProcessed ?? 0}   |   Duration: ${formatDurationMs(session.durationMs)}`,
        46,
        72
      );

      doc.fillColor('#334155').font('Helvetica').fontSize(8.5).text(`Start: ${fmtDate(session.startedAt)}`, doc.page.width - 280, 38, { width: 234, align: 'right' });
      doc.fillColor('#334155').font('Helvetica').fontSize(8.5).text(`End: ${fmtDate(session.endedAt)}`, doc.page.width - 280, 52, { width: 234, align: 'right' });
      doc.fillColor('#64748B').font('Helvetica').fontSize(8).text(`Generated: ${fmtDate(new Date())}`, doc.page.width - 280, 68, { width: 234, align: 'right' });

      // 2. PDF Summary KPI Bar
      let cursorY = 106;
      const kpis = [
        ['Total Batches', summary.totalBatches ?? 0],
        ['Total Domains', summary.totalDomains ?? 0],
        ['Total Colleges', summary.totalColleges ?? 0],
        ['Unique Students', summary.totalUniqueStudents ?? 0],
        ['New Records', summary.totalNewRecords ?? 0],
        ['Updated Records', summary.totalUpdatedRecords ?? 0],
        ['Overall Total', `INR ${(summary.overallTotalAmount ?? 0).toLocaleString('en-IN')}`]
      ];
      const boxW = Math.floor((pageWidth - (kpis.length - 1) * 6) / kpis.length);
      kpis.forEach(([label, val], i) => {
        const bx = 34 + i * (boxW + 6);
        doc.rect(bx, cursorY, boxW, 34).fill('#FFFFFF').stroke('#CBD5E1');
        doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(7).text(label.toUpperCase(), bx + 6, cursorY + 6, { width: boxW - 12 });
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10).text(String(val), bx + 6, cursorY + 17, { width: boxW - 12 });
      });
      cursorY += 46;

      // 3. Exact 7-Column Batch Table
      const columns = [
        { key: 'batchNo', label: 'BATCH NO', weight: 1.1, align: 'left' },
        { key: 'domain', label: 'DOMAIN', weight: 1.4, align: 'left' },
        { key: 'duration', label: 'DURATION', weight: 1.0, align: 'left' },
        { key: 'fees', label: 'FEES', weight: 0.9, align: 'right' },
        { key: 'collegeName', label: 'COLLEGE NAME', weight: 1.8, align: 'left' },
        { key: 'studentsCount', label: 'STUDENTS COUNT', weight: 1.0, align: 'right' },
        { key: 'totalAmountInBatch', label: 'TOTAL AMOUNT IN BATCH', weight: 1.3, align: 'right' }
      ];
      const totalWeight = columns.reduce((s, c) => s + c.weight, 0);
      const colWidths = columns.map((c) => (c.weight / totalWeight) * pageWidth);

      const drawHeader = (yPos) => {
        doc.rect(34, yPos, pageWidth, 24).fill('#1E293B');
        let x = 34;
        columns.forEach((col, i) => {
          doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8).text(
            col.label,
            x + 6,
            yPos + 7,
            { width: colWidths[i] - 12, align: col.align }
          );
          x += colWidths[i];
        });
        return yPos + 24;
      };

      cursorY = drawHeader(cursorY);

      if (batchRows.length === 0) {
        doc.rect(34, cursorY, pageWidth, 28).fill('#FFFFFF').stroke('#E2E8F0');
        doc.fillColor('#64748B').font('Helvetica').fontSize(9).text('No batches were recorded during this tracking session.', 34, cursorY + 9, { width: pageWidth, align: 'center' });
        cursorY += 28;
      } else {
        batchRows.forEach((row, idx) => {
          const displayRow = {
            batchNo: row.batchNo,
            domain: row.domain,
            duration: row.duration || 'Not Available',
            fees: row.fees !== null && row.fees !== undefined ? `INR ${Number(row.fees).toLocaleString('en-IN')}` : 'Not Available',
            collegeName: row.collegeName || 'Not Available',
            studentsCount: String(row.studentsCount ?? 0),
            totalAmountInBatch: row.totalAmountInBatch !== null && row.totalAmountInBatch !== undefined ? `INR ${Number(row.totalAmountInBatch).toLocaleString('en-IN')}` : 'Not Available'
          };

          doc.font('Helvetica').fontSize(8.5);
          let rowH = 20;
          columns.forEach((col, i) => {
            const h = doc.heightOfString(displayRow[col.key], { width: colWidths[i] - 12 });
            if (h + 10 > rowH) rowH = h + 10;
          });

          if (cursorY + rowH > pageBottom - 28) {
            doc.addPage({ size: 'A4', layout: 'landscape', margin: 34 });
            cursorY = drawHeader(34);
          }

          doc.rect(34, cursorY, pageWidth, rowH).fill(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC').stroke('#E2E8F0');
          let x = 34;
          columns.forEach((col, i) => {
            doc.fillColor('#0F172A').font(col.key === 'batchNo' || col.key === 'totalAmountInBatch' ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).text(
              displayRow[col.key],
              x + 6,
              cursorY + 6,
              { width: colWidths[i] - 12, align: col.align }
            );
            if (i > 0) doc.moveTo(x, cursorY).lineTo(x, cursorY + rowH).strokeColor('#E2E8F0').stroke();
            x += colWidths[i];
          });
          cursorY += rowH;
        });
      }

      // 4. Grand Total Row directly below the table summing TOTAL AMOUNT IN BATCH across all batches
      if (cursorY + 28 > pageBottom) {
        doc.addPage({ size: 'A4', layout: 'landscape', margin: 34 });
        cursorY = 34;
      }
      const totalStudentsSum = batchRows.reduce((s, r) => s + Number(r.studentsCount || 0), 0);
      doc.rect(34, cursorY, pageWidth, 26).fill('#F3E8FF').stroke('#C4B5FD');
      const leftSpanW = colWidths[0] + colWidths[1] + colWidths[2] + colWidths[3] + colWidths[4];
      doc.fillColor('#5B21B6').font('Helvetica-Bold').fontSize(9).text(
        `OVERALL TOTAL (${batchRows.length} BATCHES)`,
        40,
        cursorY + 8,
        { width: leftSpanW - 12, align: 'right' }
      );
      doc.fillColor('#5B21B6').font('Helvetica-Bold').fontSize(9).text(
        String(totalStudentsSum),
        34 + leftSpanW + 6,
        cursorY + 8,
        { width: colWidths[5] - 12, align: 'right' }
      );
      doc.fillColor('#5B21B6').font('Helvetica-Bold').fontSize(9.5).text(
        `INR ${(summary.overallTotalAmount ?? 0).toLocaleString('en-IN')}`,
        34 + leftSpanW + colWidths[5] + 6,
        cursorY + 8,
        { width: colWidths[6] - 12, align: 'right' }
      );

      // 5. Page Numbers on every page
      const range = doc.bufferedPageRange();
      for (let p = 0; p < range.count; p++) {
        doc.switchToPage(p);
        doc.fillColor('#64748B').font('Helvetica').fontSize(8).text(
          `STACK QUEUE • ${session.sessionId}  |  Page ${p + 1} of ${range.count}`,
          34,
          doc.page.height - 26,
          { width: pageWidth, align: 'right' }
        );
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = {
  formatDurationMs,
  sortBatchesChronologically,
  ensureSnapshotChronologicalOrder,
  computeSessionSnapshot,
  generateTrackingSessionPdfBuffer
};

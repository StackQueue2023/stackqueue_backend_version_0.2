/**
 * Real Multi-Page PDF Report Generator for Internship Students & Payment Reports
 * Uses pdfkit to stream genuine PDF binaries with STACK QUEUE branding,
 * summary KPIs, repeating table headers across pages, text wrapping, and page numbers.
 */
const PDFDocument = require('pdfkit');

function generateInternshipReportPdfBuffer({
  reportTitle = 'STACK QUEUE Internship Report',
  subtitle = '',
  courseName = '',
  batchCode = '',
  batchName = '',
  collegeName = '',
  dateRange = '',
  summary = {},
  columns = [],
  rows = []
}) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: 36,
        bufferPages: true
      });

      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageWidth = doc.page.width - 72; // 769pt usable in A4 landscape
      const pageBottom = doc.page.height - 46;

      // Brand Header Banner
      doc.rect(36, 32, pageWidth, 62).fill('#F8FAFC').stroke('#E2E8F0');
      doc.fillColor('#7C3AED').font('Helvetica-Bold').fontSize(11).text('STACK QUEUE • INCLUSIVE LEARNING', 48, 40);
      doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(15).text(reportTitle, 48, 54, { width: pageWidth - 330 });

      const generatedAt = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
      doc.fillColor('#64748B').font('Helvetica').fontSize(8.5).text(`Generated: ${generatedAt}`, doc.page.width - 330, 40, { width: 282, align: 'right' });

      const displayBatch = batchName || batchCode;
      const metaLine1 = [courseName ? `Course: ${courseName}` : null, displayBatch ? `Batch: ${displayBatch}` : null].filter(Boolean).join('  |  ');
      const metaLine2 = [collegeName ? `College: ${collegeName}` : null, dateRange ? `Dates: ${dateRange}` : null].filter(Boolean).join('  |  ');
      if (metaLine1) {
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8.5).text(
          metaLine1,
          doc.page.width - 380,
          54,
          { width: 332, align: 'right', ellipsis: true }
        );
      }
      if (metaLine2) {
        doc.fillColor('#475569').font('Helvetica').fontSize(8).text(
          metaLine2,
          doc.page.width - 380,
          68,
          { width: 332, align: 'right', ellipsis: true }
        );
      }

      let cursorY = 104;
      if (subtitle) {
        doc.fillColor('#475569').font('Helvetica').fontSize(9).text(subtitle, 36, cursorY);
        cursorY += 16;
      }

      // Summary KPI Bar (if provided)
      const summaryEntries = Object.entries(summary || {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
      if (summaryEntries.length > 0) {
        const boxW = Math.min(145, Math.floor((pageWidth - (summaryEntries.length - 1) * 8) / summaryEntries.length));
        summaryEntries.slice(0, 6).forEach(([label, value], i) => {
          const bx = 36 + i * (boxW + 8);
          doc.rect(bx, cursorY, boxW, 36).fill('#FFFFFF').stroke('#CBD5E1');
          doc.fillColor('#64748B').font('Helvetica-Bold').fontSize(7.5).text(String(label).toUpperCase(), bx + 8, cursorY + 7, { width: boxW - 16 });
          doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(11).text(String(value), bx + 8, cursorY + 19, { width: boxW - 16 });
        });
        cursorY += 48;
      }

      // Compute column widths proportionally
      const safeCols = columns.length > 0 ? columns : [{ key: 'name', label: 'Student' }];
      const totalWeight = safeCols.reduce((s, c) => s + (c.weight || 1), 0);
      const colWidths = safeCols.map((c) => ((c.weight || 1) / totalWeight) * pageWidth);

      const drawTableHeader = (yPos) => {
        doc.rect(36, yPos, pageWidth, 24).fill('#0F766E');
        let x = 36;
        safeCols.forEach((col, i) => {
          doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8.5).text(
            col.label,
            x + 6,
            yPos + 7,
            { width: colWidths[i] - 12, ellipsis: true }
          );
          x += colWidths[i];
        });
        return yPos + 24;
      };

      cursorY = drawTableHeader(cursorY);

      rows.forEach((row, rowIdx) => {
        // Measure required row height based on wrapped text
        doc.font('Helvetica').fontSize(8.5);
        let maxCellH = 18;
        safeCols.forEach((col, i) => {
          const val = String(row[col.key] ?? '—');
          const h = doc.heightOfString(val, { width: colWidths[i] - 12 });
          if (h + 10 > maxCellH) maxCellH = h + 10;
        });

        // Page break & repeat table header
        if (cursorY + maxCellH > pageBottom) {
          doc.addPage({ size: 'A4', layout: 'landscape', margin: 36 });
          cursorY = 36;
          cursorY = drawTableHeader(cursorY);
        }

        const bg = rowIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
        doc.rect(36, cursorY, pageWidth, maxCellH).fill(bg).stroke('#E2E8F0');

        let x = 36;
        safeCols.forEach((col, i) => {
          const val = String(row[col.key] ?? '—');
          doc.fillColor('#1E293B').font('Helvetica').fontSize(8.5).text(
            val,
            x + 6,
            cursorY + 5,
            { width: colWidths[i] - 12 }
          );
          if (i > 0) {
            doc.moveTo(x, cursorY).lineTo(x, cursorY + maxCellH).strokeColor('#E2E8F0').stroke();
          }
          x += colWidths[i];
        });

        cursorY += maxCellH;
      });

      // Add Page Numbers across all buffered pages
      const range = doc.bufferedPageRange();
      for (let p = 0; p < range.count; p++) {
        doc.switchToPage(p);
        doc.fillColor('#64748B').font('Helvetica').fontSize(8).text(
          `STACK QUEUE Confidential Report  •  Page ${p + 1} of ${range.count}`,
          36,
          doc.page.height - 28,
          { width: pageWidth, align: 'right' }
        );
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { generateInternshipReportPdfBuffer };

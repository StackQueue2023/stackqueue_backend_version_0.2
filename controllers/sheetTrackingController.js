const SheetTrackingSession = require('../models/SheetTrackingSession');
const {
  computeSessionSnapshot,
  ensureSnapshotChronologicalOrder,
  generateTrackingSessionPdfBuffer
} = require('../services/sheetTrackingService');

async function generateNextSessionId() {
  const count = await SheetTrackingSession.countDocuments();
  let seq = count + 1;
  while (true) {
    const id = `SESSION_${String(seq).padStart(3, '0')}`;
    const exists = await SheetTrackingSession.exists({ sessionId: id });
    if (!exists) return id;
    seq++;
  }
}

/**
 * GET /api/internship/tracking/status
 */
exports.getTrackingStatus = async (req, res) => {
  try {
    const active = await SheetTrackingSession.findOne({ status: 'Active' }).sort({ startedAt: -1 }).lean();
    if (!active) {
      return res.json({ success: true, activeSession: null });
    }
    const snapshot = await computeSessionSnapshot(active);
    return res.json({
      success: true,
      activeSession: {
        ...active,
        liveSummary: snapshot.summary,
        liveBatches: snapshot.batches
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/internship/tracking/start
 */
exports.startTracking = async (req, res) => {
  try {
    const existingActive = await SheetTrackingSession.findOne({ status: 'Active' });
    if (existingActive) {
      return res.status(409).json({
        success: false,
        message: `Tracking session ${existingActive.sessionId} is already active. Please click End Tracking before starting a new session.`,
        activeSession: existingActive
      });
    }

    const sessionId = await generateNextSessionId();
    const session = await SheetTrackingSession.create({
      sessionId,
      status: 'Active',
      startedAt: new Date(),
      startedBy: req.user?._id || null,
      imports: [],
      batchIds: []
    });

    return res.status(201).json({
      success: true,
      message: `Tracking session ${sessionId} started.`,
      activeSession: {
        ...session.toObject(),
        liveSummary: {
          totalBatches: 0,
          totalDomains: 0,
          totalColleges: 0,
          totalUniqueStudents: 0,
          totalNewRecords: 0,
          totalUpdatedRecords: 0,
          duplicatesPrevented: 0,
          totalSheetsProcessed: 0,
          overallTotalAmount: 0
        },
        liveBatches: []
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/internship/tracking/end
 */
exports.endTracking = async (req, res) => {
  try {
    const session = await SheetTrackingSession.findOne({ status: 'Active' }).sort({ startedAt: -1 });
    if (!session) {
      return res.status(404).json({ success: false, message: 'No active tracking session found.' });
    }

    const endedAt = new Date();
    session.endedAt = endedAt;
    session.durationMs = Math.max(0, endedAt.getTime() - new Date(session.startedAt).getTime());

    const snapshot = await computeSessionSnapshot(session);
    session.snapshot = snapshot;

    try {
      const pdfBuffer = await generateTrackingSessionPdfBuffer(session, snapshot);
      const filename = `STACK_QUEUE_Batch_Report_${session.sessionId}.pdf`;
      session.pdfReport = {
        filename,
        mimeType: 'application/pdf',
        sizeBytes: pdfBuffer.length,
        pdfBase64: pdfBuffer.toString('base64'),
        generatedAt: new Date(),
        error: ''
      };
      session.status = 'Completed';
      await session.save();

      const out = session.toObject();
      if (out.pdfReport) delete out.pdfReport.pdfBase64;
      return res.json({
        success: true,
        message: `Tracking session ${session.sessionId} completed and consolidated PDF generated.`,
        session: out
      });
    } catch (pdfErr) {
      // Preserve session data if PDF generation fails so admin can retry
      session.pdfReport = { ...(session.pdfReport || {}), error: pdfErr.message };
      await session.save();
      return res.status(500).json({
        success: false,
        canRetryPdf: true,
        sessionId: session.sessionId,
        message: `PDF generation failed: ${pdfErr.message}. Session data has been preserved; please retry.`
      });
    }
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * POST /api/internship/tracking/retry-pdf/:sessionId
 */
exports.retrySessionPdf = async (req, res) => {
  try {
    const session = await SheetTrackingSession.findOne({ sessionId: req.params.sessionId });
    if (!session) return res.status(404).json({ success: false, message: 'Session not found.' });

    const snapshot = session.snapshot || (await computeSessionSnapshot(session));
    session.snapshot = snapshot;
    const pdfBuffer = await generateTrackingSessionPdfBuffer(session, snapshot);
    const filename = `STACK_QUEUE_Batch_Report_${session.sessionId}.pdf`;
    session.pdfReport = {
      filename,
      mimeType: 'application/pdf',
      sizeBytes: pdfBuffer.length,
      pdfBase64: pdfBuffer.toString('base64'),
      generatedAt: new Date(),
      error: ''
    };
    session.status = 'Completed';
    await session.save();

    const out = session.toObject();
    if (out.pdfReport) delete out.pdfReport.pdfBase64;
    return res.json({ success: true, session: out });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/internship/tracking/sessions
 */
exports.listTrackingSessions = async (req, res) => {
  try {
    const sessions = await SheetTrackingSession.find()
      .select('-pdfReport.pdfBase64')
      .sort({ startedAt: -1 })
      .lean();

    const enriched = await Promise.all(
      sessions.map(async (s) => {
        if (s.status === 'Active') {
          const liveSnap = await computeSessionSnapshot(s);
          return { ...s, snapshot: liveSnap };
        }
        return s;
      })
    );

    return res.json({ success: true, sessions: enriched });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/internship/tracking/sessions/:sessionId
 */
exports.getTrackingSessionDetails = async (req, res) => {
  try {
    const session = await SheetTrackingSession.findOne({ sessionId: req.params.sessionId })
      .select('-pdfReport.pdfBase64')
      .lean();
    if (!session) return res.status(404).json({ success: false, message: 'Session not found.' });

    let data;
    if (session.status === 'Completed' && session.snapshot) {
      const { snapshot: ordered } = await ensureSnapshotChronologicalOrder(session, session.snapshot);
      data = ordered;
    } else {
      data = await computeSessionSnapshot(session);
    }

    return res.json({ success: true, session, ...data });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/internship/tracking/sessions/:sessionId/pdf
 */
exports.downloadSessionPdf = async (req, res) => {
  try {
    const session = await SheetTrackingSession.findOne({ sessionId: req.params.sessionId });
    if (!session) return res.status(404).json({ success: false, message: 'Session not found.' });

    let pdfBuffer;
    if (session.pdfReport?.pdfBase64) {
      if (session.snapshot) {
        const { snapshot: ordered, reordered } = await ensureSnapshotChronologicalOrder(session, session.snapshot);
        pdfBuffer = reordered
          ? await generateTrackingSessionPdfBuffer(session, ordered)
          : Buffer.from(session.pdfReport.pdfBase64, 'base64');
      } else {
        pdfBuffer = Buffer.from(session.pdfReport.pdfBase64, 'base64');
      }
    } else {
      const rawSnapshot = session.snapshot || (await computeSessionSnapshot(session));
      const { snapshot: ordered } = await ensureSnapshotChronologicalOrder(session, rawSnapshot);
      pdfBuffer = await generateTrackingSessionPdfBuffer(session, ordered);
    }

    const filename = session.pdfReport?.filename || `STACK_QUEUE_Batch_Report_${session.sessionId}.pdf`;
    const isDownload = req.query.download === 'true';

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${isDownload ? 'attachment' : 'inline'}; filename="${filename}"`);
    return res.send(pdfBuffer);
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * GET /api/internship/tracking/analytics
 * Supports filtering by All Sessions, Current Session, Previous Sessions, specific sessionId,
 * custom date range, College, Domain, and Batch No.
 */
exports.getTrackingAnalytics = async (req, res) => {
  try {
    const {
      sessionFilter = 'all',
      startDate = '',
      endDate = '',
      college = '',
      domain = '',
      batchNo = ''
    } = req.query;

    const query = {};
    if (sessionFilter === 'current') {
      query.status = 'Active';
    } else if (sessionFilter === 'previous') {
      query.status = 'Completed';
    } else if (sessionFilter !== 'all') {
      query.sessionId = sessionFilter;
    }

    if (startDate || endDate) {
      query.startedAt = {};
      if (startDate) query.startedAt.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        query.startedAt.$lte = end;
      }
    }

    const matchingSessions = await SheetTrackingSession.find(query)
      .select('-pdfReport.pdfBase64')
      .sort({ startedAt: -1 })
      .lean();

    // Aggregate batches & imports across matching sessions (preserving immutable snapshots for completed sessions)
    const batchMap = new Map();
    const allImports = [];

    for (const sess of matchingSessions) {
      const snap = sess.status === 'Completed' && sess.snapshot
        ? sess.snapshot
        : await computeSessionSnapshot(sess);

      (snap.batches || []).forEach((b) => {
        if (!batchMap.has(b.batchNo)) {
          batchMap.set(b.batchNo, b);
        }
      });
      (sess.imports || []).forEach((imp) => {
        allImports.push({ ...imp, sessionId: sess.sessionId });
      });
    }

    // When viewing All Sessions without date restrictions, also include all live DB InternshipBatch records
    let fallbackImportCount = 0;
    if (sessionFilter === 'all' && !startDate && !endDate) {
      const InternshipBatch = require('../models/InternshipBatch');
      const allDbBatches = await InternshipBatch.find().select('_id importHistory').lean();
      fallbackImportCount = allDbBatches.reduce((s, b) => s + (Array.isArray(b.importHistory) && b.importHistory.length > 0 ? b.importHistory.length : 1), 0);
      const liveSnap = await computeSessionSnapshot({
        batchIds: allDbBatches.map(b => b._id),
        imports: []
      });
      (liveSnap.batches || []).forEach((b) => {
        if (!batchMap.has(b.batchNo)) {
          batchMap.set(b.batchNo, b);
        }
      });
    }

    let batches = Array.from(batchMap.values());
    if (college) batches = batches.filter((b) => b.collegeName.toLowerCase() === college.toLowerCase());
    if (domain) batches = batches.filter((b) => b.domain.toLowerCase() === domain.toLowerCase());
    if (batchNo) batches = batches.filter((b) => b.batchNo.toLowerCase() === batchNo.toLowerCase());

    const byDomainMap = new Map();
    const byCollegeMap = new Map();

    batches.forEach((b) => {
      const amt = b.totalAmountInBatch !== null ? b.totalAmountInBatch : 0;
      const dEntry = byDomainMap.get(b.domain) || { domain: b.domain, studentsCount: 0, batchCount: 0, totalAmount: 0, batches: [] };
      dEntry.studentsCount += b.studentsCount;
      dEntry.batchCount += 1;
      dEntry.totalAmount += amt;
      dEntry.batches.push(b);
      byDomainMap.set(b.domain, dEntry);

      const cEntry = byCollegeMap.get(b.collegeName) || { collegeName: b.collegeName, studentsCount: 0, batchCount: 0, totalAmount: 0, courses: new Set(), batches: [] };
      cEntry.studentsCount += b.studentsCount;
      cEntry.batchCount += 1;
      cEntry.totalAmount += amt;
      cEntry.courses.add(b.domain);
      cEntry.batches.push(b);
      byCollegeMap.set(b.collegeName, cEntry);
    });

    const summary = {
      totalBatches: batches.length,
      totalStudents: batches.reduce((s, b) => s + b.studentsCount, 0),
      totalColleges: byCollegeMap.size,
      totalDomains: byDomainMap.size,
      totalImports: allImports.length > 0 ? allImports.length : fallbackImportCount,
      newRecords: allImports.reduce((s, i) => s + Number(i.newRecords || 0), 0),
      updatedRecords: allImports.reduce((s, i) => s + Number(i.updatedRecords || 0), 0),
      duplicatesPrevented: allImports.reduce((s, i) => s + Number(i.duplicatesPrevented || 0), 0),
      overallTotalAmount: batches.reduce((s, b) => s + (b.totalAmountInBatch !== null ? b.totalAmountInBatch : 0), 0)
    };

    return res.json({
      success: true,
      summary,
      batches,
      byDomain: Array.from(byDomainMap.values()),
      byCollege: Array.from(byCollegeMap.values()).map((c) => ({ ...c, courses: Array.from(c.courses) })),
      imports: allImports
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
};

/**
 * Real-Time Incremental Workspace WebSocket Server (/ws/workspace)
 * Supports 1,000+ concurrent isolated student design sessions:
 * - Authenticates via JWT and isolates state per (userId, taskId).
 * - Processes incremental element/page delta patches with optimistic version control.
 * - Debounces MongoDB persistence (2.5s) to prevent write storms.
 * - Cleans up idle sessions and dead connections automatically.
 */
const { WebSocketServer } = require('ws');
const jwt = require('jsonwebtoken');
const systemLogger = require('./systemLogger');
const DomainTask = require('../models/DomainTask');
const StudentDomainProgress = require('../models/StudentDomainProgress');

const JWT_SECRET = process.env.JWT_SECRET || 'stackqueue_secret_jwt_key_2026_super_secure_it_platform';
const FLUSH_DEBOUNCE_MS = 2500;
const SESSION_IDLE_TTL_MS = 10 * 60 * 1000;

// Map<sessionKey, { userId, taskId, version, doc, dirty, flushTimer, lastActiveAt, sockets: Set }>
const sessions = new Map();
let wss = null;

function applyDeltaOps(doc, ops = []) {
  if (!doc || !Array.isArray(doc.pages)) return doc;
  const next = {
    ...doc,
    pages: doc.pages.map((p) => ({ ...p, elements: Array.isArray(p.elements) ? [...p.elements] : [] }))
  };

  for (const op of ops) {
    if (!op || !op.op) continue;
    if (op.op === 'project_meta' && op.data) {
      if (typeof op.data.projectName === 'string') next.projectName = op.data.projectName;
      continue;
    }
    const page = next.pages.find((p) => p.id === op.pageId) || next.pages[0];
    if (!page) continue;

    if (op.op === 'upsert_element' && op.data && op.data.id) {
      const idx = page.elements.findIndex((el) => el.id === op.data.id);
      if (idx >= 0) {
        page.elements[idx] = { ...page.elements[idx], ...op.data };
      } else {
        page.elements.push(op.data);
      }
    } else if (op.op === 'remove_element' && op.elementId) {
      page.elements = page.elements.filter((el) => el.id !== op.elementId);
    } else if (op.op === 'replace_page_elements' && Array.isArray(op.elements)) {
      page.elements = op.elements;
    } else if (op.op === 'sync_doc' && op.doc && Array.isArray(op.doc.pages)) {
      return op.doc;
    }
  }
  return next;
}

async function flushSessionToDb(sessionKey) {
  const sess = sessions.get(sessionKey);
  if (!sess || !sess.dirty || !sess.doc) return;
  const mongoose = require('mongoose');
  if (!mongoose.Types.ObjectId.isValid(sess.userId) || !mongoose.Types.ObjectId.isValid(sess.taskId)) {
    sess.dirty = false;
    return;
  }

  sess.dirty = false;
  try {
    await StudentDomainProgress.findOneAndUpdate(
      { studentId: sess.userId, domainTaskId: sess.taskId },
      {
        $set: {
          'draft.studioDocument': sess.doc,
          'draft.textAnswer': sess.doc.projectName || '',
          'draft.savedAt': new Date()
        }
      },
      { upsert: true }
    );
  } catch (err) {
    // Re-mark dirty so next flush retries safely
    sess.dirty = true;
    systemLogger.warn(`[WorkspaceWS] DB flush retry pending for ${sessionKey}: ${err.message}`);
  }
}

function scheduleFlush(sessionKey) {
  const sess = sessions.get(sessionKey);
  if (!sess) return;
  sess.dirty = true;
  if (sess.flushTimer) clearTimeout(sess.flushTimer);
  sess.flushTimer = setTimeout(() => {
    sess.flushTimer = null;
    flushSessionToDb(sessionKey);
  }, FLUSH_DEBOUNCE_MS);
  if (sess.flushTimer.unref) sess.flushTimer.unref();
}

function attachWorkspaceWsServer(httpServer) {
  if (!httpServer || wss) return wss;

  wss = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });

  httpServer.on('upgrade', (request, socket, head) => {
    const parsed = new URL(request.url, 'http://localhost');
    if (parsed.pathname !== '/ws/workspace') {
      return;
    }

    const token = parsed.searchParams.get('token');
    const taskId = parsed.searchParams.get('taskId');
    if (!token || !taskId) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      wss.handleUpgrade(request, socket, head, (ws) => {
        ws.userId = decoded.id;
        ws.taskId = String(taskId);
        ws.isAlive = true;
        wss.emit('connection', ws, request);
      });
    } catch (_) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    const sessionKey = `${ws.userId}:${ws.taskId}`;
    let sess = sessions.get(sessionKey);
    if (!sess) {
      sess = {
        userId: ws.userId,
        taskId: ws.taskId,
        version: 1,
        doc: null,
        dirty: false,
        flushTimer: null,
        lastActiveAt: Date.now(),
        sockets: new Set()
      };
      sessions.set(sessionKey, sess);
    }
    sess.sockets.add(ws);
    sess.lastActiveAt = Date.now();

    ws.send(JSON.stringify({ type: 'CONNECTED', sessionKey, version: sess.version }));

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        sess.lastActiveAt = Date.now();

        if (msg.type === 'PING') {
          ws.send(JSON.stringify({ type: 'PONG', ts: Date.now() }));
          return;
        }

        if (msg.type === 'INIT_DOC' && msg.doc) {
          if (!sess.doc) {
            sess.doc = msg.doc;
            sess.version = msg.version || 1;
          }
          ws.send(JSON.stringify({ type: 'ACK', version: sess.version }));
          return;
        }

        if (msg.type === 'PATCH') {
          const baseVersion = Number(msg.baseVersion || 0);
          if (sess.doc && baseVersion > 0 && baseVersion < sess.version) {
            // Conflict detected: return authoritative state so client reconciles cleanly
            ws.send(JSON.stringify({
              type: 'CONFLICT',
              version: sess.version,
              doc: sess.doc
            }));
            return;
          }

          if (!sess.doc && msg.fallbackDoc) {
            sess.doc = msg.fallbackDoc;
          }
          if (sess.doc && Array.isArray(msg.ops)) {
            sess.doc = applyDeltaOps(sess.doc, msg.ops);
          }
          sess.version += 1;
          scheduleFlush(sessionKey);

          // Acknowledge sender and sync any other tabs of the same user
          const ackPayload = JSON.stringify({ type: 'ACK', version: sess.version });
          ws.send(ackPayload);
          for (const peer of sess.sockets) {
            if (peer !== ws && peer.readyState === 1) {
              peer.send(JSON.stringify({ type: 'REMOTE_PATCH', version: sess.version, ops: msg.ops }));
            }
          }
        }
      } catch (err) {
        ws.send(JSON.stringify({ type: 'ERROR', message: err.message }));
      }
    });

    ws.on('close', () => {
      sess.sockets.delete(ws);
      if (sess.sockets.size === 0 && sess.dirty) {
        flushSessionToDb(sessionKey);
      }
    });
  });

  // Periodic heartbeat & idle session eviction
  const interval = setInterval(() => {
    if (!wss) return;
    const now = Date.now();
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
    for (const [key, sess] of sessions.entries()) {
      if (sess.sockets.size === 0 && !sess.dirty && now - sess.lastActiveAt > SESSION_IDLE_TTL_MS) {
        sessions.delete(key);
      }
    }
  }, 30000);
  if (interval.unref) interval.unref();

  systemLogger.info('[WorkspaceWS] Real-time incremental workspace WebSocket attached at /ws/workspace.');
  return wss;
}

function getWsStats() {
  return {
    activeConnections: wss ? wss.clients.size : 0,
    activeSessions: sessions.size
  };
}

module.exports = {
  attachWorkspaceWsServer,
  getWsStats
};

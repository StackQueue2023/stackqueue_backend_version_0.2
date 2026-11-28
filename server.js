// Global environment polyfills for Node.js serverless runtimes (AWS Lambda / Vercel)
if (typeof global.DOMMatrix === 'undefined') {
  global.DOMMatrix = class DOMMatrix {
    constructor() {
      this.a = 1; this.b = 0; this.c = 0; this.d = 1; this.e = 0; this.f = 0;
      this.m11 = 1; this.m12 = 0; this.m13 = 0; this.m14 = 0;
      this.m21 = 0; this.m22 = 1; this.m23 = 0; this.m24 = 0;
      this.m31 = 0; this.m32 = 0; this.m33 = 1; this.m34 = 0;
      this.m41 = 0; this.m42 = 0; this.m43 = 0; this.m44 = 1;
    }
  };
}
if (typeof global.DOMPoint === 'undefined') {
  global.DOMPoint = class DOMPoint {
    constructor(x = 0, y = 0, z = 0, w = 1) {
      this.x = x; this.y = y; this.z = z; this.w = w;
    }
  };
}
if (typeof global.DOMRect === 'undefined') {
  global.DOMRect = class DOMRect {
    constructor(x = 0, y = 0, width = 0, height = 0) {
      this.x = x; this.y = y; this.width = width; this.height = height;
      this.top = y; this.right = x + width; this.bottom = y + height; this.left = x;
    }
  };
}

const path = require('path');
const fs = require('fs');
if (!process.env.VERCEL) {
  const envPath = fs.existsSync(path.join(__dirname, '.env')) ? path.join(__dirname, '.env') : path.join(__dirname, '..', '.env');
  require('dotenv').config({ path: envPath });
}
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const mongoose = require('mongoose');
const connectDB = require('./config/db');
const crypto = require('crypto');
const { captureError } = require('./services/errorAlertService');
const systemLogger = require('./services/systemLogger');
const {
  requestDiagnosticsMiddleware,
  recordCrashState,
  getDiagnosticsSummary,
  getLastRequest
} = require('./services/requestDiagnosticsService');
const {
  compressionMiddleware,
  generalApiLimiter,
  authLimiter,
  requestTimeoutAndSlowMonitor
} = require('./middleware/performanceGuard');
const cacheService = require('./services/cacheService');
const { attachWorkspaceWsServer, getWsStats } = require('./services/workspaceWsServer');

// Process-Level Exception & Rejection Handlers — Bulletproof Error Containment
process.on('unhandledRejection', (reason, promise) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  systemLogger.error(`[Process Unhandled Rejection]: ${err.message}`, {
    stack: err.stack,
    type: 'unhandledRejection',
    lastRequest: getLastRequest()
  });
  captureError(err, {
    service: 'Node.js Process (Unhandled Rejection)',
    severity: 'HIGH',
    impact: 'Asynchronous promise rejected without an error handler. Process maintained running without exit.',
    diagnosticDetails: { lastRequest: getLastRequest() }
  }).catch(() => {});
});

process.on('uncaughtException', async (err) => {
  systemLogger.fatal(`[Process Uncaught Exception]: ${err.message}`, {
    stack: err.stack,
    type: 'uncaughtException',
    lastRequest: getLastRequest()
  });

  // Record complete crash state and dispatch immediate emergency admin email
  try {
    await recordCrashState(err, 'UNCAUGHT_EXCEPTION', 1);
  } catch (alertErr) {
    systemLogger.error(`[Emergency Alert Failed]: ${alertErr.message}`);
  }

  // If supervised by watchdog daemon or PM2, exit cleanly so the supervisor restarts cleanly with backoff.
  // If running standalone, maintain the process unless it's a fatal out-of-memory or V8 corruption.
  const isSupervised = process.env.SUPERVISED_BY_DAEMON === 'true' || process.env.pm_id !== undefined;
  if (isSupervised) {
    systemLogger.warn('[Process] Supervised environment detected. Initiating clean recovery restart via supervisor...');
    setTimeout(() => {
      process.exit(1);
    }, 1000);
  } else {
    systemLogger.warn('[Process] Standalone mode: Recovering from uncaught exception. Server remains active.');
  }
});

const app = express();

// Ensure Database Connection in Serverless / Cold-Start Environments
app.use(async (req, res, next) => {
  if (mongoose.connection.readyState !== 1) {
    try {
      await connectDB();
    } catch (err) {
      systemLogger.warn(`[DB Connection Middleware Error]: ${err.message}`);
      return res.status(503).json({
        success: false,
        message: 'Database connection is in progress. Please retry in a few moments.',
        error: err.message
      });
    }
  }
  next();
});

// Middleware
app.set('trust proxy', 1);
app.use(compressionMiddleware);
app.use(cors({
  origin: true,
  credentials: true
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(requestTimeoutAndSlowMonitor);
app.use('/api', generalApiLimiter);
app.use('/api/auth', authLimiter);

// Malformed JSON Syntax Error Guard (Prevents invalid payloads from bubbling up as unhandled server crashes)
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    systemLogger.warn(`[Malformed JSON Request]: ${req.method} ${req.originalUrl} from ${req.ip}`);
    return res.status(400).json({
      success: false,
      message: 'Invalid JSON payload received. Please verify request body syntax.',
      requestId: req.requestId
    });
  }
  next(err);
});

if (process.env.NODE_ENV !== 'test' && process.env.NODE_ENV !== 'production') {
  app.use(morgan('dev'));
}

// Request ID & Correlation Tracking Middleware
app.use((req, res, next) => {
  req.requestId = req.headers['x-request-id'] || `REQ-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  res.setHeader('X-Request-Id', req.requestId);
  next();
});

// Real-Time Request Lifecycle & Diagnostics Tracking Middleware
app.use(requestDiagnosticsMiddleware);

// Root endpoint to verify server status from browser / Vercel
app.get('/', (req, res) => {
  const isVercel = !!process.env.VERCEL;
  const hasDbUri = !!process.env.MONGODB_URI;
  res.status(200).json({
    success: true,
    message: 'STACK QUEUE Backend API is running successfully.',
    environment: isVercel ? 'Vercel Serverless' : (process.env.NODE_ENV || 'development'),
    databaseConfigured: hasDbUri,
    databaseStatus: mongoose.connection.readyState === 1 ? 'connected' : (hasDbUri ? 'connecting' : 'MONGODB_URI missing in Environment Variables'),
    timestamp: new Date().toISOString(),
    endpoints: {
      health: '/api/health',
      monitoring: '/api/monitoring/system-health',
      diagnostics: '/api/monitoring/request-diagnostics'
    }
  });
});

app.get('/api', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'STACK QUEUE API Root',
    status: 'online'
  });
});

// Health Check with Separate Backend API and MongoDB Statuses
const healthHandler = (req, res) => {
  const dbStates = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting'
  };
  const hasDbUri = !!process.env.MONGODB_URI;
  const dbReadyState = mongoose.connection.readyState;
  const dbState = hasDbUri ? (dbStates[dbReadyState] || 'unknown') : 'MONGODB_URI not configured';
  const isDbConnected = dbReadyState === 1;

  res.status(isDbConnected || !process.env.VERCEL ? (isDbConnected ? 200 : 503) : 200).json({
    status: isDbConnected ? 'healthy' : (hasDbUri ? 'degraded' : 'setup_required'),
    platform: 'STACK QUEUE Enterprise API',
    backendApi: 'online',
    database: dbState,
    mongodb: {
      status: isDbConnected ? 'connected' : dbState,
      connected: isDbConnected,
      host: mongoose.connection.host || 'offline',
      readyState: dbReadyState,
      databaseName: mongoose.connection.name || 'stackqueue_2'
    },
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    version: '1.0.0'
  });
};

app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

// Real-Time Request Performance & Diagnostic Flight-Recorder Endpoint
app.get('/api/monitoring/request-diagnostics', (req, res) => {
  res.json({
    success: true,
    data: getDiagnosticsSummary()
  });
});

// Comprehensive Real-Time System Health & Diagnostics Endpoint
app.get('/api/monitoring/system-health', (req, res) => {
  const dbStates = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting'
  };
  const dbState = dbStates[mongoose.connection.readyState] || 'unknown';
  const metrics = systemLogger.getSystemMetrics();
  const recentLogs = systemLogger.getRecentEvents(25);

  res.json({
    success: true,
    platform: 'STACK QUEUE Enterprise Core',
    status: mongoose.connection.readyState === 1 ? 'operational' : 'degraded',
    uptimeSeconds: metrics.uptimeSeconds,
    pid: metrics.pid,
    supervised: process.env.SUPERVISED_BY_DAEMON === 'true' || process.env.pm_id !== undefined,
    supervisorType: process.env.pm_id !== undefined ? 'PM2' : (process.env.SUPERVISED_BY_DAEMON === 'true' ? 'WatchdogDaemon' : 'Standalone'),
    daemonRestartCount: process.env.DAEMON_RESTART_COUNT || '0',
    memory: metrics.memoryMB,
    database: {
      state: dbState,
      readyState: mongoose.connection.readyState,
      host: mongoose.connection.host || 'offline',
      name: mongoose.connection.name || 'stackqueue'
    },
    schedulers: (() => {
      try {
        const { getSchedulerStatus } = require('./services/schedulerManager');
        return getSchedulerStatus();
      } catch (_) {
        return { active: false, databaseReady: mongoose.connection.readyState === 1 };
      }
    })(),
    recentEventsCount: recentLogs.length,
    recentEvents: recentLogs
  });
});

// Serve static uploads
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Routes
app.use('/api/auth', require('./routes/authRoutes'));
app.use('/api/student', require('./routes/studentRoutes'));
app.use('/api/challenges', require('./routes/challengeRoutes'));
app.use('/api/trainer', require('./routes/trainerRoutes'));
app.use('/api/admin/batches', require('./routes/batchRoutes'));
app.use('/api/admin/departments', require('./routes/departmentRoutes'));
app.use('/api/admin/tutors', require('./routes/adminTutorRoutes'));
app.use('/api/admin/offers', require('./routes/offerRoutes'));
app.use('/api/tutors/email', require('./routes/tutorEmailRoutes'));
app.use('/api/admin', require('./routes/adminRoutes'));
app.use('/api/projects', require('./routes/projectRoutes'));
app.use('/api/payments', require('./routes/paymentRoutes'));
app.use('/api/attendance', require('./routes/attendanceRoutes'));
app.use('/api/leaderboard', require('./routes/leaderboardRoutes'));
app.use('/api/sessions', require('./routes/sessionRoutes'));
app.use('/api/tasks', require('./routes/studentTaskRoutes'));
app.use('/api/guidance', require('./routes/guidanceRoutes'));
app.use('/api/interview', require('./routes/interviewRoutes'));
app.use('/api/interview-arena', require('./routes/interviewRoutes'));
app.use('/api/contact', require('./routes/contactRoutes'));
app.use('/api/lms', require('./routes/lmsRoutes'));
app.use('/api/portal', require('./routes/portalRoutes'));
app.use('/api/domain', require('./routes/domainRoutes'));
app.use('/api/tutor/domain', require('./routes/tutorDomainRoutes'));
app.use('/api/admin/syllabus', require('./routes/adminSyllabusRoutes'));
app.use('/api/admin/management', require('./routes/adminManagementRoutes'));
app.use('/api/admin/analytics', require('./routes/adminAnalyticsRoutes'));
app.use('/api/announcements', require('./routes/announcementRoutes'));
app.use('/api/tutor/progress', require('./routes/tutorProgressRoutes'));
app.use('/api/monitoring', require('./routes/monitoringRoutes'));
app.use('/api/training-management', require('./routes/trainingManagementRoutes'));
app.use('/api/college-financial', require('./routes/collegeFinancialRoutes'));
app.use('/api/adaptive-questions', require('./routes/adaptiveQuestionRoutes'));
app.use('/api/workspace', require('./routes/workspaceRoutes'));
app.use('/api/internship', require('./routes/internshipRoutes'));
app.use('/api', require('./routes/collegeTrainingSyllabusRoutes'));

// 404 handler
app.use((req, res) => {
  res.status(404).json({ success: false, message: `Route ${req.originalUrl} not found` });
});

// Error handling middleware
app.use((err, req, res, _next) => {
  console.error('[Server Error]', err);
  let statusCode = err.status || err.statusCode || 500;
  let message = err.message || 'Internal Server Error';

  if (err.code === 11000 || (err.message && err.message.includes('E11000'))) {
    const keyValMatch = err.message.match(/dup key:\s*\{\s*(\w+):\s*"([^"]+)"\s*\}/) || err.message.match(/dup key:\s*\{\s*(\w+):\s*([^\s}]+)\s*\}/);
    if (keyValMatch) {
      const field = keyValMatch[1];
      const val = keyValMatch[2];
      const fieldLabel = field.charAt(0).toUpperCase() + field.slice(1);
      if (err.message.includes('colleges')) {
        message = `College ${fieldLabel} '${val}' already exists. Please enter a unique ${field}.`;
      } else if (err.message.includes('batches')) {
        message = `Batch ${fieldLabel} '${val}' already exists. Please enter a unique ${field}.`;
      } else {
        message = `${fieldLabel} '${val}' already exists. Please enter a unique ${field}.`;
      }
    } else {
      message = 'Record already exists. Please enter a unique value.';
    }
    return res.status(400).json({ success: false, message, requestId: req.requestId });
  }

  // Trigger Real-Time Error Alert for 5xx or unhandled operational failures
  if (statusCode >= 500) {
    systemLogger.error(`[API 500 Error] ${req.method} ${req.originalUrl}: ${message}`, {
      stack: err.stack,
      requestId: req.requestId,
      ip: req.ip
    });
    captureError(err, {
      req,
      service: 'Express API Server',
      statusCode,
      severity: 'CRITICAL',
      impact: `HTTP ${statusCode} server exception on ${req.method} ${req.originalUrl}`
    }).catch(() => {});
  }

  res.status(statusCode).json({
    success: false,
    message: statusCode >= 500 ? (process.env.NODE_ENV === 'production' ? 'Internal Server Error. The issue has been reported.' : message) : message,
    requestId: req.requestId
  });
});

const PORT = process.env.PORT || 5000;
let server = null;
let isShuttingDown = false;

/**
 * Clean Graceful Shutdown Handler
 */
const gracefulShutdown = (signal) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  systemLogger.info(`[Process] Manual stop signal (${signal}) received. Commencing graceful shutdown...`);

  // 1. Stop background schedulers
  try {
    const { stopAllSchedulers } = require('./services/schedulerManager');
    stopAllSchedulers();
  } catch (_) {}

  const closeDbAndExit = (code = 0) => {
    mongoose.connection.close(false).then(() => {
      systemLogger.info(`[Process] MongoDB connections closed. Terminating process cleanly with code ${code}.`);
      process.exit(code);
    }).catch((dbErr) => {
      systemLogger.warn(`[Process] DB close warning during shutdown: ${dbErr.message}`);
      process.exit(code);
    });
  };

  // 2. Close HTTP server to stop accepting new requests
  if (server) {
    server.close(() => {
      systemLogger.info('[Process] HTTP server closed gracefully.');
      closeDbAndExit(0);
    });

    // Force kill if graceful close hangs beyond 5 seconds
    setTimeout(() => {
      systemLogger.warn('[Process] Shutdown exceeded 5s timeout. Forcing exit.');
      process.exit(0);
    }, 5000).unref();
  } else {
    closeDbAndExit(0);
  }
};

/**
 * STACK QUEUE Master Server Startup Sequence
 * 
 * 1. Load environment variables.
 * 2. Initialize MongoDB connection.
 * 3. Wait for successful database connection.
 * 4. Initialize database-dependent services.
 * 5. Start all background schedulers exactly once.
 * 6. Start the HTTP server.
 * 7. Enable monitoring and health checks.
 */
async function startServer(port = process.env.PORT || 5000) {
  if (process.env.VERCEL) {
    return null; // Vercel serverless exports the app without listening on a port
  }

  try {
    systemLogger.info('[Server Startup] Step 1: Environment variables loaded.');

    // Step 2 & 3: Initialize and wait for successful MongoDB connection
    systemLogger.info('[Server Startup] Step 2 & 3: Connecting to MongoDB and waiting for readiness...');
    const { connectWithRetry } = require('./config/db');
    await connectWithRetry(10, 2000);
    systemLogger.info('[Server Startup] MongoDB readyState verified as connected (1).');

    // Step 4: Initialize database-dependent services
    systemLogger.info('[Server Startup] Step 4: Initializing database-dependent services...');
    try {
      const { deduplicateColleges } = require('./controllers/adminController');
      await deduplicateColleges();
    } catch (dedupErr) {
      systemLogger.warn(`[Startup DB Service Warning]: ${dedupErr.message}`);
    }

    // Step 5: Start all background schedulers exactly once (only on primary/worker-0)
    if (process.env.DISABLE_SCHEDULERS !== 'true') {
      systemLogger.info('[Server Startup] Step 5: Starting background schedulers exactly once...');
      const { startAllSchedulers } = require('./services/schedulerManager');
      startAllSchedulers();
    } else {
      systemLogger.info('[Server Startup] Step 5: Background schedulers skipped on secondary cluster worker.');
    }

    // Step 6: Start the HTTP server with high-concurrency TCP backlog (2048)
    return await new Promise((resolve, reject) => {
      server = app.listen(port, '0.0.0.0', 2048, () => {
        const assignedPort = server.address()?.port || port;
        systemLogger.info(`[Server Startup] Step 6: HTTP server listening on port ${assignedPort} in ${process.env.NODE_ENV || 'development'} mode (PID: ${process.pid})`);

        server.keepAliveTimeout = 120000;
        server.headersTimeout = 125000;
        server.requestTimeout = 300000;

        // Attach real-time incremental workspace WebSocket server
        attachWorkspaceWsServer(server);

        // Step 7: Enable monitoring and health checks
        systemLogger.info('[Server Startup] Step 7: Monitoring and health checks active and ready.');
        resolve(server);
      });

      server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
          systemLogger.warn(`[Port Conflict] Port ${port} is temporarily busy. Retrying in 2 seconds...`);
          setTimeout(() => {
            try {
              if (server) server.close();
            } catch (_) {}
            server.listen(port);
          }, 2000);
        } else {
          systemLogger.fatal(`[Server Listen Error]: ${err.message}`, { stack: err.stack });
          reject(err);
        }
      });

      process.on('SIGINT', () => gracefulShutdown('SIGINT'));
      process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    });
  } catch (err) {
    systemLogger.fatal(`[Server Startup Fatal]: ${err.message}`, { stack: err.stack });
    process.exit(1);
  }
}

// Automatically start server when executed directly as the main script
if (!process.env.VERCEL && require.main === module) {
  startServer().catch(err => {
    systemLogger.fatal(`[Unhandled Startup Error]: ${err.message}`);
  });
}

module.exports = app;
module.exports.app = app;
module.exports.server = server;
module.exports.startServer = startServer;

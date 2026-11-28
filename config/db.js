const dns = require('dns');
const mongoose = require('mongoose');
const { captureError, flushFallbackQueue } = require('../services/errorAlertService');
const systemLogger = require('../services/systemLogger');

// Prevent querySrv ETIMEOUT on Windows c-ares DNS resolver for mongodb+srv:// URIs
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch {}

const DEFAULT_MONGODB_URI = 'mongodb+srv://STACK_QUEUE:stack2023@stackqueuecluster.wfarxbd.mongodb.net/stackqueue_2?retryWrites=true&w=majority';

let cachedConnectionPromise = null;
let isConnecting = false;
let reconnectTimer = null;
let reconnectAttempts = 0;
let hasInitialConnectionEstablished = false;
const BASE_RECONNECT_DELAY_MS = 3000;
const MAX_RECONNECT_DELAY_MS = 30000;

const mongoOptions = {
  maxPoolSize: process.env.VERCEL ? 10 : (parseInt(process.env.MONGO_MAX_POOL_SIZE, 10) || 100),
  minPoolSize: process.env.VERCEL ? 0 : (parseInt(process.env.MONGO_MIN_POOL_SIZE, 10) || 10),
  maxConnecting: 15,
  maxIdleTimeMS: 30000,
  waitQueueTimeoutMS: 10000,
  serverSelectionTimeoutMS: 8000,
  socketTimeoutMS: 45000,
  heartbeatFrequencyMS: 10000,
  compressors: ['zlib'],
  autoIndex: false
};

// Disable Mongoose query buffering to prevent 10-second hangs on disconnected queries
mongoose.set('bufferCommands', false);

// MongoDB Connection Event Listeners
mongoose.connection.on('connected', () => {
  reconnectAttempts = 0;
  isConnecting = false;
  hasInitialConnectionEstablished = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  systemLogger.info(`[MongoDB] Connection established successfully to ${mongoose.connection.host} (${mongoose.connection.name})`);

  // Flush fallback queue safely after connection is active
  flushFallbackQueue().catch(err => {
    systemLogger.warn(`[MongoDB Fallback Flush Error]: ${err.message}`);
  });
});

mongoose.connection.on('error', (err) => {
  isConnecting = false;
  systemLogger.error(`[MongoDB Event Error]: ${err.message}`, { stack: err.stack });

  // Only dispatch alert if database was previously connected to avoid false alarms during initial boot
  if (hasInitialConnectionEstablished) {
    captureError(err, {
      service: 'MongoDB Database Service',
      severity: 'CRITICAL',
      impact: 'Database operation failure / network socket error'
    }).catch(() => {});
  }
});

mongoose.connection.on('disconnected', () => {
  isConnecting = false;
  cachedConnectionPromise = null;
  systemLogger.warn('[MongoDB Event Disconnected]: Connection lost. Server will maintain state and reconnect.');

  // Only dispatch alert if database was established and then unexpectedly lost
  if (hasInitialConnectionEstablished) {
    captureError(new Error('MongoDB disconnected from server cluster'), {
      service: 'MongoDB Database Service',
      severity: 'HIGH',
      impact: 'MongoDB disconnected - queries will return 503 until reconnected'
    }).catch(() => {});
  }

  // Trigger safe auto-reconnection loop if not in Vercel
  if (!process.env.VERCEL) {
    scheduleReconnect();
  }
});

mongoose.connection.on('reconnectFailed', () => {
  isConnecting = false;
  systemLogger.error('[MongoDB Event ReconnectFailed]: Built-in reconnect exhausted. Engaging custom backoff loop.');
  if (hasInitialConnectionEstablished) {
    captureError(new Error('MongoDB reconnect failed after maximum internal attempts'), {
      service: 'MongoDB Database Service',
      severity: 'CRITICAL',
      impact: 'Persistent database outage - custom reconnect loop active'
    }).catch(() => {});
  }

  if (!process.env.VERCEL) {
    scheduleReconnect();
  }
});

function scheduleReconnect() {
  if (isConnecting || mongoose.connection.readyState === 1 || mongoose.connection.readyState === 2) {
    return;
  }

  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  reconnectAttempts++;
  const delay = Math.min(BASE_RECONNECT_DELAY_MS * Math.pow(1.5, reconnectAttempts - 1), MAX_RECONNECT_DELAY_MS);
  systemLogger.info(`[MongoDB] Scheduling auto-reconnect attempt #${reconnectAttempts} in ${Math.round(delay / 1000)}s...`);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectDB({ isReconnect: true }).catch(err => {
      systemLogger.warn(`[MongoDB Reconnect Attempt #${reconnectAttempts} Failed]: ${err.message}`);
    });
  }, delay);
}

/**
 * Connect to MongoDB with deduplication mutex preventing multiple simultaneous attempts
 */
const connectDB = async (options = {}) => {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  // If a connection attempt is already in-flight, return the existing promise
  if (cachedConnectionPromise && (isConnecting || mongoose.connection.readyState === 2)) {
    return cachedConnectionPromise;
  }

  const uri = process.env.MONGODB_URI || DEFAULT_MONGODB_URI;
  isConnecting = true;

  cachedConnectionPromise = (async () => {
    try {
      const conn = await mongoose.connect(uri, mongoOptions);
      isConnecting = false;
      hasInitialConnectionEstablished = true;
      systemLogger.info(`[MongoDB] Connected successfully: ${conn.connection.host}`);
      return conn.connection;
    } catch (error) {
      isConnecting = false;
      cachedConnectionPromise = null;
      systemLogger.error(`[MongoDB Connection Error]: ${error.message}`, {
        stack: error.stack
      });

      // Avoid false alert emails during normal startup reconnect attempts
      if (hasInitialConnectionEstablished && !options.silent) {
        await captureError(error, {
          service: 'MongoDB Database Service',
          severity: 'CRITICAL',
          impact: 'MongoDB connection failed.'
        }).catch(() => {});
      }

      if (!process.env.VERCEL && options.autoReconnect !== false) {
        scheduleReconnect();
      }
      throw error;
    }
  })();

  return cachedConnectionPromise;
};

/**
 * Connect with retry for the server startup sequence.
 * Guarantees that MongoDB is ready before starting database-dependent services.
 */
async function connectWithRetry(maxAttempts = 10, initialDelayMs = 2000) {
  let attempt = 0;
  while (mongoose.connection.readyState !== 1) {
    attempt++;
    try {
      systemLogger.info(`[MongoDB Startup] Connecting to database (Attempt ${attempt}/${maxAttempts})...`);
      const conn = await connectDB({ autoReconnect: false, silent: true });
      systemLogger.info(`[MongoDB Startup] Database successfully connected and verified on attempt ${attempt}.`);
      return conn;
    } catch (err) {
      systemLogger.warn(`[MongoDB Startup] Attempt ${attempt} failed: ${err.message}`);
      if (attempt >= maxAttempts) {
        const fatalErr = new Error(`Failed to connect to MongoDB after ${maxAttempts} startup attempts: ${err.message}`);
        systemLogger.fatal(`[MongoDB Startup] ${fatalErr.message}`);
        throw fatalErr;
      }
      const delay = Math.min(initialDelayMs * Math.pow(1.5, attempt - 1), 15000);
      systemLogger.info(`[MongoDB Startup] Retrying in ${Math.round(delay / 1000)}s...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  return mongoose.connection;
}

module.exports = connectDB;
module.exports.connectDB = connectDB;
module.exports.connectWithRetry = connectWithRetry;
module.exports.scheduleReconnect = scheduleReconnect;
module.exports.isDbConnected = () => mongoose.connection.readyState === 1;

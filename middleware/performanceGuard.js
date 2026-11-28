/**
 * Enterprise Performance, Rate Limiting, Compression & Slow-Request Guard Middleware
 */
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const systemLogger = require('../services/systemLogger');

// Gzip/Deflate compression for API JSON responses > 1KB
const compressionMiddleware = compression({
  threshold: 1024,
  level: 6
});

// High-throughput API rate limiter (supports 1,000+ concurrent NAT/campus users)
const generalApiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: parseInt(process.env.RATE_LIMIT_MAX_PER_MIN, 10) || 2000,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/health' || req.path === '/api/health' || process.env.DISABLE_RATE_LIMIT === 'true',
  message: {
    success: false,
    message: 'Too many requests from this IP. Please slow down briefly.'
  }
});

// Stricter limiter for authentication endpoints (brute-force protection)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: parseInt(process.env.AUTH_RATE_LIMIT_MAX, 10) || 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.DISABLE_RATE_LIMIT === 'true',
  message: {
    success: false,
    message: 'Too many login attempts. Please try again in a few minutes.'
  }
});

// Request timeout & slow-query observability middleware
const SLOW_REQUEST_MS = parseInt(process.env.SLOW_REQUEST_THRESHOLD_MS, 10) || 2500;

const requestTimeoutAndSlowMonitor = (req, res, next) => {
  const start = process.hrtime.bigint();
  const isHeavyRoute = /syllabus|upload|pdf|report|export|generate|bulk/i.test(req.originalUrl || '');
  const timeoutMs = isHeavyRoute ? 120000 : 25000;

  const timer = setTimeout(() => {
    if (!res.headersSent) {
      systemLogger.warn(`[Request Timeout] ${req.method} ${req.originalUrl} exceeded ${timeoutMs}ms`, {
        requestId: req.requestId
      });
      res.status(504).json({
        success: false,
        message: 'Request timed out while processing. Please retry.',
        requestId: req.requestId
      });
    }
  }, timeoutMs);
  if (timer.unref) timer.unref();

  res.on('finish', () => {
    clearTimeout(timer);
    const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
    if (elapsedMs > SLOW_REQUEST_MS) {
      systemLogger.warn(`[Slow Request] ${req.method} ${req.originalUrl} took ${Math.round(elapsedMs)}ms (status ${res.statusCode})`, {
        requestId: req.requestId,
        elapsedMs: Math.round(elapsedMs)
      });
    }
  });

  res.on('close', () => clearTimeout(timer));
  next();
};

module.exports = {
  compressionMiddleware,
  generalApiLimiter,
  authLimiter,
  requestTimeoutAndSlowMonitor
};

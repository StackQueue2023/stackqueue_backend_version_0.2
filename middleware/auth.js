const jwt = require('jsonwebtoken');
const User = require('../models/User');
const cache = require('../services/cacheService');

const JWT_SECRET = process.env.JWT_SECRET || 'stackqueue_secret_jwt_key_2026_super_secure_it_platform';
const AUTH_CACHE_TTL_SEC = 30;

const invalidateUserAuthCache = async (userId) => {
  if (!userId) return;
  await cache.del(`auth:user:${userId.toString()}`);
};

const fetchActiveUserCached = async (userId) => {
  const key = `auth:user:${userId.toString()}`;
  return cache.getOrSet(key, AUTH_CACHE_TTL_SEC, async () => {
    const user = await User.findById(userId)
      .select('-password')
      .lean();
    if (!user || !user.isActive) return null;
    return user;
  });
};

const protect = async (req, res, next) => {
  let token;
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({ success: false, message: 'Authentication required. No token provided.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await fetchActiveUserCached(decoded.id);
    if (!user || !user.isActive) {
      return res.status(401).json({ success: false, message: 'User not found or account is deactivated.' });
    }

    // Verify course enrollment lifecycle if token is tied to a specific course enrollment
    if (decoded.enrollmentId) {
      const CollegeTrainingEnrollment = require('../models/CollegeTrainingEnrollment');
      const enrollment = await cache.getOrSet(`auth:enr:${decoded.enrollmentId}`, 20, async () => {
        return CollegeTrainingEnrollment.findById(decoded.enrollmentId)
          .select('status accountStatus tokenVersion studentId courseId collegeId collegeTrainingBatchId')
          .lean();
      });
      if (!enrollment || enrollment.status === 'COMPLETED' || enrollment.accountStatus !== 'ACTIVE' || (decoded.tokenVersion && enrollment.tokenVersion !== decoded.tokenVersion)) {
        return res.status(401).json({
          success: false,
          code: 'ENROLLMENT_COMPLETED_ACCESS_REVOKED',
          message: 'Access revoked: This course enrollment has been completed and credentials deactivated.'
        });
      }
      req.enrollment = enrollment;
    }

    req.user = user;
    next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Token invalid or expired.' });
  }
};

const optionalProtect = async (req, res, next) => {
  let token;
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return next();
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await fetchActiveUserCached(decoded.id);
    if (user && user.isActive) {
      req.user = user;
    }
  } catch (error) {
    // Continue without req.user for optional authentication
  }
  next();
};

module.exports = { protect, optionalProtect, invalidateUserAuthCache };

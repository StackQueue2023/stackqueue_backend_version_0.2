/**
 * Enterprise Hybrid Cache Service (Redis + Bounded In-Memory LRU + Singleflight Coalescing)
 * - Uses Redis automatically when REDIS_URL is configured and reachable.
 * - Falls back seamlessly to a bounded in-memory LRU cache (zero external dependency required).
 * - Coalesces concurrent cache misses (singleflight) so 1,000 simultaneous requests trigger only 1 DB query.
 */
const systemLogger = require('./systemLogger');

const MAX_MEMORY_ENTRIES = parseInt(process.env.CACHE_MAX_ENTRIES, 10) || 5000;
const memoryStore = new Map();
const inFlightRequests = new Map();

let redisClient = null;
let redisReady = false;

if (process.env.REDIS_URL) {
  try {
    const Redis = require('ioredis');
    redisClient = new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      lazyConnect: true,
      retryStrategy: (times) => Math.min(times * 500, 5000)
    });
    redisClient.on('ready', () => {
      redisReady = true;
      systemLogger.info('[CacheService] Redis connected and active.');
    });
    redisClient.on('error', (err) => {
      redisReady = false;
      systemLogger.warn(`[CacheService] Redis fallback to memory: ${err.message}`);
    });
    redisClient.connect().catch(() => {});
  } catch (err) {
    systemLogger.warn(`[CacheService] Redis init skipped: ${err.message}`);
  }
}

function evictIfNeeded() {
  if (memoryStore.size < MAX_MEMORY_ENTRIES) return;
  const oldestKey = memoryStore.keys().next().value;
  if (oldestKey !== undefined) memoryStore.delete(oldestKey);
}

async function get(key) {
  if (redisReady && redisClient) {
    try {
      const raw = await redisClient.get(key);
      if (raw !== null) return JSON.parse(raw);
    } catch (_) {}
  }

  const entry = memoryStore.get(key);
  if (!entry) return null;
  if (entry.expiresAt && Date.now() > entry.expiresAt) {
    memoryStore.delete(key);
    return null;
  }
  // Refresh LRU order
  memoryStore.delete(key);
  memoryStore.set(key, entry);
  return entry.value;
}

async function set(key, value, ttlSeconds = 60) {
  const expiresAt = ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : 0;
  evictIfNeeded();
  memoryStore.set(key, { value, expiresAt });

  if (redisReady && redisClient) {
    try {
      const serialized = JSON.stringify(value);
      if (ttlSeconds > 0) {
        await redisClient.set(key, serialized, 'EX', ttlSeconds);
      } else {
        await redisClient.set(key, serialized);
      }
    } catch (_) {}
  }
}

async function del(key) {
  memoryStore.delete(key);
  if (redisReady && redisClient) {
    try {
      await redisClient.del(key);
    } catch (_) {}
  }
}

async function delPattern(prefix) {
  for (const key of memoryStore.keys()) {
    if (key.startsWith(prefix)) memoryStore.delete(key);
  }
  if (redisReady && redisClient) {
    try {
      const keys = await redisClient.keys(`${prefix}*`);
      if (keys.length > 0) await redisClient.del(...keys);
    } catch (_) {}
  }
}

/**
 * Singleflight cache-aside helper: prevents thundering herd on cache miss.
 */
async function getOrSet(key, ttlSeconds, fetcher) {
  const cached = await get(key);
  if (cached !== null && cached !== undefined) return cached;

  if (inFlightRequests.has(key)) {
    return inFlightRequests.get(key);
  }

  const promise = (async () => {
    try {
      const fresh = await fetcher();
      if (fresh !== undefined && fresh !== null) {
        await set(key, fresh, ttlSeconds);
      }
      return fresh;
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  return promise;
}

function getStats() {
  return {
    backend: redisReady ? 'redis+memory' : 'memory-lru',
    memoryEntries: memoryStore.size,
    maxMemoryEntries: MAX_MEMORY_ENTRIES,
    inFlightCoalesced: inFlightRequests.size
  };
}

module.exports = {
  get,
  set,
  del,
  delPattern,
  getOrSet,
  getStats
};

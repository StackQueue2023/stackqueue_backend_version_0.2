/**
 * STACK QUEUE Multi-Core Cluster Launcher
 * Scales the stateless Express + WebSocket API across available CPU cores
 * with automatic worker crash recovery and graceful shutdown.
 */
const cluster = require('cluster');
const os = require('os');
const path = require('path');
const fs = require('fs');

if (!process.env.VERCEL) {
  const envPath = fs.existsSync(path.join(__dirname, '.env'))
    ? path.join(__dirname, '.env')
    : path.join(__dirname, '..', '.env');
  require('dotenv').config({ path: envPath });
}

const numWorkers = parseInt(process.env.CLUSTER_WORKERS, 10) || Math.min(os.cpus().length, 8);

if (cluster.isPrimary) {
  console.log(`[Cluster Primary ${process.pid}] Spawning ${numWorkers} worker processes for STACK QUEUE...`);

  for (let i = 0; i < numWorkers; i++) {
    cluster.fork({ CLUSTER_WORKER_INDEX: String(i) });
  }

  cluster.on('exit', (worker, code, signal) => {
    console.warn(`[Cluster Primary] Worker ${worker.process.pid} exited (code=${code}, signal=${signal}). Spawning replacement...`);
    setTimeout(() => {
      cluster.fork();
    }, 500);
  });

  const shutdown = (sig) => {
    console.log(`[Cluster Primary] Received ${sig}. Shutting down workers...`);
    for (const id of Object.keys(cluster.workers)) {
      cluster.workers[id]?.kill(sig);
    }
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
} else {
  // Only worker #0 runs background cron schedulers to prevent duplicate cron execution
  if (process.env.CLUSTER_WORKER_INDEX !== '0') {
    process.env.DISABLE_SCHEDULERS = 'true';
  }
  const { startServer } = require('./server');
  startServer(process.env.PORT || 5000);
}

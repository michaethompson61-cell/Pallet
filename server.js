import cluster from 'node:cluster';
import { env } from './src/config/env.js';
import { db } from './src/database/index.js';
import { createApp } from './src/app.js';
import { startScheduler, stopScheduler } from './src/services/scheduler.js';

// Several worker processes (WEB_CONCURRENCY > 1) share the port, the database and the photo folder.
// Background jobs run once, in the primary process only. With WEB_CONCURRENCY=1 everything runs in one process.
const workers = env.WEB_CONCURRENCY;
const shutdownTimeoutMs = 10_000;

function logStartup() {
  if (env.controller.enabled) {
    console.log(`Controller's Room is ON.${env.isProduction ? '' : ` Open http://localhost:${env.PORT}/${env.controller.path}`}`);
  } else {
    console.log("Controller's Room is OFF. Set CONTROLLER_PATH and CONTROLLER_PASSWORD in .env to turn it on (see .env.example).");
  }
}

function startWorker() {
  const app = createApp();
  const server = app.listen(env.PORT, () => {
    if (!cluster.isWorker) {
      console.log(`Jeff's Mega Store is running on http://localhost:${env.PORT} (${env.NODE_ENV}${workers > 1 ? `, ${workers} worker processes` : ''})`);
      logStartup();
    }
  });
  server.keepAliveTimeout = 65_000; // longer than most load balancers, so connections are reused instead of re-opened
  server.headersTimeout = 66_000;
  server.requestTimeout = 60_000;

  const stop = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), shutdownTimeoutMs).unref();
  };

  process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down...');
    stop();
  });
  process.on('SIGINT', stop);
}

if (workers > 1 && cluster.isPrimary) {
  let shuttingDown = false;
  const spawn = () => cluster.fork();

  for (let index = 0; index < workers; index += 1) spawn();
  startScheduler();

  // A worker that crashes is replaced straight away.
  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) return;
    console.error(`Worker ${worker.process.pid} stopped (code ${code}, signal ${signal}). Starting a replacement.`);
    spawn();
  });

  const stopAll = () => {
    shuttingDown = true;
    stopScheduler();
    for (const worker of Object.values(cluster.workers ?? {})) worker.process.kill('SIGTERM');
    setTimeout(() => process.exit(0), shutdownTimeoutMs).unref();
    const timer = setInterval(() => {
      if (Object.keys(cluster.workers ?? {}).length === 0) {
        clearInterval(timer);
        db.close();
        process.exit(0);
      }
    }, 200);
  };

  process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down...');
    stopAll();
  });
  process.on('SIGINT', stopAll);
} else {
  startWorker();
  if (!cluster.isWorker) startScheduler();
}

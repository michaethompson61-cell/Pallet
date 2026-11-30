import * as leaseRepository from '../repositories/leaseRepository.js';
import { backfillVariants, sweepOrphanUploads } from '../controller-room/uploads.js';
import { sweepImports } from '../controller-room/importService.js';
import * as orderEmailService from './orderEmailService.js';
import './settingsService.js'; // the retry uses the saved email settings

const timers = [];

// Runs `task` on a schedule. A lease makes sure only one process runs a given job at a time.
function schedule(name, everyMs, task, firstRunMs) {
  const run = async () => {
    if (!leaseRepository.acquire(`job:${name}`, Math.max(60_000, everyMs - 1000))) return;

    try {
      await task();
    } catch (error) {
      console.error(`[scheduler] ${name} failed`, error);
    } finally {
      leaseRepository.release(`job:${name}`);
    }
  };

  timers.push(setTimeout(run, firstRunMs).unref());
  timers.push(setInterval(run, everyMs).unref());
}

// Background work: resending order emails, tidying leftover photos and import reviews, and making small copies of older photos.
export function startScheduler() {
  schedule('order-email-retry', 5 * 60 * 1000, () => orderEmailService.retryPending(), 30_000);
  schedule('orphan-photos', 6 * 60 * 60 * 1000, async () => sweepOrphanUploads(), 60_000);
  schedule('import-cleanup', 10 * 60 * 1000, sweepImports, 90_000);
  schedule('photo-copies', 24 * 60 * 60 * 1000, () => backfillVariants(), 120_000);
}

export function stopScheduler() {
  for (const timer of timers.splice(0)) {
    clearTimeout(timer);
    clearInterval(timer);
  }
}

// Measures how the site answers many visitors at once. Run it while the site is running:
//   TARGET=http://localhost:3000 CONNECTIONS=200 DURATION=15 VISITORS=returning node scripts/loadtest.mjs
// VISITORS=returning (default): every visitor keeps the session cookie, as a browser does after the first page.
// VISITORS=new: every request arrives without a cookie, like a first visit (the harder case for the database).
// Results depend on the machine. The load generator uses CPU too, so run it on a separate computer for real numbers.
import autocannon from 'autocannon';

const target = process.env.TARGET ?? 'http://localhost:3000';
const connections = Number(process.env.CONNECTIONS ?? 100);
const duration = Number(process.env.DURATION ?? 10);
const visitors = process.env.VISITORS ?? 'returning';
const pages = (process.env.PAGES ?? '/,/pallet-lots,/lots/8101,/lots/8101/breakdown').split(',');

async function sessionCookie() {
  const response = await fetch(target + '/');
  const raw = response.headers.getSetCookie?.() ?? [response.headers.get('set-cookie') ?? ''];
  return raw.map((cookie) => cookie.split(';')[0]).filter(Boolean).join('; ');
}

const cookie = visitors === 'returning' ? await sessionCookie() : null;
console.log(`Target ${target} | ${connections} simultaneous visitors | ${visitors} visitors | ${duration} seconds per page\n`);

for (const page of pages) {
  const headers = { accept: 'text/html', ...(cookie ? { cookie } : {}) };
  const result = await autocannon({ url: target + page, connections, duration, pipelining: 1, headers });
  const failed = result.non2xx + result.errors + result.timeouts;
  console.log(
    `${page.padEnd(28)} ${String(Math.round(result.requests.average)).padStart(7)} req/s   ` +
      `median ${String(result.latency.p50).padStart(5)} ms   slowest 1% ${String(result.latency.p99).padStart(6)} ms   ` +
      `failed ${failed} of ${result.requests.total}`,
  );
}

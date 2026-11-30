// Checks every remote image/video URL in src/data/lots.json and reports the ones that no longer load.
// Usage: npm run media:check
import fs from 'node:fs';
import path from 'node:path';

const lots = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../src/data/lots.json'), 'utf8'));

const urls = new Set();
for (const lot of lots) {
  for (const url of [lot.image, ...lot.gallery, lot.video]) {
    if (url?.startsWith('http')) urls.add(url);
  }
}

async function isReachable(url) {
  const target = url.startsWith('https://images.pexels.com/') ? `${url}?auto=compress&cs=tinysrgb&w=400` : url;

  try {
    // A 1-byte ranged GET works on CDNs that reject HEAD requests.
    const response = await fetch(target, { headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(15000) });
    return response.ok || response.status === 206;
  } catch {
    return false;
  }
}

let broken = 0;

for (const url of urls) {
  const ok = await isReachable(url);
  if (!ok) broken += 1;
  console.log(`${ok ? 'OK    ' : 'BROKEN'} ${url}`);
}

console.log(`\n${urls.size - broken}/${urls.size} media links reachable.`);
if (broken > 0) {
  console.log('Replace broken links in src/data/lots.json, then run: npm run db:reset');
  process.exit(1);
}

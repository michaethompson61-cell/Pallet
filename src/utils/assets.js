import fs from 'node:fs';
import path from 'node:path';
import { env, rootDir } from '../config/env.js';

const publicDir = path.join(rootDir, 'public');
const versions = new Map();

// Adds ?v=<file modified time> so browsers re-download CSS/JS only when it changes.
export function assetUrl(urlPath) {
  if (!env.isProduction || !versions.has(urlPath)) {
    const { mtimeMs } = fs.statSync(path.join(publicDir, urlPath));
    versions.set(urlPath, Math.floor(mtimeMs));
  }

  return `${urlPath}?v=${versions.get(urlPath)}`;
}

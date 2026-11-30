import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';

// Sizes of the smaller copies made for uploaded photos (must match VARIANT_WIDTHS in controller-room/uploads.js).
const VARIANT_WIDTHS = [480, 960, 1600];
const UPLOADED = /^\/uploads\/lots\/([a-f0-9]{32})\.(?:jpg|png|webp|gif)$/;
const known = new Set(); // copies already confirmed to exist on disk

// Returns the address of the smallest copy that is at least `width` wide.
// Pexels photos are resized by Pexels; uploaded photos use the copies made at upload time, and the original if none exists yet.
export function imageUrl(url, width) {
  if (url.startsWith('https://images.pexels.com/')) {
    return `${url}?auto=compress&cs=tinysrgb&w=${width}`;
  }

  const match = UPLOADED.exec(url);
  const size = VARIANT_WIDTHS.find((candidate) => candidate >= width);

  if (!match || !size) {
    return url;
  }

  const name = `${match[1]}-w${size}.jpg`;

  if (!known.has(name)) {
    if (!fs.existsSync(path.join(env.uploadDir, 'lots', name))) return url;
    known.add(name);
  }

  return `/uploads/lots/${name}`;
}

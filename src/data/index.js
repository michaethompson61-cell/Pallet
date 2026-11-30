import fs from 'node:fs';
import path from 'node:path';

const read = (name) => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, name), 'utf8'));

// Static reference data loaded once at start-up. Lots and divisions live in the database (see database/seed.js).
export const departments = read('departments.json');
export const freightRates = read('freightRates.json');

import { pageTitle } from '../config/site.js';
import * as cartService from '../services/cartService.js';
import { parseQuickOrderRows, quickOrderRowSchema } from '../validators/schemas.js';

const ROWS_SHOWN = 8;

function renderPad(res, status, extra = {}) {
  res.status(status).render('pages/quickOrder', { title: pageTitle(`Quick Manifest Order Pad`), rowsShown: ROWS_SHOWN, rowErrors: {}, ...extra });
}

export function show(req, res) {
  renderPad(res, 200, { rows: [] });
}

export function submit(req, res) {
  const submitted = parseQuickOrderRows(req.body);
  const rowErrors = {};
  const valid = [];

  for (const row of submitted) {
    const check = quickOrderRowSchema.safeParse(row);
    if (check.success) valid.push({ ...check.data, row: row.row });
    else rowErrors[row.row] = check.error.issues[0].message;
  }

  const { added, problems } = cartService.addMany(req.session, valid);
  problems.forEach((problem) => { rowErrors[problem.row] = problem.message; });

  if (Object.keys(rowErrors).length === 0 && added.length > 0) {
    req.session.flash = { tone: 'success', message: `${added.length} lot${added.length > 1 ? 's' : ''} added to your wholesale order.` };
    return res.redirect('/wholesale-cart');
  }

  if (submitted.length === 0) {
    rowErrors._form = 'Enter at least one lot number.';
  } else if (Object.keys(rowErrors).length > 0) {
    rowErrors._form = 'No lots were added yet. Fix the rows below and try again.';
  }

  renderPad(res, 422, { rows: submitted, rowErrors });
}

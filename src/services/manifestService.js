import PDFDocument from 'pdfkit';
import * as lotRepository from '../repositories/lotRepository.js';
import * as manifestRepository from '../repositories/manifestRepository.js';
import { breakdown } from '../utils/manifest.js';
import { formatMoney } from '../utils/money.js';
import { presentLot } from './lotPresenter.js';
import { site } from '../config/site.js';
import { LOT_NUMBER_PATTERN } from '../validators/patterns.js';

const PREVIEW_LINES = 5;

const LINE_COLUMNS = [
  { title: 'Line', width: 30 },
  { title: 'UPC / SKU', width: 85 },
  { title: 'Item Description', width: 215 },
  { title: 'Condition', width: 80 },
  { title: 'Qty', width: 35 },
  { title: 'MSRP', width: 60 },
];

const FLOOR_COLUMNS = [
  { title: 'Lot', width: 62 },
  { title: 'Description', width: 238 },
  { title: 'Units', width: 40 },
  { title: 'MSRP', width: 65 },
  { title: 'Price', width: 65 },
  { title: 'Location', width: 60 },
];

// Spreadsheet apps run text that starts with = + - @ as a formula, so those cells get a leading quote.
const csvCell = (value) => {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const toCsv = (header, rows) => [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';

function lotLines(lotId, limit) {
  return manifestRepository.linesForLot(lotId, limit).map((line, index) => ({
    line_no: index + 1,
    upc: line.upc,
    description: line.description,
    condition: line.condition,
    msrp_cents: line.msrp_cents,
    qty: line.qty,
    image_url: line.image_url,
    msrp: formatMoney(line.msrp_cents),
  }));
}

export function getLotManifest(lotNumber) {
  if (!LOT_NUMBER_PATTERN.test(lotNumber)) return null;

  const row = lotRepository.findByLotNumber(lotNumber);
  if (!row) return null;

  const lot = presentLot(row);
  return { lot, lines: lotLines(lot.id, -1), distinctItems: manifestRepository.distinctItemsForLot(lot.id) };
}

export function getPreview(lotNumber) {
  const manifest = getLotManifest(lotNumber);
  if (!manifest) return null;

  const { lot, lines, distinctItems } = manifest;
  return { lot, lines: lines.slice(0, PREVIEW_LINES), remaining: Math.max(0, distinctItems - PREVIEW_LINES) };
}

// Full breakdown for the pallet page: every item, its quantity, unit price and its share of the pallet price.
export function getBreakdown(lotNumber) {
  if (!LOT_NUMBER_PATTERN.test(lotNumber)) return null;

  const row = lotRepository.findByLotNumber(lotNumber);
  if (!row) return null;

  const lot = presentLot(row);
  const items = lotLines(lot.id, -1).map((line) => ({
    upc: line.upc,
    description: line.description,
    condition: line.condition,
    msrpCents: line.msrp_cents,
    qty: line.qty,
    image: line.image_url,
  }));

  return { lot, ...breakdown(items, lot.priceCents) };
}

export function lotCsv({ lines }) {
  const rows = lines.map((line) => [line.line_no, line.upc, line.description, line.condition, line.qty, (line.msrp_cents / 100).toFixed(2)]);
  return toCsv(['Line', 'UPC / SKU', 'Item Description', 'Condition', 'Qty', 'MSRP'], rows);
}

export function listFloorLots() {
  return lotRepository.search({}, { limit: 500 }).map(presentLot);
}

export function floorCsv(lots) {
  const rows = lots.map((lot) => [lot.lotNumber, lot.hasTitle ? lot.title : '', lot.hasUnits ? lot.units : '', lot.hasMsrp ? lot.msrpCents / 100 : '', lot.hasPrice ? lot.priceCents / 100 : '', lot.location]);
  return toCsv(['Lot', 'Description', 'Units', 'MSRP', 'Wholesale Price', 'Location'], rows);
}

function writePdf(res, { title, subtitle, columns, rows }) {
  const doc = new PDFDocument({ size: 'LETTER', margin: 40, info: { Title: title } });
  doc.pipe(res);

  doc.font('Helvetica-Bold').fontSize(16).fillColor('#001e60').text(title);
  doc.font('Helvetica').fontSize(9).fillColor('#444650').text(subtitle).moveDown(1);

  const left = doc.page.margins.left;
  const rowHeight = 16;
  let y = doc.y;

  const drawRow = (cells, font) => {
    if (y > doc.page.height - doc.page.margins.bottom - rowHeight) {
      doc.addPage();
      y = doc.page.margins.top;
    }

    let x = left;
    doc.font(font).fontSize(8).fillColor('#0f1d26');
    cells.forEach((cell, index) => {
      doc.text(String(cell), x, y, { width: columns[index].width - 6, height: 10, ellipsis: true });
      x += columns[index].width;
    });
    y += rowHeight;
  };

  drawRow(columns.map((column) => column.title), 'Helvetica-Bold');
  rows.forEach((row) => drawRow(row, 'Helvetica'));
  doc.end();
}

export function streamLotPdf(res, { lot, lines }) {
  writePdf(res, {
    title: `Manifest ${lot.badgeLabel}`,
    subtitle: [lot.hasTitle ? lot.title : '', lot.hasUnits ? `${lot.units} units` : '', lot.hasMsrp ? `MSRP ${lot.msrp}` : '', lot.hasPrice ? `Wholesale ${lot.price}` : '', site.name].filter(Boolean).join(' | '),
    columns: LINE_COLUMNS,
    rows: lines.map((line) => [line.line_no, line.upc, line.description, line.condition, line.qty, line.msrp]),
  });
}

export function streamFloorPdf(res, lots) {
  writePdf(res, {
    title: "Today's Manifest",
    subtitle: `${site.name} | ${site.addressLine} | ${lots.length} lots in stock`,
    columns: FLOOR_COLUMNS,
    rows: lots.map((lot) => [lot.badgeLabel.replace('LOT #', ''), lot.hasTitle ? lot.title : '', lot.hasUnits ? lot.units : '', lot.msrp, lot.hasPrice ? lot.price : '', lot.location]),
  });
}

import { pageTitle } from '../config/site.js';
import * as manifestService from '../services/manifestService.js';

const attachment = (res, type, fileName) => {
  res.type(type);
  res.set('Content-Disposition', `attachment; filename="${fileName}"`);
  res.set('X-Content-Type-Options', 'nosniff');
};

// Builds the handler for one lot's manifest download: look the lot up, then send it in the chosen format.
const lotDownload = ({ type, extension, send }) => (req, res, next) => {
  const manifest = manifestService.getLotManifest(req.params.lotNumber);

  if (!manifest) {
    return next();
  }

  attachment(res, type, `manifest-${manifest.lot.lotNumber}.${extension}`);
  send(res, manifest);
};

// Same idea for "today's manifest", which covers every lot on the floor.
const floorDownload = ({ type, fileName, send }) => (req, res) => {
  attachment(res, type, fileName);
  send(res, manifestService.listFloorLots());
};

export function page(req, res) {
  res.render('pages/manifests', { title: pageTitle('Manifest Downloads'), lots: manifestService.listFloorLots() });
}

export function preview(req, res, next) {
  const data = manifestService.getPreview(req.params.lotNumber);

  if (!data) {
    return next();
  }

  res.render('partials/manifestPreview', { layout: false, ...data });
}

export const lotCsv = lotDownload({
  type: 'text/csv',
  extension: 'csv',
  send: (res, manifest) => res.send(manifestService.lotCsv(manifest)),
});

export const lotPdf = lotDownload({ type: 'application/pdf', extension: 'pdf', send: manifestService.streamLotPdf });

export const todayCsv = floorDownload({
  type: 'text/csv',
  fileName: 'todays-manifest.csv',
  send: (res, lots) => res.send(manifestService.floorCsv(lots)),
});

export const todayPdf = floorDownload({ type: 'application/pdf', fileName: 'todays-manifest.pdf', send: manifestService.streamFloorPdf });

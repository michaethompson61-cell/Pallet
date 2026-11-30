import * as freightService from '../services/freightService.js';
import * as cartService from '../services/cartService.js';
import * as lotRepository from '../repositories/lotRepository.js';
import * as subscriberRepository from '../repositories/subscriberRepository.js';
import { presentLot } from '../services/lotPresenter.js';
import { site } from '../config/site.js';

export function freightQuote(req, res) {
  res.json({ ok: true, quote: freightService.quote(req.valid.body) });
}

// "Lock Rate to Order": the rate is recalculated here, so the browser can never choose its own price.
export function freightLock(req, res) {
  const quote = freightService.quote(req.valid.body);
  cartService.lockFreight(req.session, quote);
  res.json({ ok: true, message: 'LTL carrier discount locked to your order.', quote });
}

export function manifestSearch(req, res) {
  const query = req.valid.query.q;
  const rows = lotRepository.search({ query }, { limit: 3 });

  res.json({
    ok: true,
    query,
    lots: rows.map(presentLot).map((lot) => ({
      manifestPreviewUrl: lot.manifestPreviewUrl,
      badgeLabel: lot.badgeLabel,
      title: lot.title,
      units: lot.units,
      location: lot.location,
    })),
    contact: { phoneDisplay: site.phoneDisplay, phoneHref: site.phoneHref },
  });
}

export function subscribe(req, res) {
  const isNew = subscriberRepository.add(req.valid.body.email);
  res.status(isNew ? 201 : 200).json({ ok: true, message: 'You are on the list for VIP pallet drops.' });
}

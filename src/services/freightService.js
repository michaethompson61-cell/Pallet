import { freightRates } from '../data/index.js';
import { site } from '../config/site.js';
import { formatMoney } from '../utils/money.js';
import { HttpError } from '../utils/httpError.js';

export const palletOptions = freightRates.palletOptions;
export const accessOptions = freightRates.accessOptions;

export function quote({ zip, pallets, access }) {
  const palletOption = palletOptions.find((option) => option.value === pallets);
  const accessOption = accessOptions.find((option) => option.value === access);

  if (!palletOption || !accessOption) {
    throw new HttpError(422, 'Choose a valid pallet count and delivery requirement.');
  }

  const cents = (palletOption.rate + accessOption.fee) * 100;

  return {
    zip,
    pallets,
    access,
    cents,
    price: formatMoney(cents),
    service: `LTL Freight Rate to Zip ${zip} (${pallets} Pallet${pallets > 1 ? 's' : ''})`,
    details: `Origin: ${site.street}, ${site.city} ${site.state} ${site.zip}`,
    carriers: freightRates.carriers,
    transit: freightRates.transit,
  };
}

// Carts can hold any number of pallets but rates exist for fixed brackets, so round up (3 -> 4, 5+ -> 24).
export function bracketForPalletCount(count) {
  const bracket = palletOptions.find((option) => count <= option.value);
  return (bracket ?? palletOptions.at(-1)).value;
}

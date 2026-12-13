import {matchPackageCount} from '../shared/label-evidence.mjs';
export {normalizePackagingDate as evidencedDate} from '../shared/label-date.mjs';
export {matchShelfLife as evidencedShelfLife} from '../shared/label-evidence.mjs';

// Text provenance stays verbatim while identifying missing evidence.
export const rawLabel = value => typeof value === 'string' ? value.slice(0, 1000) : '';
export function evidencedCount(quantity, unit, raw) {
  return matchPackageCount(quantity, unit, raw) ?? {quantity:1, unit:'份'};
}

import {MAX_QUANTITY,MAX_SHELF_LIFE,shelfLifeUnits,units} from './item-fields.mjs';

const hasRange = raw => /\d\s*[-+~～—–至到或/]\s*\d/.test(raw);
export function matchShelfLife(candidate, raw) {
  if (!candidate || !Number.isInteger(candidate.value) || candidate.value < 1 || candidate.value > MAX_SHELF_LIFE || !shelfLifeUnits.includes(candidate.unit) || typeof raw !== 'string' || hasRange(raw)) return null;
  if (/(?<!未)(?:开封|开启|启封|打开)/.test(raw)) return null;
  const pairs = [...raw.matchAll(/(?<![A-Za-z\d.+−-])(\d+)\s*(个月|天|日|月|年|days?|months?|years?)(?![A-Za-z])/gi)].map(m => {
    const unit = m[2].toLowerCase();
    return {value: Number(m[1]), unit: /^(天|日|days?)$/.test(unit) ? 'days' : /^(个月|月|months?)$/.test(unit) ? 'months' : 'years'};
  });
  const unique = new Set(pairs.map(p => `${p.value}:${p.unit}`));
  return unique.size === 1 && unique.has(`${candidate.value}:${candidate.unit}`) ? {value: candidate.value, unit: candidate.unit} : null;
}

export function matchPackageCount(quantity, unit, raw) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY || !units.includes(unit) || typeof raw !== 'string' || hasRange(raw)) return null;
  const pairs = [...raw.matchAll(/(?<![A-Za-z\d.+−-])(\d+)\s*(份|盒|瓶|袋|个(?!月)|包)/g)].map(m => `${Number(m[1])}:${m[2]}`);
  const unique = new Set(pairs);
  return unique.size === 1 && unique.has(`${quantity}:${unit}`) ? {quantity, unit} : null;
}

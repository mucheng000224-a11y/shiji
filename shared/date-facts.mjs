import {MAX_SHELF_LIFE,shelfLifeUnits} from './item-fields.mjs';

const DAY = 86400000;
export const MIN_DATE = '1900-01-01';
export const MAX_DATE = '2200-12-31';

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value && value >= MIN_DATE && value <= MAX_DATE;
}

export function shanghaiToday(now = new Date()) {
  return new Date(+new Date(now) + 8 * 3600000).toISOString().slice(0, 10);
}

export function shanghaiTime(now = new Date()) {
  return new Date(+new Date(now) + 8 * 3600000).toISOString().slice(11, 16);
}

export function addShelfLife(productionDate, shelfLife) {
  if (!validDate(productionDate) || !shelfLife || !Number.isInteger(shelfLife.value) || shelfLife.value < 1 || shelfLife.value > MAX_SHELF_LIFE || !shelfLifeUnits.includes(shelfLife.unit)) return null;
  const date = new Date(`${productionDate}T00:00:00Z`);
  if (shelfLife.unit === 'days') date.setUTCDate(date.getUTCDate() + shelfLife.value);
  else {
    const day = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + shelfLife.value * (shelfLife.unit === 'years' ? 12 : 1));
    const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    date.setUTCDate(Math.min(day, last));
  }
  const result = date.toISOString().slice(0, 10);
  return validDate(result) ? {date: result, provenance: 'computed'} : null;
}

// A computed date is a projection of its facts, never an independent label fact.
// Recompute it even when an editor passes the previously displayed date back.
export function resolveExpiryFacts({expiryDate, productionDate, shelfLife, expirySource, expiryPending} = {}) {
  if (expirySource !== 'computed' && validDate(expiryDate)) return {expiryDate, expirySource: expirySource === 'manual' ? 'manual' : 'label'};
  if (expiryPending === true) return {expiryDate:null, expirySource:null};
  const computed = addShelfLife(productionDate, shelfLife);
  return computed ? {expiryDate: computed.date, expirySource: 'computed'} : {expiryDate: null, expirySource: null};
}

export function dateConflict({productionDate,expiryDate,openedAt}) {
  if(validDate(productionDate)&&validDate(expiryDate)&&productionDate>expiryDate)
    return '到期日期早于生产日期，请对照包装修改或清空错误日期。';
  if(validDate(productionDate)&&validDate(openedAt)&&productionDate>openedAt)
    return '开封日期早于生产日期，请核对这两个日期。';
  return '';
}

// Keep the shelf visible every day but taper repeated email and Android notices.
// A snoozed record gets its first reminder on the chosen date if already due.
export function reminderDue(daysLeft,daysBefore,resuming=false) {
  return Number.isInteger(daysLeft) && daysLeft<=daysBefore &&
    (daysLeft>=-3 || daysLeft%7===0 || resuming);
}

export function stageFor(expiryDate, today = shanghaiToday(), daysBefore = 3) {
  if (!validDate(expiryDate)) return {status: 'unknown', daysLeft: null};
  const daysLeft = Math.round((Date.parse(expiryDate) - Date.parse(today)) / DAY);
  return {status: daysLeft < 0 ? 'expired' : daysLeft === 0 ? 'today' : daysLeft <= (Number.isInteger(daysBefore) && daysBefore >= 0 && daysBefore <= 30 ? daysBefore : 3) ? 'soon' : 'later', daysLeft};
}

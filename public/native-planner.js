import {validDate,dateConflict,reminderDue} from '../shared/date-facts.mjs';
import {isActiveItem} from '../shared/item-fields.mjs';

const DAY = 86400000;
const SHANGHAI_OFFSET = 8 * 3600000;

export function notificationId(accountId, date) {
  let hash = 2166136261;
  for (const char of `${accountId}:${date}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) % 2147483646 + 1;
}

// Date arithmetic uses complete label dates and fixed Asia/Shanghai calendar days.
// A rolling 30-day window keeps Android's pending alarm count bounded.
export function planNotifications({ items = [], accountId, settings = {}, now = new Date(), horizonDays = 30 } = {}) {
  if (!accountId || settings.enabled === false || !Array.isArray(items)) return [];
  const current = new Date(now).getTime();
  if (!Number.isFinite(current)) return [];
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(settings.time ?? '') ? settings.time : '09:00';
  const [hours, minutes] = time.split(':').map(Number);
  const daysBefore = Number.isInteger(settings.daysBefore) ? Math.max(0, Math.min(30, settings.daysBefore)) : 3;
  const horizon = Number.isInteger(horizonDays) ? Math.max(1, Math.min(30, horizonDays)) : 30;
  const start = Math.floor((current + SHANGHAI_OFFSET) / DAY) * DAY;
  const active = items.filter(item => isActiveItem(item) && item.expiryPending !== true && !dateConflict(item) && validDate(item.expiryDate))
    .map(item => ({expiry:Date.parse(item.expiryDate),resume:validDate(item.snoozeUntil)?Date.parse(item.snoozeUntil):-Infinity}));
  const ids = new Set();
  const notifications = [];
  for (let offset = 0; offset < horizon; offset++) {
    const day = start + offset * DAY;
    const at = day - SHANGHAI_OFFSET + hours * 3600000 + minutes * 60000;
    if (at <= current) continue;
    const count = active.filter(({expiry,resume}) => resume<=day && reminderDue((expiry-day)/DAY,daysBefore,resume===day)).length;
    if (!count) continue;
    const date = new Date(day).toISOString().slice(0, 10);
    let id = notificationId(accountId, date);
    while (ids.has(id)) id = id % 2147483646 + 1;
    ids.add(id);
    notifications.push({ id, isExactNotification: false, title: '食记 · 日期提醒', body: `有 ${count} 件食品的标注日期需要查看，请打开库存核对。`,
      channelId: 'inventory-dates', schedule: { at: new Date(at), repeats: false, allowWhileIdle: false },
      extra: { source: 'inventory-dates', date } });
  }
  return notifications;
}

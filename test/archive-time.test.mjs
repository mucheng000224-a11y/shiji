import test from 'node:test';
import assert from 'node:assert/strict';
import {formatArchiveTimestamp} from '../public/model.js';
test('archive timestamps display Beijing time while date-only values stay unchanged',()=>{
 assert.equal(formatArchiveTimestamp('2026-10-27T19:12:00.000Z'),'2026-10-28 03:12');
 assert.equal(formatArchiveTimestamp('2026-10-28T03:12:00+08:00'),'2026-10-28 03:12');
 assert.equal(formatArchiveTimestamp('2026-10-28'),'2026-10-28');
 assert.equal(formatArchiveTimestamp('not a date'),'时间待确认');
});

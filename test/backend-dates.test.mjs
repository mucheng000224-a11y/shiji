import test from 'node:test';
import assert from 'node:assert/strict';
import { validDate, addShelfLife, stageFor, shanghaiToday } from '../src/dates.mjs';
test('dates reject impossible and partial dates',()=>{
 assert.equal(validDate('2026-02-31'),false); assert.equal(validDate('2026-02'),false);
 assert.equal(validDate('2024-02-29'),true); assert.equal(validDate('2026-02-29'),false);
 assert.deepEqual(stageFor(null,'2026-10-24'),{status:'unknown',daysLeft:null});
});
test('calendar arithmetic clamps month ends and preserves provenance',()=>{
 assert.deepEqual(addShelfLife('2026-01-31',{value:1,unit:'months'}),{date:'2026-02-28',provenance:'computed'});
 assert.equal(addShelfLife('2026-01',{value:1,unit:'months'}),null);
 assert.equal(addShelfLife('2024-02-29',{value:1,unit:'years'}).date,'2025-02-28');
 assert.deepEqual(stageFor('2026-10-27','2026-10-24'),{status:'soon',daysLeft:3});
 assert.equal(stageFor('2026-10-23','2026-10-24').status,'expired');
 assert.equal(shanghaiToday(new Date('2026-10-24T16:00:00Z')),'2026-10-25');
});

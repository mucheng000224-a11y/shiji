import test from 'node:test';
import assert from 'node:assert/strict';
import {nextSevenDays} from '../public/expiry-calendar.js';
import {inventoryPresentation} from '../public/model.js';

test('seven days start at the server day and cross leap day and year end',()=>{
  assert.deepEqual(nextSevenDays('2028-02-28').slice(0,3),['2028-02-28','2028-02-29','2028-03-01']);
  assert.equal(nextSevenDays('2026-12-28').at(-1),'2027-01-03');
  assert.deepEqual(nextSevenDays('2026-02-29'),[]);
  assert.deepEqual(nextSevenDays('2200-12-31'),['2200-12-31']);
});

test('day counts include complete dates only in the private active search scope',()=>{
  const item={name:'牛奶',location:'fridge',status:'later',expiryDate:'2027-01-02'};
  const items=[{}, {status:'today',expiryDate:'2026-12-12'}, {status:'expired',expiryDate:'2026-12-11'},
    {expiryPending:true},{status:'unknown'},{expiryDate:'2027-01'},{isRemoved:true},{consumedAt:'yesterday'},
    {location:'pantry'},{name:'面包'}].map(fields=>({...item,...fields}));
  const view=inventoryPresentation(items,{query:'牛',location:'fridge',filter:'2027-01-02'});
  assert.deepEqual([...view.byDate],[['2027-01-02',1],['2026-12-12',1],['2026-12-11',1]]);
  assert.deepEqual(view.visible,[item]);
});

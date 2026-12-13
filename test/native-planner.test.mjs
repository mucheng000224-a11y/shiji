import test from 'node:test';
import assert from 'node:assert/strict';
import { planNotifications, notificationId } from '../public/native-planner.js';

const now = new Date('2026-10-24T00:00:00Z');
const item = (id, expiryDate, extra = {}) => ({ id, name: id, expiryDate, ...extra });
const plan = (items, extra = {}) => planNotifications({ items, accountId: 'private-a', now, horizonDays: 4, ...extra });

test('notification IDs are stable positive signed Android integers isolated by account/date', () => {
  assert.equal(notificationId('a', '2026-10-24'), notificationId('a', '2026-10-24'));
  assert.notEqual(notificationId('a', '2026-10-24'), notificationId('b', '2026-10-24'));
  assert.ok(notificationId('a', '2026-10-24') > 0 && notificationId('a', '2026-10-24') <= 2147483647);
});

test('one digest per due morning aggregates counts and omits private food names', () => {
  const notices = plan([item('milk', '2026-10-24'), item('bread', '2026-10-26'), item('old', '2026-10-23')]);
  assert.equal(notices.length, 4);
  assert.equal(notices[0].schedule.at.toISOString(), '2026-10-24T01:00:00.000Z');
  assert.match(notices[0].body, /3/);
  assert.doesNotMatch(notices[0].body, /milk|bread|old/);
  assert.equal(notices[0].extra.date, '2026-10-24');
});

test('consumed, deleted, unknown, partial and impossible dates never enter a digest', () => {
  assert.deepEqual(plan([item('a', null), item('b', '2026-10'), item('c', '2026-02-31'), item('d', '2026-10-24', { consumedAt: '2026-10-23' }), item('e', '2026-10-24', { deletedAt: '2026-10-23' })]), []);
});

test('disabled, empty and anonymous inventories cancel all planned notices', () => {
  assert.deepEqual(plan([]), []);
  assert.deepEqual(plan([item('a', '2026-10-24')], { settings: { enabled: false } }), []);
  assert.deepEqual(plan([item('a', '2026-10-24')], { accountId: null }), []);
});

test('time and daysBefore are honored and a passed morning starts tomorrow', () => {
  const notices = plan([item('later', '2026-10-27')], { settings: { enabled: true, time: '08:30', daysBefore: 1 }, now: new Date('2026-10-24T01:00:00Z') });
  assert.equal(notices[0].extra.date, '2026-10-26');
  assert.equal(notices[0].schedule.at.toISOString(), '2026-10-26T00:30:00.000Z');
});

test('Shanghai day boundary, month rollover and schedule limit are deterministic', () => {
  const notices = plan([item('a', '2026-10-31')], { now: new Date('2026-10-31T16:01:00Z'), horizonDays: 1000 });
  assert.equal(notices[0].extra.date, '2026-11-01');
  assert.deepEqual(notices.map(n=>n.extra.date),['2026-11-01','2026-11-02','2026-11-03','2026-11-07','2026-11-14','2026-11-21','2026-11-28']);
  const full=plan([item('future','2026-11-23')],{horizonDays:1000,settings:{daysBefore:30}});
  assert.equal(full.length,30,'even when every day qualifies, Android schedules only a month');
  assert.ok(notices.every(n => n.isExactNotification === false && n.schedule.allowWhileIdle === false && n.schedule.repeats === false));
});
import { Store } from '../src/store.mjs';

test('Android planner excludes real archived Store rows and accepts a restored active row',()=>{
  const store=new Store(':memory:',now);
  try{
    const user=store.createSession(now).user.id;
    const valid={name:'样本',expiryDate:'2026-10-24',createdAt:now.toISOString()};
    store.write(user,{...valid,id:'archived'});store.remove(user,'archived',now);
    store.write(user,{...valid,id:'consumed',consumedAt:now.toISOString()});
    const archives=[...store.archive(user,'removed','2026-10-24'),...store.archive(user,'consumed','2026-10-24')];
    assert.deepEqual(plan(archives),[]);
    assert.deepEqual(plan([{...valid,expiryPending:true},{...valid,expiryDate:'2201-01-01'}]),[]);
    store.restore(user,'archived');
    assert.equal(plan(store.items(user,'2026-10-24')).length,4);
  } finally{store.close();}
});

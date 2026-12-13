import test from 'node:test';
import assert from 'node:assert/strict';
import { createNativeBridge } from '../public/native.js';
import * as model from '../public/model.js';

function device(permission = 'granted') {
  const calls = [];
  let pending = [{ id: 77 }];
  const values = new Map();
  let resume;
  const notifications = {
    checkPermissions: async () => ({ display: permission }),
    requestPermissions: async () => { calls.push('request'); return { display: permission }; },
    createChannel: async () => calls.push('channel'),
    getPending: async () => ({ notifications: pending }),
    cancel: async ({ notifications }) => { calls.push(['cancel', notifications]); pending = pending.filter(item=>!notifications.some(notice=>notice.id===item.id)); },
    removeAllDeliveredNotifications: async () => calls.push('delivered-cleared'),
    schedule: async ({ notifications }) => { calls.push(['schedule', notifications]); pending = pending.filter(item=>!notifications.some(notice=>notice.id===item.id)).concat(notifications); }
  };
  const bridge = createNativeBridge({ platform: 'android', notifications,
    preferences: { get: async ({ key }) => ({ value: values.get(key) ?? null }), set: async ({ key, value }) => values.set(key, value) },
    app: { addListener: async (_, fn) => { resume = fn; return { remove() {} }; } } });
  return { bridge, calls, values, notifications, resume: () => resume({ isActive: true }) };
}
const inventory = { accountId: 'a', items: [{ id: 'a', expiryDate: '2026-10-24' }], settings: { enabled: true }, now: new Date('2026-10-24T00:00:00Z') };

test('browser reports unavailable without asking for permission or using fallback notifications', async () => {
  const bridge = createNativeBridge({ platform: 'web' });
  assert.equal((await bridge.initNative()).available, false);
  assert.equal((await bridge.requestNativeNotifications()).permission, 'unavailable');
  assert.equal((await bridge.testNativeNotification()).scheduled, 0);
});

test('initialization checks permission without prompting and foreground calls refresh callback', async () => {
  const { bridge, calls, resume } = device();
  let refreshed = 0;
  await bridge.initNative({ onResume: async () => refreshed++ });
  assert.equal(bridge.nativeStatus().permission, 'granted');
  assert.equal(calls.includes('request'), false);
  await resume();
  assert.equal(refreshed, 1);
});
test('Android hardware back delegates editor protection before history or app exit',async()=>{
 const events=new Map(),fallback=[];let consumed=true;
 const fake=device();
 const bridge=createNativeBridge({platform:'android',notifications:fake.notifications,preferences:{},history:{back:()=>fallback.push('history')},app:{addListener:async(name,fn)=>{events.set(name,fn);return {remove(){}};},exitApp:async()=>fallback.push('exit')}});
 await bridge.initNative({onBack:()=>consumed});await events.get('backButton')({canGoBack:true});assert.deepEqual(fallback,[]);
 consumed=false;await events.get('backButton')({canGoBack:true});await events.get('backButton')({canGoBack:false});assert.deepEqual(fallback,['history','exit']);
});

test('resync cancels stale notices before scheduling and empty/disabled cancels everything', async () => {
  const { bridge, calls } = device();
  await bridge.syncNativeNotifications(inventory);
  assert.equal(calls[0][0], 'cancel');
  assert.equal(bridge.nativeStatus().scheduled, 8);
  await bridge.syncNativeNotifications({ ...inventory, items: [] });
  assert.equal(bridge.nativeStatus().scheduled, 0);
  await bridge.syncNativeNotifications({ ...inventory, settings: { enabled: false } });
  assert.equal(bridge.nativeStatus().scheduled, 0);
});

test('denied permission cancels stale notices and never schedules or prompts', async () => {
  const { bridge, calls } = device('denied');
  const status = await bridge.syncNativeNotifications(inventory);
  assert.equal(status.permission, 'denied');
  assert.equal(calls.some(call => call[0] === 'schedule'), false);
  assert.equal(calls.includes('request'), false);
});

test('test notification checks already granted permission and uses a short inexact delay', async () => {
  const denied = device('prompt');
  assert.equal((await denied.bridge.testNativeNotification()).testScheduled, false);
  assert.equal(denied.calls.includes('request'), false);
  const { bridge, calls } = device();
  const start = Date.now();
  assert.equal((await bridge.testNativeNotification()).testScheduled, true);
  const notice = calls.find(call => call[0] === 'schedule')[1][0];
  assert.ok(notice.schedule.at.getTime() >= start + 10000);
  assert.equal(notice.schedule.allowWhileIdle, false);
  assert.equal(notice.isExactNotification, false);
});

test('config stores native token in Preferences, validates HTTPS and clears old account alarms', async () => {
  const { bridge, calls } = device();
  await bridge.setNativeConfig({ apiBase: 'https://inventory.example', token: 'private-token', notificationsEnabled: true });
  assert.equal((await bridge.getNativeConfig()).token, 'private-token');
  await assert.rejects(bridge.setNativeConfig({ apiBase: 'http://example.com' }), /HTTPS/);
  await bridge.setNativeConfig({ token: '' });
  assert.ok(calls.some(call => call[0] === 'cancel'));
});

test('failed replacement schedule remains visible through permission checks until successful resync',async()=>{
  const {bridge,notifications}=device();
  await bridge.syncNativeNotifications(inventory);
  const schedule=notifications.schedule;
  notifications.schedule=async()=>{throw new Error('plugin failed');};
  const failed=await bridge.syncNativeNotifications({...inventory,settings:{time:'10:00'}});
  assert.ok(failed.error,'native failure must be explicit despite granted permission');
  assert.equal(failed.permission,'granted');
  assert.equal(failed.scheduled,null,'count is unknown after failed synchronization');
  assert.match(model.nativeStatusDescription(failed,true),/未同步/);
  assert.doesNotMatch(model.nativeStatusDescription(failed,true),/已安排/);
  await bridge.requestNativeNotifications();
  assert.equal(bridge.nativeStatus().error,failed.error,'permission approval cannot erase synchronization failure');
  notifications.schedule=schedule;
  const recovered=await bridge.syncNativeNotifications(inventory);
  assert.equal(recovered.error,null);
  assert.equal(recovered.scheduled,8);
});

test('failed cancellation retains visible failure and prevents saving changed account settings',async()=>{
  const {bridge,notifications}=device();
  await bridge.syncNativeNotifications(inventory);
  const cancel=notifications.cancel;
  notifications.cancel=async()=>{throw new Error('cancel failed');};
  const failed=await bridge.clearNativeNotifications();
  assert.ok(failed.error);
  assert.equal(failed.scheduled,null);
  assert.doesNotMatch(model.nativeStatusDescription(failed,true),/已安排/);
  await bridge.testNativeNotification();
  assert.equal(bridge.nativeStatus().error,failed.error,'test scheduling does not repair failed inventory cancellation');
  await assert.rejects(bridge.setNativeConfig({token:'replacement'}),/旧提醒未清除/);
  assert.equal((await bridge.getNativeConfig()).token,'');
  notifications.cancel=cancel;
  assert.equal((await bridge.clearNativeNotifications()).error,null);
});

for(const operation of ['sync','clear'])test(`failed ${operation}, failed test, successful test preserves the inventory failure`,async()=>{
  const {bridge,notifications}=device();await bridge.syncNativeNotifications(inventory);
  const schedule=notifications.schedule,cancel=notifications.cancel;
  if(operation==='sync')notifications.schedule=async()=>{throw new Error('inventory schedule failed');};
  else notifications.cancel=async()=>{throw new Error('inventory cancel failed');};
  const failed=await(operation==='sync'?bridge.syncNativeNotifications({...inventory,settings:{time:'10:00'}}):bridge.clearNativeNotifications());
  assert.ok(failed.error);notifications.schedule=async()=>{throw new Error('test schedule failed');};
  const testFailed=await bridge.testNativeNotification();assert.equal(testFailed.testScheduled,false);
  assert.match(model.nativeStatusDescription(testFailed,true),/测试通知未安排/);
  notifications.schedule=schedule;
  const testSucceeded=await bridge.testNativeNotification();assert.equal(testSucceeded.testScheduled,true);
  assert.equal(testSucceeded.error,failed.error,'successful test cannot repair failed inventory synchronization');
  assert.equal(testSucceeded.testError,null);
  assert.ok(testFailed.testError,'test failure must also remain visible');
  assert.equal(testSucceeded.errorOperation,operation);assert.equal(testSucceeded.scheduled,null);
  assert.doesNotMatch(model.nativeStatusDescription(testSucceeded,true),/已安排/);assert.match(model.nativeStatusDescription(testSucceeded,true),/未同步/);
  notifications.cancel=cancel;
  assert.equal((await bridge.syncNativeNotifications(inventory)).error,null);
});

test('unchanged plans retain pending alarms and changes cancel and replace only stale entries',async()=>{
  const {bridge,calls,notifications}=device();
  const first={...inventory,horizonDays:3};
  await bridge.syncNativeNotifications(first);
  const old=(await notifications.getPending()).notifications;
  calls.length=0;
  await bridge.syncNativeNotifications(first);
  assert.deepEqual(calls,[]);
  await bridge.syncNativeNotifications({...first,horizonDays:2});
  assert.deepEqual(calls,[['cancel',[{id:old.at(-1).id}]]]);
  assert.equal(bridge.nativeStatus().scheduled,2);
});

test('only inventory notifications route to the attention filter, once per tap',async()=>{
  const {bridge,notifications}=device();
  let onTap,subscriptions=0,visits=0;
  notifications.addListener=async(name,fn)=>{
    assert.equal(name,'localNotificationActionPerformed');
    subscriptions++;onTap=fn;return {remove(){}};
  };
  const options={onInventoryNotice:()=>visits++};
  await bridge.initNative(options);
  await bridge.initNative(options);
  onTap({notification:{extra:{source:'test'}}});
  assert.equal(visits,0);
  onTap({notification:{extra:{source:'inventory-dates'}}});
  assert.equal(visits,1);assert.equal(subscriptions,1);
});

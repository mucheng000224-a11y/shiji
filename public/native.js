import { Capacitor, registerPlugin } from '@capacitor/core';
import { createNativeRecognition } from './native-speech.js';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import { planNotifications } from './native-planner.js';

const CONFIG_KEY = 'food-assistant.device-config.v1';
const TEST_ID = 2147483647;
const Speech = registerPlugin('ShijiSpeech');
const NativeRecognition = createNativeRecognition(Speech);
export const getNativeSpeechRecognition = () => Capacitor.getPlatform()==='android' && Capacitor.isPluginAvailable('ShijiSpeech') ? NativeRecognition : null;

// Injectable native boundaries let tests exercise ordering; OS delivery still needs a phone.
export function createNativeBridge({ platform = 'web', notifications, preferences, app, history = globalThis.window?.history } = {}) {
  const available = platform === 'android' && Boolean(notifications && preferences && app);
  let state = { available, isNative: available, platform, permission: available ? 'prompt' : 'unavailable', scheduled: 0,
    testScheduled: false, error: null, errorOperation: null, testError: null, reason: available ? '尚未检查通知权限' : 'Android 通知仅在安装后的安卓应用中可用' };
  let onResume;
  let listener;
  let backListener,onBack,notificationListener;
  let queue = Promise.resolve();
  let inventoryFailure = null;
  const applied = new Map();
  const nativeStatus = () => ({ ...state });
  const serial = (name,operation) => {
    const next = queue.then(operation).catch(() => {
      const failure={errorOperation:name,error:name==='test'?'本机测试通知未安排，请检查系统设置后重试':'设备通知未同步，操作未完成，请检查系统设置后重试'};
      if(name==='sync'||name==='clear')inventoryFailure=failure;
      if(name==='test')state.testError=failure.error;
      state = { ...state, scheduled: null, testScheduled: false, ...(inventoryFailure||failure), reason: '设备通知操作未完成，请检查系统设置后重试' };
      return nativeStatus();
    });
    queue = next;
    return next;
  };
  const check = async () => {
    const { display } = await notifications.checkPermissions();
    state.permission = display;
    state.reason = display === 'granted' ? '已获系统通知权限；实际送达仍需在手机上验证' : '请允许系统通知后再启用或测试提醒';
  };
  const cancel = async () => {
    const pending = await notifications.getPending();
    if (pending.notifications.length) await notifications.cancel({ notifications: pending.notifications.map(({ id }) => ({ id })) });
    await notifications.removeAllDeliveredNotifications();
    applied.clear();
    state.scheduled = 0;
    state.testScheduled = false;
  };
  const channel = () => notifications.createChannel({ id: 'inventory-dates', name: '食品日期提醒',
    description: '按包装标注日期汇总的库存提醒', importance: 3, visibility: 0 });

  async function initNative(options = {}) {
    onResume = options.onResume;
    onBack = options.onBack;
    if (!available) return nativeStatus();
    return serial('init',async () => {
      await check();
      if(!notificationListener&&options.onInventoryNotice&&notifications.addListener){
        notificationListener=await notifications.addListener('localNotificationActionPerformed',event=>{
          if(event.notification?.extra?.source==='inventory-dates')options.onInventoryNotice();
        });
      }
      if (!listener) listener = await app.addListener('appStateChange', async ({ isActive }) => {
        if (!isActive) return;
        try {
          await serial('sync', async () => {
            await check();
            if (state.permission !== 'granted') await cancel();
            return nativeStatus();
          });
          // The client refreshes authenticated server facts before rescheduling.
          if (onResume) await onResume();
        } catch { inventoryFailure={error:'返回应用后刷新提醒失败，请联网后重试',errorOperation:'sync'};Object.assign(state,inventoryFailure,{scheduled:null}); }
      });
      if(onBack&&!backListener)backListener=await app.addListener('backButton',async({canGoBack})=>{
        if(onBack?.())return;
        if(canGoBack)history?.back();else await app.exitApp();
      });
      if (state.permission !== 'granted') await cancel();
      const pending = await notifications.getPending();
      state.scheduled = pending.notifications.filter(({ id }) => id !== TEST_ID).length;
      return nativeStatus();
    });
  }

  async function syncNativeNotifications(input = {}) {
    if (!available) return nativeStatus();
    return serial('sync',async () => {
      await check();
      const notices = planNotifications(input);
      if (state.permission !== 'granted' || input.settings?.enabled === false || !input.accountId) {
        await cancel();
      } else {
        const fingerprint = notice => JSON.stringify([input.accountId, notice.extra.date, +notice.schedule.at, notice.body]);
        const desired = new Map(notices.map(notice => [notice.id, fingerprint(notice)]));
        const pending = (await notifications.getPending()).notifications;
        const retained = new Set();
        const stale = [];
        for (const {id} of pending) {
          if (id === TEST_ID) continue;
          if (desired.has(id) && desired.get(id) === applied.get(id)) retained.add(id);
          else stale.push({id});
        }
        if (stale.length) await notifications.cancel({notifications:stale});
        for (const id of applied.keys()) if (!retained.has(id)) applied.delete(id);
        const missing = notices.filter(notice => !retained.has(notice.id));
        if (missing.length) {
          await channel();
          await notifications.schedule({notifications:missing});
          for (const notice of missing) applied.set(notice.id, desired.get(notice.id));
        }
        state.testScheduled = pending.some(({id}) => id === TEST_ID);
      }
      inventoryFailure=null;state.error=state.testError;state.errorOperation=state.testError?'test':null;
      if (state.permission !== 'granted') return nativeStatus();
      state.scheduled = notices.length;
      state.reason = notices.length ? `已向系统安排 ${notices.length} 天的提醒；省电设置可能延迟送达，需真机验证` : '没有待安排的提醒';
      return nativeStatus();
    });
  }

  async function requestNativeNotifications() {
    if (!available) return nativeStatus();
    return serial('permission',async () => {
      const { display } = await notifications.requestPermissions();
      state.permission = display;
      await check();
      if (state.permission !== 'granted') await cancel();
      return nativeStatus();
    });
  }

  async function testNativeNotification() {
    if (!available) return nativeStatus();
    return serial('test',async () => {
      await check();
      state.testScheduled = false;
      if (state.permission !== 'granted') return nativeStatus();
      await channel();
      await notifications.schedule({ notifications: [{ id: TEST_ID, isExactNotification: false, title: '食记 · 通知测试',
        body: '如果您看到了这条系统通知，请在应用中记录测试结果。', channelId: 'inventory-dates',
        schedule: { at: new Date(Date.now() + 10000), repeats: false, allowWhileIdle: false } }] });
      state.testScheduled = true;
      state.testError=null;
      if(state.errorOperation==='test'){state.error=null;state.errorOperation=null;}
      state.reason = '已安排约 10 秒后的测试，请关闭界面并检查手机通知；系统可能延迟';
      return nativeStatus();
    });
  }

  async function clearNativeNotifications() {
    if (!available) return nativeStatus();
    return serial('clear',async () => { await cancel();inventoryFailure=null;state.testError=null;state.error=null;state.errorOperation=null;state.reason = '已清除设备上的日期提醒'; return nativeStatus(); });
  }

  async function getNativeConfig() {
    if (!available) return null;
    const { value } = await preferences.get({ key: CONFIG_KEY });
    if (!value) return { apiBase: '', token: '', notificationsEnabled: false };
    try { return { apiBase: '', token: '', notificationsEnabled: false, ...JSON.parse(value) }; }
    catch { return { apiBase: '', token: '', notificationsEnabled: false }; }
  }

  async function setNativeConfig(patch = {}) {
    if (!available) return null;
    const current = await getNativeConfig();
    const next = { ...current };
    if ('apiBase' in patch) {
      if (patch.apiBase) {
        let url;
        try { url = new URL(patch.apiBase); } catch { throw new Error('服务器必须使用有效的 HTTPS 地址'); }
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('服务器必须使用有效的 HTTPS 地址');
        next.apiBase = url.href.replace(/\/$/, '');
      } else next.apiBase = '';
    }
    if ('token' in patch) next.token = typeof patch.token === 'string' ? patch.token : '';
    if ('notificationsEnabled' in patch) next.notificationsEnabled = patch.notificationsEnabled === true;
    if (current.apiBase !== next.apiBase || current.token !== next.token || !next.notificationsEnabled) {
      const result = await clearNativeNotifications();
      if (result.error) throw new Error('旧提醒未清除，设备设置尚未更改，请重试');
    }
    await preferences.set({ key: CONFIG_KEY, value: JSON.stringify(next) });
    return next;
  }

  return { initNative, syncNativeNotifications, requestNativeNotifications, testNativeNotification, clearNativeNotifications,
    nativeStatus, getNativeConfig, setNativeConfig };
}

const bridge = createNativeBridge({ platform: Capacitor.getPlatform(), notifications: LocalNotifications, preferences: Preferences, app: App });
export const { initNative, syncNativeNotifications, requestNativeNotifications, testNativeNotification, clearNativeNotifications,
  nativeStatus, getNativeConfig, setNativeConfig } = bridge;

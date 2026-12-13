import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {createApp} from '../src/server.mjs';

const dist=fileURLToPath(new URL('../dist',import.meta.url));
const off={configured:false};

export async function startLocalApp(overrides={}) {
  const app=createApp({dbPath:':memory:',staticDir:dist,trustedProxyIPs:'',ai:off,speech:off,mailer:off,...overrides});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  const origin='http://127.0.0.1:'+app.address().port;
  return {origin,close:()=>new Promise(resolve=>{app.close(resolve);app.closeAllConnections();})};
}

export async function restrictToLocal(page,origin) {
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
}

export async function openDiscovery(browser) {
  const local=await startLocalApp();
  try {
    const context=await browser.newContext({timezoneId:'Asia/Shanghai',locale:'zh-CN',
      viewport:{width:390,height:844},serviceWorkers:'block'});
    const page=await context.newPage();
    await restrictToLocal(page,local.origin);
    await page.goto(local.origin);
    await page.locator('#welcome-guest').click();
    await page.locator('#inventory-view').waitFor({state:'visible'});
    return {page,close:local.close};
  } catch (error) {
    await local.close();
    throw error;
  }
}

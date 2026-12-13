import {test,expect} from '@playwright/test';
import {startLocalApp,restrictToLocal} from '../local-app.mjs';

let local;
test.beforeEach(async({page})=>{
  local=await startLocalApp({now:()=>new Date('2026-12-30T05:00:00Z')});
  await restrictToLocal(page,local.origin);
  const {token}=await (await fetch(local.origin+'/api/session',{method:'POST'})).json();
  const headers={authorization:'Bearer '+token,'content-type':'application/json'};
  for (const [name,expiryDate,quantity,location] of [
    ['鲜牛奶','2026-12-30',0.75,'fridge'],['牛奶','2027-01-01',1,'fridge'],
    ['面包','2027-01-01',1,'pantry'],['酸奶',null,1,'fridge']
  ]) {
    const response=await fetch(local.origin+'/api/items',{method:'POST',headers,body:JSON.stringify({
      name,brand:'自测',expiryDate,quantity,location,unit:'瓶',category:'dairy',openedAt:'2026-12-29',expiryRaw:expiryDate||'2027.01',barcode:'01234567'
    })});
    expect(response.status).toBe(201);
  }
  await page.addInitScript(t=>localStorage.setItem('shiji.session',t),token);
  await page.goto(local.origin);
  await expect(page.locator('#inventory article')).toHaveCount(4);
});

test.afterEach(async()=>{await local?.close();});

test('fractional remainder and a single bottle both support partial use without archive',async({page})=>{
  const row=page.locator('#inventory article').first();
  await expect(row.getByText('记用量')).toBeVisible({timeout:1500});
  await row.getByText('记用量').click();
  await page.locator('.portion-controls input').fill('0.25');
  await page.locator('.portion-controls button').click();
  await expect(row).toContainText('0.5 瓶');
  await page.locator('#toast-action').click();
  await expect(row).toContainText('0.75 瓶');
  await page.locator('#inventory article').filter({hasText:'面包'}).locator('.food-name').click();
  await page.locator('#detail-body').getByText('记用量',{exact:true}).click();
  await page.locator('.portion-controls input').fill('0.2');
  await page.locator('.portion-controls button').click();
  await expect(page.locator('#inventory')).toContainText('0.8 瓶');
});

test('day selection follows search and location across a year boundary and clears cleanly',async({page})=>{
  const jan=page.locator('#expiry-week [data-day="2027-01-01"]');
  await expect(jan).toHaveAttribute('aria-label',/2 条/, {timeout:1500});
  await jan.click();
  await expect(page.locator('#inventory article')).toHaveCount(2);
  await page.locator('#open-filters').click();
  await page.locator('#location').selectOption('fridge');
  await page.locator('#apply-filters').click();
  await expect(page.locator('#inventory .food-name')).toHaveText('牛奶');
  await expect(jan).toHaveAttribute('aria-label',/1 条/);
  await page.locator('#open-calendar').click();
  await expect(page.locator('#expiry-month')).toContainText('2027 年 1 月');
  await page.locator('#expiry-prev').click();
  await page.locator('#expiry-grid [data-day="2026-12-30"]').click();
  await expect(page.locator('#inventory .food-name')).toHaveText('鲜牛奶');
  await page.locator('#search').fill('酸奶');
  await expect(page.locator('#inventory article')).toHaveCount(0);
  await page.locator('[data-filter="unknown"]').click();
  await expect(page.locator('#inventory .food-name')).toHaveText('酸奶');
  await page.locator('#open-calendar').click();
  await expect(page.locator('#expiry-grid button:enabled')).toHaveCount(0);
  await page.locator('#expiry-pending').click();
  await expect(page.locator('[data-filter="unknown"]')).toHaveAttribute('aria-pressed','true');
  await page.locator('#clear-filters').click();
  await expect(page.locator('#inventory article')).toHaveCount(4);
});

test('repeat purchase starts a separate draft without stale packaging data or duplicate saves',async({page})=>{
  await page.locator('#inventory .food-name').first().click();
  await page.getByText('再记同款',{exact:true}).click();
  await expect(page.locator('#editor-title')).toHaveText('再记同款');
  for(const [name,value] of Object.entries({name:'鲜牛奶',brand:'自测',unit:'瓶',category:'dairy',quantity:'1',
    location:'pantry',openedAt:'',expiryDate:'',expiryRaw:'',barcode:''})){
    await expect(page.locator('#food-form [name='+name+']')).toHaveValue(value);
  }
  await expect(page.locator('#save-food')).toBeDisabled();
  await page.locator('#confirm-draft').check();
  let saves=0;
  page.on('request',req=>{if(req.method()==='POST'&&req.url().endsWith('/api/items'))saves++;});
  await page.locator('#save-food').evaluate(el=>{el.click();el.click();});
  await expect(page.locator('#inventory article')).toHaveCount(5);
  expect(saves).toBe(1);
  await expect(page.locator('#count-unknown')).toHaveText('2');
  await expect(page.locator('#expiry-week [data-day="2026-12-30"]')).toHaveAttribute('aria-label',/1 条/);
});

test('failed request retains stock and a retried double click sends a single change',async({page})=>{
  let requests=0;
  await page.route('**/portion',async route=>{
    if(++requests===1)return route.abort('failed');
    return route.continue();
  });
  for(const left of ['0.75','0.5']){
    const row=page.locator('#inventory article').first();
    await row.getByText('记用量').evaluate(b=>{b.click();b.click();});
    await expect(page.locator('.portion-controls')).toHaveCount(1);
    await page.locator('.portion-controls input').fill('0.25');
    await page.locator('.portion-controls button').evaluate(b=>{b.click();b.click();});
    if(left==='0.75')await expect(page.locator('#toast-text')).toContainText('网络连接失败');
    await expect(row).toContainText(left+' 瓶');
  }
  expect(requests).toBe(2);
});

for(const width of [320,360,390,768,1280]){
  test('calendar, details and editor stay within '+width+'px in both text modes',async({page})=>{
    await page.setViewportSize({width,height:800});
    const check=async selector=>{
      expect(await page.locator(selector).evaluate(el=>el.scrollWidth<=el.clientWidth+1),selector).toBe(true);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    };
    for(const large of [false,true]){
      if(large)await page.locator('#large-text').click();
      await check('#expiry-week');
      await expect(page.locator('#expiry-week button')).toHaveCount(7);
      await page.locator('#open-calendar').click();
      await check('#expiry-calendar');
      await check('#expiry-grid');
      await page.locator('#expiry-jump').selectOption('2027-01');
      await page.locator('#expiry-grid [data-day="2027-01-01"]').click();
      await expect(page.locator('#inventory article')).toHaveCount(2);
      await page.locator('#inventory .food-name').first().click();
      await check('#detail-dialog');
      await page.locator('#detail-actions').getByText('编辑',{exact:true}).click();
      await check('#editor-dialog');
      await page.keyboard.press('Escape');
      await expect(page.locator('#editor-dialog')).toBeHidden();
      await page.locator('[data-filter=all]').click();
    }
  });
}


test('an empty guest shelf does not display the prior calendar or counted records',async({page})=>{
  await page.locator('#open-calendar').click();
  await expect(page.locator('#expiry-grid button:enabled')).toHaveCount(1);
  await page.keyboard.press('Escape');
  const {token}=await (await fetch(local.origin+'/api/session',{method:'POST'})).json();
  await page.addInitScript(t=>localStorage.setItem('shiji.session',t),token);
  await page.reload();
  await expect(page.locator('#inventory')).toContainText('食品架暂时是空的');
  await expect(page.locator('#expiry-strip')).toBeHidden();
  await expect(page.locator('#expiry-grid button')).toHaveCount(0);
});

test('lost response on portion writes cannot deduct the amount twice',async({page})=>{
  let requests=0;
  await page.route('**/portion',async route=>{
    if(++requests===1){
      const saved=await route.fetch();
      expect(saved.status()).toBe(200);
      return route.abort('failed');
    }
    return route.continue();
  });
  const row=page.locator('#inventory article').first();
  for(let i=0;i<2;i++){
    await row.getByText('记用量').click();
    await page.locator('.portion-controls input').fill('0.25');
    await page.locator('.portion-controls button').click();
    if(!i)await expect(page.locator('#toast-text')).toContainText('网络连接失败');
  }
  await expect(row).toContainText('0.5 瓶');
  await page.reload();
  await expect(row).toContainText('0.5 瓶');
  expect(requests).toBe(2);
});

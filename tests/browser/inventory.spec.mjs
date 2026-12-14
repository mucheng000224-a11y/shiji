import {test,expect} from '@playwright/test';
import {restrictToLocal,startLocalApp} from '../local-app.mjs';

const imageDataUrl='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
let local;
test.beforeEach(async({page})=>{
  local=await startLocalApp({now:()=>new Date('2026-12-12T03:00:00Z')});
  await restrictToLocal(page,local.origin);
});
test.afterEach(async()=>{await local?.close();});

async function guest(page) {
  await page.goto(local.origin);
  await page.locator('#welcome-guest').click();
  await expect(page.locator('#inventory-view')).toBeVisible();
}

async function addExample(count=1,{pending=false}={}) {
  const {token}=await (await fetch(local.origin+'/api/session',{method:'POST'})).json();
  const headers={'Content-Type':'application/json',Authorization:'Bearer '+token};
  const items=[];
  for(let i=0;i<count;i++){
    const result=await fetch(local.origin+'/api/items',{method:'POST',headers,body:JSON.stringify({
      name:'样本 '+(i+1),expiryDate:pending?null:'2026-12-17',photos:[{imageDataUrl}]
    })});
    expect(result.status).toBe(201);
    items.push((await result.json()).item);
  }
  return {token,items};
}

test('manual entry saves directly, then consumption and undo work in Chromium',async({page})=>{
  await guest(page);
  await page.locator('#mobile-manual').click();
  await page.locator('[name=name]').fill('手工测试面包');
  await expect(page.locator('#save-food')).toBeEnabled();
  await expect(page.locator('#confirm-draft')).toBeHidden();
  await page.locator('#save-food').evaluate(button=>{button.click();button.click()});
  const row=page.locator('#inventory article').filter({hasText:'手工测试面包'});
  await expect(row.getByText('日期待确认')).toBeVisible();
  await row.getByRole('button',{name:'吃完了',exact:true}).click();
  await expect(row).toHaveCount(0);
  await page.locator('#toast-action').click();
  await expect(row).toBeVisible();
});

test('long names keep the save action readable without changing the record',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  await guest(page);
  const name='麦'.repeat(98);
  await page.locator('#mobile-manual').click();
  await page.locator('[name=name]').fill(name);
  await expect(page.locator('#confirm-draft')).toBeHidden();
  await page.locator('#save-food').click();
  await expect(page.locator('#toast-action')).toBeVisible();
  expect((await page.locator('#toast').boundingBox()).height).toBeLessThan(148);
  expect((await page.locator('#toast-action').boundingBox()).width).toBeGreaterThanOrEqual(64);
  await expect(page.locator('#inventory .food-name')).toHaveText(name);
  await page.locator('#toast-action').click();
  await expect(page.locator('#detail-dialog')).toBeVisible();
});

test('photo requests stay near the viewport and a warm redraw reuses private photos',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  const {token,items}=await addExample(50);
  await page.addInitScript(value=>localStorage.setItem('shiji.session',value),token);
  const requests=[];
  page.on('request',request=>{if(/\/api\/items\/[^/]+\/photos?/.test(request.url())) requests.push(request.url());});
  await page.goto(local.origin,{waitUntil:'networkidle'});
  await expect(page.locator('#inventory article')).toHaveCount(50);
  await expect(page.locator('#inventory img.food-thumb').first()).toBeVisible();
  expect(requests.length).toBeLessThanOrEqual(8);
  requests.length=0;
  await page.locator('#search').fill('样本');
  await expect(page.locator('#inventory-title-label')).toHaveText('筛选结果');
  await page.waitForLoadState('networkidle');
  expect(requests).toHaveLength(0);
  const lone=(await addExample()).token;
  const other=await page.request.get(local.origin+'/api/items/'+items[0].id+'/photos/'+items[0].photos[0].id,{headers:{Authorization:'Bearer '+lone}});
  expect(other.status()).toBe(404);
});

for(const width of [360,390,768,1280]){
  test(`large text keeps all primary controls reachable at ${width}px`,async({page})=>{
    await page.setViewportSize({width,height:800});
    const {token}=await addExample(1,{pending:width===360});
    await page.addInitScript(value=>{localStorage.setItem('shiji.session',value);localStorage.setItem('shiji.largeText','true');},token);
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto(local.origin);
    const row=page.locator('#inventory article').first();
    await expect(row.getByRole('button',{name:/样本/})).toBeVisible();
    await expect(row.locator('.date-status')).toBeVisible();
    const button=row.getByRole('button',{name:'吃完了'});
    await expect(button).toBeVisible();
    const sizes=await button.evaluate(element=>({
      action:element.getBoundingClientRect().bottom,
      floor:document.querySelector('.mobile-nav').getBoundingClientRect().height?
        document.querySelector('.mobile-nav').getBoundingClientRect().top:innerHeight,
      overflow:document.documentElement.scrollWidth>innerWidth
    }));
    expect(sizes.overflow).toBe(false);
    if(width<=390)expect(sizes.action).toBeLessThanOrEqual(sizes.floor);
    const camera=width<=900?page.locator('#mobile-add'):page.locator('#add-photo');
    await expect(camera).toBeVisible();
    await expect(page.locator('#toggle-home-voice')).toBeVisible();
  });
}
test('touch keyboard geometry, the date dialog and 2x visual viewport remain usable',async({browser})=>{
  const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  try{
    const page=await context.newPage();
    await restrictToLocal(page,local.origin);
    await guest(page);
    await expect(page.locator('#search')).toBeHidden();
    const {token}=await addExample();
    await page.evaluate(t=>localStorage.setItem('shiji.session',t),token);
    await page.reload();
    await page.locator('#inventory article').first().waitFor();
    await page.locator('#search').focus();
    await expect(page.locator('html')).toHaveAttribute('data-keyboard','open');
    await expect(page.locator('.mobile-nav')).toBeHidden();
    await page.locator('#search').blur();
    await expect(page.locator('html')).toHaveAttribute('data-keyboard','closed');
    await page.locator('#mobile-manual').click();
    const cdp=await context.newCDPSession(page);
    await cdp.send('Emulation.setPageScaleFactor',{pageScaleFactor:2});
    await expect.poll(()=>page.evaluate(()=>window.visualViewport.scale)).toBe(2);
    await page.locator('#date-expiryDate').press('Enter');
    await expect(page.locator('#date-dialog')).toBeVisible();
    await page.locator('#calendar-cancel').press('Enter');
    await expect(page.locator('#date-dialog')).toBeHidden();
    await expect(page.locator('#editor-dialog')).toBeVisible();
  }finally{await context.close();}
});
test('two real fixture images can be attached, reopened privately and reduced to one',async({page})=>{
  await guest(page);
  await page.locator('#mobile-manual').click();
  await page.locator('[name=name]').fill('两张包装图');
  await page.locator('#editor-photos > summary').click();
  const {fileURLToPath}=await import('node:url');
  const fixtures=['stat-calendar.png','stat-storage.png'].map(name=>fileURLToPath(new URL('../../test/fixtures/'+name,import.meta.url)));
  await page.locator('#photo-input').setInputFiles(fixtures);
  await expect(page.locator('#photo-count')).toHaveText('2 / 5 张照片');
  await expect(page.locator('#confirm-draft')).toBeHidden();
  await page.locator('#save-food').click();
  await page.getByRole('button',{name:'查看两张包装图的食品记录'}).click();
  await expect(page.locator('#detail-body .detail-photo')).toHaveCount(2);
  await page.locator('#detail-actions').getByRole('button',{name:'编辑',exact:true}).click();
  await page.locator('#editor-photos > summary').click();
  await page.getByRole('button',{name:'删除照片 2',exact:true}).click();
  await expect(page.locator('#photo-count')).toHaveText('1 / 5 张照片');
  await expect(page.locator('#confirm-draft')).not.toBeChecked();
  await page.locator('#confirm-draft').check();
  await page.locator('#save-food').click();
  await page.getByRole('button',{name:'查看两张包装图的食品记录'}).click();
  await expect(page.locator('#detail-body .detail-photo')).toHaveCount(1);
});

test('shelf results stay visible after applying, clearing and cancelling filters',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  const {token}=await addExample(6);
  await page.addInitScript(t=>localStorage.setItem('shiji.session',t),token);
  await page.goto(local.origin);
  const rows=page.locator('#inventory article');
  await expect(rows).toHaveCount(6);
  const visible=await rows.evaluateAll(nodes=>nodes.filter(n=>n.getBoundingClientRect().bottom<=document.querySelector('.mobile-nav').getBoundingClientRect().top).length);
  expect(visible).toBeGreaterThanOrEqual(3);
  await page.locator('#open-filters').click();
  await page.locator('#location').selectOption('fridge');
  await expect(page.locator('#apply-filters')).toHaveText('查看 0 条');
  await page.keyboard.press('Escape');
  await expect(rows).toHaveCount(6);
  await page.locator('#open-filters').click();
  await expect(page.locator('#location')).toHaveValue('all');
  await page.locator('#location').selectOption('pantry');
  await page.locator('#apply-filters').click();
  await page.locator('#search').fill('样本 2');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('#date-filters')).not.toBeVisible();
  await page.locator('#clear-scope').click();
  await expect(page.locator('#search')).toHaveValue('样本 2');
  await expect(rows).toHaveCount(1);
});

test('pending dates open the original editor and require a new confirmation',async({page})=>{
  const {token}=await addExample(1,{pending:true});
  await page.addInitScript(t=>localStorage.setItem('shiji.session',t),token);
  await page.goto(local.origin);
  await page.locator('[data-filter="unknown"]').click();
  await expect(page.locator('.pending-heading')).toHaveCount(0);
  await page.getByRole('button',{name:'补日期',exact:true}).click();
  await expect(page.locator('#date-dialog')).toBeVisible();
  await page.locator('#calendar-manual').fill('2026-12-22');
  await page.locator('#calendar-apply').click();
  await expect(page.locator('#save-food')).toBeDisabled();
  await page.locator('#confirm-draft').check();
  await page.locator('[name=quantity]').fill('2');
  await expect(page.locator('#confirm-draft')).not.toBeChecked();
  await page.locator('#confirm-draft').check();
  await page.locator('#save-food').click();
  await expect(page.locator('#toast-text')).toContainText('已不符合当前筛选');
  await page.locator('[data-filter="all"]').click();
  const row=page.locator('#inventory article').first();
  await expect(row.locator('time')).toHaveAttribute('datetime','2026-12-22');
  await row.getByText('记用量').click();
  await expect(page.locator('#confirm-message')).toContainText('2 份');
  await page.locator('#confirm-no').click();
  await expect(row).toBeVisible();
  await row.getByText('记用量').click();
  await page.locator('#confirm-yes').click();
    await expect(page.locator('#confirm-title')).toHaveText('全部吃完了？');
    await page.locator('#confirm-yes').click();
  await expect(row).toHaveCount(0);
  await page.locator('#toast-action').click();
  await expect(row).toBeVisible();
});

test('compact editor and disabled reminder channels stay explicit',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  await guest(page);
  await page.locator('#mobile-manual').click();
  await page.locator('[name=name]').fill('简易早餐');
  await expect(page.locator('#save-food')).toBeInViewport({ratio:1,timeout:1200});
  await expect(page.locator('#barcode-details > summary')).toBeVisible();
  await expect(page.locator('#confirm-draft')).toBeHidden();
  await page.locator('#save-food').click();
  await expect(page.locator('#inventory article')).toHaveCount(1);
  await page.locator('#mobile-settings').click();
  await expect(page.locator('#delivery-summary')).toContainText('暂不会收到提醒');
  await page.locator('#reminder-days').selectOption('7');
  await page.locator('#save-reminders').click();
  await expect(page.locator('#reminder-feedback')).toContainText('暂不会收到提醒');
  await page.locator('#mobile-account').click();
  await expect(page.locator('#account-availability')).toContainText('邮件服务不可用');
  await expect(page.locator('#email-input')).toBeHidden();
});

for (const touch of [false,true]) {
  test('shelf detail hit area stays stable on '+(touch?'touch':'mouse')+' press',async({browser})=>{
    const {token}=await addExample();
    const ctx=await browser.newContext({
      viewport:touch?{width:360,height:800}:{width:1280,height:900},
      hasTouch:touch,isMobile:touch,serviceWorkers:'block'
    });
    try {
      const page=await ctx.newPage();
      await restrictToLocal(page,local.origin);
      await page.addInitScript(t=>localStorage.setItem('shiji.session',t),token);
      await page.goto(local.origin);
      const row=page.locator('#inventory article').first();
      await expect(row.locator('img.food-thumb')).toBeVisible();
      // Click the visible coordinates, including the parts outside the name button.
      for(const selector of ['.food-drawing','.date-status','.food-meta','.food-name']){
        const box=await row.locator(selector).boundingBox();
        const x=box.x+box.width/2,y=box.y+box.height/2;
        if(touch)await page.touchscreen.tap(x,y);
        else await page.mouse.click(x,y,{delay:140});
        await expect(page.locator('#detail-dialog')).toBeVisible({timeout:1500});
        await expect(page.locator('#detail-title')).toHaveText('样本 1');
        await page.locator('#detail-dialog [data-close]').first().click();
        await expect(page.locator('#detail-dialog')).toBeHidden();
      }
      await row.getByRole('button',{name:'记开封',exact:true}).click();
      await expect(row.getByRole('button',{name:'撤销开封',exact:true})).toBeVisible();
      await expect(page.locator('#detail-dialog')).toBeHidden();
    } finally {await ctx.close();}
  });
}


test('stock shortcuts preserve the selected location without a manual review step',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  await guest(page);
  await page.locator('#mobile-manual').click();
  await page.locator('[name=name]').fill('原味酸奶');
  await expect(page.locator('#stock-minus')).toBeDisabled();
  await expect(page.locator('#confirm-draft')).toBeHidden();
  await page.locator('#stock-plus').click();
  await expect(page.locator('#stock-amount')).toHaveValue('2');
  await expect(page.locator('#save-food')).toBeEnabled();
  await expect(page.locator('#confirm-draft')).toBeHidden();
  await page.locator('#place-fridge').click();
  await expect(page.locator('#place-fridge')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('#save-food')).toBeEnabled();
  await expect(page.locator('#confirm-draft')).toBeHidden();
  await page.locator('#save-food').click();
  await expect(page.locator('#inventory .food-meta')).toContainText('2 份 · 冷藏');
  await expect(page.locator('#inventory .produce')).toBeVisible();
  await expect(page.locator('#story-note')).toContainText('1 条待补日期');
  await page.locator('#story-filter').click();
  await expect(page.locator('[data-filter=all]')).toHaveAttribute('aria-pressed','true');
});

test('summary opens the attention filter and reflects scoped searches',async({page})=>{
  await guest(page);
  for(const [name,expiryDate] of [['牛奶','2026-12-12'],['全麦面包','2026-12-28']]){
    await page.locator('#mobile-manual').click();
    await page.locator('[name=name]').fill(name);
    await page.locator('[name=expiryDate]').evaluate((el,value)=>{
      el.value=value;
      el.dispatchEvent(new Event('input',{bubbles:true}));
    },expiryDate);
    await expect(page.locator('#confirm-draft')).toBeHidden();
    await page.locator('#save-food').click();
    await expect(page.locator('#editor-dialog')).toBeHidden();
  }
  await expect(page.locator('#story-title')).toContainText('需关注');
  await page.locator('#story-filter').click();
  await expect(page.locator('#inventory article')).toHaveCount(1);
  await expect(page.locator('#inventory .food-name')).toHaveText('牛奶');
  await page.locator('#search').fill('全麦');
  await expect(page.locator('#story-number')).toHaveText('1');
  await expect(page.locator('#story-title')).toContainText('符合条件');
  await page.locator('#story-filter').click();
  await expect(page.locator('#inventory .food-name')).toHaveText('全麦面包');
});

test('mobile dock aligns labels in both font sizes and follows page changes',async({page})=>{
  await guest(page);
  for(const width of [320,390,768]){
    await page.setViewportSize({width,height:800});
    for(const large of [false,true]){
      if(large)await page.locator('#large-text').click();
      const buttons=await page.locator('.mobile-nav > button').evaluateAll(list=>list.map(b=>({
        top:Math.round(b.lastElementChild.getBoundingClientRect().top),width:b.clientWidth,height:b.clientHeight
      })));
      expect(buttons).toHaveLength(5);
      expect(new Set(buttons.map(b=>b.top)).size).toBe(1);
      expect(buttons.every(b=>b.width>=44&&b.height>=44)).toBe(true);
      if(large)await page.locator('#large-text').click();
    }
  }
  for(const id of ['mobile-settings','mobile-account','mobile-pantry']){
    await page.locator('#'+id).click();
    await expect(page.locator('.mobile-nav [aria-current="page"]')).toHaveAttribute('id',id);
  }
});

test('partial use, guard against stale writes, undo and blank quantity',async({page})=>{
  await guest(page);
  await page.locator('#mobile-manual').click();
  await page.locator('[name=name]').fill('牛奶');
  const amount=page.locator('#stock-amount');
  for(const value of ['', '0.005','2']){
    await amount.fill(value);
    await expect(page.locator('#confirm-draft')).toBeHidden();
    if(value!=='2')await expect(page.locator('#save-food')).toBeDisabled();
  }
  await page.locator('#save-food').click();
  const row=page.locator('#inventory article').first();
  await row.getByText('记用量').click();
  const input=page.locator('.portion-controls input');
  await input.fill('3');
  await expect(page.locator('.portion-controls button')).toBeDisabled();
  await input.fill('0.75');
  const request=page.waitForRequest(r=>r.url().endsWith('/portion'));
  await page.locator('.portion-controls button').click();
  await expect(row).toContainText('1.25 份');
  const first=await request;
  const replay=await fetch(first.url(),{method:'POST',headers:first.headers(),body:first.postData()});
  expect(replay.status).toBe(409);
  await page.locator('#toast-action').click();
  await expect(row).toContainText('2 份');
  await page.locator('#search').fill('无匹配');
  await page.locator('#finish-search').click();
  await expect(page.locator('.mobile-nav')).toBeVisible();
  await page.getByText('清除关键词',{exact:true}).click();
  await expect(row).toBeVisible();
});

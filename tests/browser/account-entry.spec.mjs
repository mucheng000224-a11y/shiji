import {test,expect} from '@playwright/test';
import {restrictToLocal,startLocalApp} from '../local-app.mjs';

let local;
test.use({hasTouch:true,reducedMotion:'reduce'});
test.beforeEach(async({page})=>{
  local=await startLocalApp({now:()=>new Date('2026-12-13T03:00:00Z')});
  await restrictToLocal(page,local.origin);
  page.setDefaultTimeout(4500);
});
test.afterEach(async()=>{await local?.close()});

async function guest(page,verified=false){
  if(verified)await page.route('**/api/session',async route=>{
    const response=await route.fetch(),data=await response.json();
    if(data.user)Object.assign(data.user,{emailVerified:true,email:'xiaoman@example.com',nickname:'小满'});
    await route.fulfill({response,json:data});
  });
  await page.goto(local.origin);
  await page.click('#welcome-guest');
  await expect(page.locator('#inventory-view')).toBeVisible();
}

async function insets(page,top){
  await page.evaluate(top=>{
    const root=document.documentElement.style;
    root.setProperty('--safe-area-inset-top',top+'px');
    root.setProperty('--safe-area-inset-bottom','22px');
  },top);
}

async function safeBack(page,dialog,top){
  const button=page.locator(dialog+' .back-button');
  const box=await button.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(top+12);
  expect(box.x).toBeGreaterThanOrEqual(16);
  expect(Math.min(box.width,box.height)).toBeGreaterThanOrEqual(48);
  expect(await button.evaluate(b=>{
    const r=b.getBoundingClientRect();
    return b.contains(document.elementFromPoint(r.x+6,r.y+r.height/2));
  })).toBe(true);
  // Blur can close the keyboard between pointerdown and click. Exercise the
  // outer part of the target so moving the sheet cannot pass unnoticed.
  await button.tap({position:{x:7,y:24}});
  await expect(page.locator(dialog)).toBeHidden();
}

for(const width of [320,360,390,768,1280]){
  test('aligned entry and account at '+width+' px, standard and large text',async({page})=>{
    const mobile=width<=900, top=mobile?48:0;
    await page.setViewportSize({width,height:width===320?710:844});
    await guest(page,true);
    await insets(page,top);
    for(const large of [false,true]){
      if(large)await page.click('#large-text');
      await page.click(mobile?'#mobile-account':'#nav-account');
      await expect(page.locator('#account-section')).toBeHidden();
      await expect(page.locator('#session-description')).toHaveText('xia***@example.com');
      await expect(page.locator('#settings-large')).toHaveAttribute('aria-pressed',String(large));
      const rows=await page.locator('.account-row').evaluateAll(rows=>rows.map(row=>row.querySelector('span').getBoundingClientRect().left));
      expect(rows).toHaveLength(4);
      expect(Math.max(...rows)-Math.min(...rows)).toBeLessThan(1);
      await page.click('#account-privacy > summary');
      await expect(page.locator('.privacy-copy')).toBeVisible();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
      await page.click('#account-privacy > summary');
      await page.click(mobile?'#mobile-pantry':'#nav-pantry');
      await page.click(mobile?'#mobile-manual':'#add-manual');
      await expect(page.locator('#confirm-draft')).toBeHidden();
      await expect(page.locator('#save-food')).toBeDisabled();
      await page.evaluate(()=>document.fonts.ready);
      const metrics=await page.locator('#editor-dialog').evaluate(dialog=>{
        const box=s=>dialog.querySelector(s).getBoundingClientRect();
        const sameRow=(a,b)=>Math.max(Math.abs(box(a).y-box(b).y),Math.abs(box(a).bottom-box(b).bottom));
        return {
          extra:dialog.scrollWidth-dialog.clientWidth,
          name:sameRow('[name=name]','#voice-name'),
          stock:sameRow('.stepper','[name=unit]'),
          date:sameRow('[name=expiryDate]','#date-expiryDate'),
          extras:box('#editor-photos').x===box('#barcode-details').x?0:
            Math.max(sameRow('#editor-photos','#barcode-details'),sameRow('#more-product','#review-details'))
        };
      });
      for(const [field,value] of Object.entries(metrics))expect(value,field).toBeLessThan(1);
      if(mobile)await page.locator('#editor-dialog').evaluate(d=>{d.scrollTop=d.scrollHeight});
      await safeBack(page,'#editor-dialog',top);
    }
  });
}

test('account email is optional to reveal and concealed on return, profile and text controls still work',async({page})=>{
  await guest(page,true);
  await page.click('#mobile-account');
  await page.click('#session-description');
  await expect(page.locator('#session-description')).toHaveText('xiaoman@example.com');
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
  await expect(page.locator('#session-description')).toHaveText('xia***@example.com');
  await page.click('#session-description');
  await page.click('#mobile-pantry');
  await page.click('#mobile-account');
  await expect(page.locator('#session-description')).toHaveText('xia***@example.com');
  await page.click('#edit-avatar');
  await expect(page.locator('.avatar-choice')).toHaveCount(6);
  await page.click('#profile-cancel');
  await page.click('#edit-nickname');
  await expect(page.locator('#profile-nickname')).toBeFocused();
  await page.click('#profile-cancel');
  await page.click('#settings-large');
  await expect(page.locator('html')).toHaveClass(/large-text/);
  await page.click('#first-use');
  await expect(page.locator('#confirm-dialog')).toBeVisible();
});

test('manual retry, keyboard resize and detail back targets survive an inset change',async({page})=>{
  await guest(page);
  await insets(page,38);
  await page.click('#mobile-manual');
  await page.fill('[name=name]','  ');
  await expect(page.locator('#save-food')).toBeDisabled();
  await page.fill('[name=name]','测试苹果');
  await page.setViewportSize({width:390,height:460});
  await expect(page.locator('[name=name]')).toBeInViewport();
  await page.setViewportSize({width:390,height:844});
  let posts=0;
  await page.route('**/api/items',route=>{
    if(route.request().method()==='POST'&&++posts===1)return route.abort();
    return route.continue();
  });
  await page.click('#save-food');
  await expect(page.locator('#food-error')).toBeVisible();
  await expect(page.locator('[name=name]')).toHaveValue('测试苹果');
  await page.locator('#save-food').evaluate(button=>{button.click();button.click()});
  await expect(page.locator('#inventory article')).toHaveCount(1);
  expect(posts).toBe(2);
  await page.click('#inventory .food-name');
  await insets(page,55);
  await safeBack(page,'#detail-dialog',55);
});

async function expectFieldClearOfHeader(page,selector){
  // Wait past the keyboard's 120 ms scroll adjustment, then check the actual tap target.
  await page.waitForTimeout(220);
  const field=page.locator(selector);
  await expect(field).toBeFocused();
  const result=await field.evaluate(input=>{
    const r=input.getBoundingClientRect();
    const header=input.closest('dialog').querySelector('.dialog-header').getBoundingClientRect();
    return {belowHeader:r.top>=header.bottom,aboveKeyboard:r.bottom<=innerHeight,
      hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===input};
  });
  expect(result).toEqual({belowHeader:true,aboveKeyboard:true,hit:true});
}

test('focused fields remain tappable below the sticky header when saving becomes available',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  await guest(page);
  await insets(page,48);
  await page.click('#large-text');
  await page.click('#mobile-manual');
  await page.fill('[name=name]','酸奶');
  await expect(page.locator('#save-food')).toBeEnabled();
  await expectFieldClearOfHeader(page,'[name=name]');
  await page.locator('#stock-amount').tap();
  await page.evaluate(()=>document.documentElement.style.setProperty('--safe-area-inset-bottom','0px'));
  await page.setViewportSize({width:390,height:490});
  await expectFieldClearOfHeader(page,'#stock-amount');
});

test('a long food name remains readable without displacing the detail content or back button',async({page})=>{
  await page.setViewportSize({width:320,height:650});
  await guest(page);
  await insets(page,50);
  await page.click('#large-text');
  await page.click('#mobile-manual');
  const name='无糖低脂原味酸奶'.repeat(12);
  await page.fill('[name=name]',name);
  await page.click('#save-food');
  await page.click('#inventory .food-name');
  const header=page.locator('#detail-dialog .dialog-header');
  await expect(header).toBeVisible();
  expect((await header.boundingBox()).height).toBeLessThan(200);
  await expect(page.locator('#detail-body').getByText(name,{exact:true})).toBeVisible();
  await page.locator('#detail-dialog').evaluate(d=>{d.scrollTop=d.scrollHeight});
  await safeBack(page,'#detail-dialog',50);
});

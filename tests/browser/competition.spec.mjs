import {test,expect} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import {startLocalApp,restrictToLocal} from '../local-app.mjs';
import {normalizePhotoDrafts} from '../../src/ai.mjs';

let local,headers;
const fixture=fileURLToPath(new URL('../../test/fixtures/stat-calendar.png',import.meta.url));
const ai={configured:true,identify:async()=>({
  ...normalizePhotoDrafts([{name:'测试酸奶',expiryRaw:'2026.12'}]),
  evidence:[{expiry:'2026.12'}]
})};

test.beforeEach(async({page})=>{
  page.setDefaultTimeout(5000);
  local=await startLocalApp({now:()=>new Date('2026-12-13T03:00:00Z'),ai});
  await restrictToLocal(page,local.origin);
  const {token}=await (await fetch(local.origin+'/api/session',{method:'POST'})).json();
  headers={authorization:'Bearer '+token,'content-type':'application/json'};
  await page.addInitScript(t=>localStorage.setItem('shiji.session',t),token);
});
test.afterEach(async()=>{await local?.close()});

async function shelf(page,extra={}){
  const result=await fetch(local.origin+'/api/items',{method:'POST',headers,
    body:JSON.stringify({name:'酸奶',quantity:3,unit:'盒',expiryDate:'2026-12-14',...extra})});
  expect(result.status).toBe(201);
  await page.goto(local.origin);
  const row=page.locator('#inventory article');
  await expect(row).toHaveCount(1);
  return row;
}
async function date(page,field,value){
  await page.locator('#date-'+field).click();
  await page.locator('#calendar-manual').fill(value);
  await page.locator('#calendar-apply').click();
}

test('one of three packages, double tap, partial use and undo preserve opened quantity',async({page})=>{
  const row=await shelf(page);
  await row.getByText('开 1 盒').evaluate(b=>{b.click();b.click()});
  await expect(row).toContainText('1 盒已开 · 2 盒未开');
  await row.getByText('记用量').click();
  await page.locator('.portion-controls button').click();
  await expect(row).toContainText('2 盒 ·');
  await expect(row.locator('.opened-tag')).toHaveCount(0);
  await page.locator('#toast-action').click();
  await expect(row).toContainText('1 盒已开 · 2 盒未开');
  await row.locator('.food-name').click();
  await page.getByText('按数量开封').click();
  const n=page.locator('.choice-field input');
  await n.fill('3');
  await expect(page.locator('#confirm-yes')).toBeDisabled();
  await expect(page.locator('.choice-field')).toContainText('0.01 至 2');
  await n.fill('1');
  await page.click('#confirm-yes');
  await expect(row).toContainText('2 盒已开 · 1 盒未开');
  await row.getByText('撤销开封').click();
  await expect(row).toContainText('1 盒已开 · 2 盒未开');
});

test('snooze, discard, monthly report, archive detail and restore at 320px large text',async({page})=>{
  await page.setViewportSize({width:320,height:720});
  const row=await shelf(page);
  await page.click('#large-text');
  await row.locator('.food-name').click();
  await page.getByText('暂停提醒',{exact:true}).click();
  await page.locator('.choice-field select').selectOption('3');
  await page.click('#confirm-yes');
  await expect(row).toContainText('暂停至 12/16');
  await row.locator('.food-name').click();
  await page.getByText('记为丢弃',{exact:true}).click();
  await page.locator('.choice-field select').selectOption('忘记使用');
  await page.click('#confirm-yes');
  await expect(row).toHaveCount(0);
  const report=async count=>{
    await page.click('#mobile-account');
    await page.click('#open-report');
    await expect(page.locator('.report-list dt').filter({hasText:'已丢弃'}).locator('+ dd')).toHaveText(count+' 条');
    expect(await page.locator('#report-dialog').evaluate(d=>d.scrollWidth-d.clientWidth)).toBe(0);
    await page.locator('#report-dialog [data-close]').click();
    await page.click('#mobile-pantry');
  };
  await report(1);
  await page.click('#open-archive');
  await page.locator('.archive-tabs').getByText('已丢弃').click();
  await page.locator('.archive-row .food-name').click();
  await page.getByText('查看归档').click();
  await expect(page.locator('#detail-title')).toHaveText('已丢弃记录');
  await page.locator('.archive-row').getByText('恢复到食品架').click();
  await expect(row).toHaveCount(1);
  if(await page.locator('#detail-dialog').isVisible())await page.keyboard.press('Escape');
  await report(0);
});

test('preview precedes save and a contradictory date blocks confirmation',async({page})=>{
  await page.goto(local.origin);
  await page.click('#mobile-manual');
  await page.fill('[name=name]','测试面包');
  await page.click('#more-dates summary');
  await date(page,'productionDate','2026-12-10');
  await page.fill('[name=shelfLifeValue]','5');
  await page.selectOption('[name=shelfLifeUnit]','days');
  await expect(page.locator('#date-preview')).toContainText('2026-12-15');
  await date(page,'expiryDate','2026-12-09');
  await expect(page.locator('#date-preview')).toContainText('早于生产日期');
  await expect(page.locator('#save-food')).toBeDisabled();
  await date(page,'expiryDate','2026-12-18');
  await expect(page.locator('#confirm-draft')).toBeHidden();
  await expect(page.locator('#save-food')).toBeEnabled();
  await page.click('#save-food');
  await expect(page.locator('#inventory time')).toHaveAttribute('datetime','2026-12-18');
});

test('mock AI evidence stays paired with image and month precision until manual correction',async({page})=>{
  await page.goto(local.origin);
  await page.click('#mobile-manual');
  await page.click('#editor-photos > summary');
  await page.locator('#photo-input').setInputFiles(fixture);
  await page.click('#identify');
  await page.click('#confirm-yes');
  await expect(page.locator('#photo-evidence')).toContainText('2026.12');
  await page.click('.proof-row');
  await expect(page.locator('#source-text')).toContainText('2026.12');
  await expect.poll(()=>page.locator('#source-photo').evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  await page.click('#source-dialog [data-close]');
  await expect(page.locator('[name=expiryDate]')).toHaveValue('');
  await expect(page.locator('#confirm-draft')).toBeVisible();
  await expect(page.locator('#save-food')).toBeDisabled();
  await page.check('#confirm-draft');
  await date(page,'expiryDate','2026-12-23');
  await expect(page.locator('#confirm-draft')).not.toBeChecked();
  await expect(page.locator('#save-food')).toBeDisabled();
  await page.check('#confirm-draft');
  await page.click('#save-food');
  await expect(page.locator('#inventory time')).toHaveAttribute('datetime','2026-12-23');
  const {items}=await (await fetch(local.origin+'/api/items',{headers})).json();
  expect(items[0].expiryRaw).toBe('2026.12');
  expect(items[0].expiryPending).toBe(false);
});

test('reminder link applies focus filter and report retries after network loss',async({page})=>{
  await shelf(page);
  await page.goto(local.origin+'/#attention');
  await expect(page.locator('[data-filter=soon]')).toHaveAttribute('aria-pressed','true');
  await page.route('**/items/report?*',r=>r.abort(),{times:1});
  await page.click('#mobile-account');
  await page.click('#open-report');
  await page.locator('#report-body').getByRole('button',{name:'重试'}).click();
  await expect(page.locator('.report-list')).toContainText('新增记录');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8');
function section(id){
 const start=html.indexOf(`<section id="${id}"`);assert.ok(start>=0,id);
 let depth=0;for(const token of html.slice(start).matchAll(/<\/?section\b[^>]*>/g)){depth+=token[0].startsWith('</')?-1:1;if(!depth)return html.slice(start,start+token.index+token[0].length);}
 assert.fail(`Unclosed ${id}`);
}
test('inventory, account and reminder views own separate retained forms in the main workspace',()=>{
 const views={inventory:section('inventory-view'),account:section('account-view'),settings:section('settings-view')};
 for(const id of ['inventory','search','location','add-photo','add-manual'])assert.match(views.inventory,new RegExp(`id="${id}"`));
 for(const id of ['email-form','verify-form','email-state','server-form','logout'])assert.match(views.account,new RegExp(`id="${id}"`));
 for(const id of ['reminder-form','reminder-days','native-enabled','native-test'])assert.match(views.settings,new RegExp(`id="${id}"`));
 assert.doesNotMatch(views.inventory,/id="(?:email-form|reminder-form)"/);assert.doesNotMatch(views.account,/id="(?:inventory|reminder-form)"/);assert.doesNotMatch(views.settings,/id="(?:inventory|email-form|verify-form)"/);
 for(const id of ['email-form','verify-form','reminder-form','inventory','search'])assert.equal([...html.matchAll(new RegExp(`id="${id}"`,'g'))].length,1,`${id} is mounted once`);
 assert.doesNotMatch(html,/id="settings-dialog"/);
 const start=html.indexOf('<main id="main"'),end=html.indexOf('</main>',start);for(const page of Object.keys(views)){const index=html.indexOf(`id="${page}-view"`);assert.ok(index>start&&index<end);}
});
test('both navigation surfaces expose all three pages and retain the photo shortcut',()=>{
 for(const id of ['nav-pantry','nav-account','nav-settings','mobile-pantry','mobile-account','mobile-settings','mobile-add'])assert.match(html,new RegExp(`id="${id}"`));
 for(const id of ['page-title','account-title','settings-title'])assert.match(html,new RegExp(`id="${id}"[^>]*tabindex="-1"`));
 assert.match(section('account-view'),/数据同步与隐私/);assert.match(section('settings-view'),/提醒规则/);
});

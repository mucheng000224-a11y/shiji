import test from 'node:test';
import assert from 'node:assert/strict';
import {createThumbnailLoader} from '../public/thumbnails.js';

test('offscreen thumbnails hold no fetch slot and leaving the loading range cancels the request',async()=>{
  let intersection;
  class Observer {
    constructor(callback){intersection=callback;}
    observe(){}
    unobserve(){}
    disconnect(){}
  }
  const revoked=[],started=[];
  let urls=0;
  const loader=createThumbnailLoader({Observer,urls:{
    createObjectURL:()=>String(++urls),revokeObjectURL:url=>revoked.push(url)
  }});
  const rows=Array.from({length:9},()=>({isConnected:true}));
  const show=[];
  const watch=(node,index)=>loader.observe(node,{
    key:String(index),versioned:true,current:()=>true,
    show:url=>show.push([index,url]),
    fetch:signal=>new Promise((resolve,reject)=>{
      started.push({index,signal,resolve});
      signal.addEventListener('abort',reject,{once:true});
    })
  });
  for(const [index,node] of rows.entries())watch(node,index);
  const visible=(nodes,isIntersecting=true)=>intersection(nodes.map(target=>({target,isIntersecting})));
  assert.equal(started.length,0);
  visible(rows.slice(0,5));
  assert.equal(started.length,4);
  visible(rows.slice(0,1),false);
  assert.equal(started[0].signal.aborted,true);
  await new Promise(setImmediate);
  assert.equal(started.length,5);
  started[1].resolve(new Blob(['milk']));
  await new Promise(setImmediate);
  loader.reset(new Set(['1']));
  assert.deepEqual(revoked,[]);
  watch(rows[1],1);
  visible([rows[1]]);
  assert.deepEqual(show,[[1,'1'],[1,'1']]);
  assert.equal(started.length,5);
  loader.reset();
  assert.deepEqual(revoked,['1']);
});

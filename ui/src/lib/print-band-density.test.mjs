import test from 'node:test';
import assert from 'node:assert/strict';
import '../../../scripts/perf/store-loader.mjs';
import {followBandPictures} from './print-band-picture.ts';
test('band drags follow decoded density upgrades and retired/out-of-order decodes cannot return',async()=>{
 const oldImage=globalThis.Image,pending=new Map(),shown=[],waiting=[];let listener,picture,current='blob:initial';
 globalThis.Image=class {decode(){return new Promise((resolve,reject)=>pending.set(this.src,{resolve,reject}));}};
 const make=url=>({url,refs:1,width:1600,height:200,bytes:0,pixels:0});
 picture=make(current);const initial=picture;
 const screen={retain:()=>{picture.refs++;return picture;},subscribeImages:fn=>{listener=fn;return()=>listener=undefined;}};
 const close=followBandPictures(screen,new Map([[0,'band']]),()=>current,k=>waiting.push(k),(_key,next)=>{current=next.url;shown.push(next);},()=>assert.fail('stale decode failure must be quiet'));
 try{
  assert.equal(initial.refs,1,'an equal decoded source adds no retained reference');
  picture=make('blob:3200');const first=picture;listener('grainatlas-band:0');assert.deepEqual(waiting,['band']);assert.equal(current,'blob:initial');
  picture=make('blob:6400');const second=picture;listener('grainatlas-band:0');pending.get(second.url).resolve();await Promise.resolve();assert.equal(current,second.url);
  pending.get(first.url).resolve();await Promise.resolve();assert.equal(current,second.url);assert.equal(first.refs,1);
  picture=make('blob:retired');const retired=picture;listener('grainatlas-band:0');close();pending.get(retired.url).reject(Error('Invented retired decode'));await Promise.resolve();assert.equal(retired.refs,1);assert.equal(listener,undefined);assert.deepEqual(shown,[second]);
 }finally{close();globalThis.Image=oldImage;}
});

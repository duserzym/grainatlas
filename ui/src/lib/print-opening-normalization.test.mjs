import test from 'node:test';
import assert from 'node:assert/strict';
import '../../../scripts/perf/store-loader.mjs';
import {neutralTone} from './bundle-tone.ts';
const {liveKey}=await import('./actions.ts');

test('normalization keys revisit only a replaced immutable area, including undo',()=>{
  const tone={...neutralTone(),grain_norm:{...neutralTone().grain_norm,enabled:true}};
  const params={tone,photometric:{model:'affine'},blend:{mode:'feather'}};
  let visits=0;
  const area=offset=>Array.from({length:32},(_,id)=>({id:String(id),bbox_um:[offset+id,0,offset+id+2,2],
    get polygon_um(){visits++;return [[offset+id,0],[offset+id+2,0],[offset+id+2,2],[offset+id,2]];}}));
  const a=area(0),b=area(100),firstA=liveKey(params,tone,a,true),firstB=liveKey(params,tone,b,true);
  assert.equal(visits,64);visits=0;
  for(let i=0;i<100;i++){assert.equal(liveKey(params,tone,a,true),firstA);assert.equal(liveKey(params,tone,b,true),firstB);}
  assert.equal(visits,0);
  const changed=area(1);assert.notEqual(liveKey(params,tone,changed,true),firstA);assert.equal(visits,32);visits=0;
  assert.equal(liveKey(params,tone,b,true),firstB);assert.equal(liveKey(params,tone,a,true),firstA);assert.equal(visits,0);
  // Generic mutable callers deliberately bypass the immutable-area cache.
  liveKey(params,tone,a);assert.equal(visits,32);
});

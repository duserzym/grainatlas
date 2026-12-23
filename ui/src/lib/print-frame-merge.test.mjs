import assert from 'node:assert/strict';
import test from 'node:test';
import {PrintFrameMerge} from './print-cache.ts';
test('frame deltas share untouched items and replace changed pages atomically',()=>{
 const merge=new PrintFrameMerge(),a={sheet:1,items:[]},b={sheet:2,items:[]};
 const first=merge.accept({pages:['a','b'],items:[a,b],page_delta:true});
 const next=merge.accept({pages:['new a',null],items:[{sheet:1,items:[1]},null],page_delta:true});
 assert.equal(first.pages[0],'a');assert.equal(next.pages[1],'b');assert.equal(next.items[1],b);
 assert.equal('page_delta' in next,false);
 assert.throws(()=>merge.accept({pages:['bad',null],items:[null,null,null],page_delta:true}),/no previous sheet 3/);
 const after=merge.accept({pages:[null,null],items:[null,null],page_delta:true});assert.equal(after.pages[0],'new a');
 merge.clear();assert.throws(()=>merge.accept({pages:[null],items:[null],page_delta:true}),/no previous/);
});
test('lost reply predecessors fail explicitly and full replacement recovers',()=>{
 const merge=new PrintFrameMerge();
 merge.accept({pages:['old'],items:[{sheet:1,items:[]}],page_delta:true,job_id:1,frame_base:0});
 assert.throws(()=>merge.accept({pages:[null],items:[null],page_delta:true,job_id:3,frame_base:2}),/predecessor changed/);
 assert.throws(()=>merge.accept({pages:['full'],items:[null],page_delta:true,job_id:3,frame_base:2}),/predecessor changed/);
 const recovered=merge.accept({pages:['new'],items:[{sheet:1,items:[]}],page_delta:true,job_id:4,frame_base:3});
 assert.equal(recovered.pages[0],'new');assert.equal(merge.job,4);
});

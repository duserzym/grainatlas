import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { WasmCore } from './core/wasm';
import { measurePage } from './page-items/adapter';
import { transportSnapshot } from './core/transport';
import type { SheetPlan, SheetParams } from './core/types';
const {proxy}=await vi.importActual<{proxy<T extends object>(value:T):T}>('svelte/internal/client');
type Request={id?:number;op:string;args?:Record<string,unknown>};
let calls:Request[]=[];
class CloneCheckingWorker {
  onmessage:((event:{data:unknown})=>void)|null=null;
  postMessage(message:Request) {
    calls.push(structuredClone(message));
    if(message.op==='init')return;
    queueMicrotask(()=>this.onmessage?.({data:{id:message.id,ok:true,value:message.op==='printPageItems'?{sheet:1,key:'a:1',items:[],svg:'<svg/>',warnings:[]}:message.op==='printFonts'?[]:{pages:[]}}}));
  }
  terminate(){}
}
beforeEach(()=>{
  calls=[];vi.stubGlobal('Worker',CloneCheckingWorker);
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(new Uint8Array([0,97,115,109,1,0,0,0]))));
});
afterEach(()=>vi.unstubAllGlobals());
it('every page-item core call posts fully cloneable arguments, including measured defaults and transient previews',async()=>{
  const state=proxy({plan:{params:{template:'strip',print_items:{version:1,template:'strip',all:{title:{style:{bold:true}}},sheets:{},added:[]}},strips:[],sheet_bodies:[],paper_mm:[210,297]},grains:{a:[]},tone:{a:{gamma:1}},edits:[{op:'rerun'}]});
  const plan=state.plan as unknown as SheetPlan, data=state.plan.params.print_items;
  expect(()=>structuredClone(plan)).toThrow();expect(()=>structuredClone(data)).toThrow();
  const core=new WasmCore();
  try {
    await core.printSheets(state.plan.params as unknown as SheetParams,state.grains,state.tone as never);
    await core.printPlanRender(plan,state.edits as never,state.grains,state.tone as never);
    await core.printBandImage('a',proxy([0,0,100,100]) as [number,number,number,number],state.tone as never);
    await core.printFonts();
    await core.printPageItems(plan,data,1);
    const measured:unknown[]=[];
    const cloneArgs={printPageItems:async(...args:Parameters<typeof core.printPageItems>)=>{measured.push(structuredClone(args));return {sheet:1,key:'a:1',items:[],svg:'<svg/>',warnings:[]};}};
    await measurePage(cloneArgs,plan,data,1);
    await measurePage(cloneArgs,plan,proxy({...data,all:{}}),1);
    await measurePage(cloneArgs,plan,proxy({...data,all:{title:{positions:{strip:{x:42,y:53}}}}}),1);
    expect(measured).toHaveLength(3);
    expect(calls.filter(c=>c.op!=='init').map(c=>c.op)).toEqual(['printSheets','printPlanRender','printBandImage','printFonts','printPageItems']);
    for(const call of calls)expect(()=>structuredClone(call.args)).not.toThrow();
  } finally {await core.dispose();}
});
it('snapshot keeps transfer buffers, sparse array length and shared references',()=>{
  const pixels=new Uint8Array([1,2,3]),nested=proxy({value:3}),a=new Array(4);a[2]=nested;
  const snapshot=transportSnapshot({pixels,a,left:nested,right:nested});
  expect(snapshot.pixels).toBe(pixels);expect(snapshot.a.length).toBe(4);
  expect(snapshot.left).toBe(snapshot.right);expect(snapshot.a[2]).toBe(snapshot.left);
  expect(structuredClone(snapshot).pixels).toEqual(pixels);
  const record=JSON.parse('{"__proto__":{"invented":true}}');record.self=record;
  const safe=transportSnapshot(record);
  expect(Object.getPrototypeOf(safe)).toBe(Object.prototype);
  expect(Object.hasOwn(safe,'__proto__')).toBe(true);expect(safe.self).toBe(safe);
  expect(structuredClone(safe).__proto__).toEqual({invented:true});
});

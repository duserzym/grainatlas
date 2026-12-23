import {it,expect,vi} from 'vitest';
import type {Core} from './core/core';
import type {LayoutResult} from './core/types';
import {PrintQuality} from './print-quality';
import {assertPrintPages,printExport} from './print-export';
const result={job_id:7,pages:['<image href="grainatlas-band:0"/>']} as LayoutResult;
it('refuses a missing or replaced job before any fallback can export frames',async()=>{
  await expect(printExport(result,null,()=>{},()=>false)).rejects.toThrow('not ready');
  const q=new PrintQuality({} as Core,8,1);
  await expect(printExport(result,q,()=>{},()=>false)).rejects.toThrow('not ready');
  for(const key of ['band','frame'])expect(()=>assertPrintPages([`<image href="grainatlas-${key}:0"/>`])).toThrow('pictures are not ready');
  await expect(printExport({...result,job_id:undefined},null,()=>{},()=>false)).rejects.toThrow('pictures are not ready');
});
it('exports the same full pages and summary twice without relying on change notifications',async()=>{
  const summary={registration:{spot_labels:[{sheet:1},{sheet:2},{sheet:3}]},stats:{grains:50}};
  const core={printTask:vi.fn(async(_job,action)=>new TextEncoder().encode(JSON.stringify(action==='summary'?summary:{}))),printPages:vi.fn(async()=>['<svg>full</svg>'])} as unknown as Core;
  const q=new PrintQuality(core,7,3);
  const first=await printExport(result,q,()=>{},()=>false);
  const second=await printExport(result,q,()=>{},()=>false);
  expect(first).toEqual(second);expect(first.summary).toEqual(summary);
  expect(first.pages).toEqual(['<svg>full</svg>']);
  expect(core.printTask).toHaveBeenCalledTimes(4);
});
it('refuses placeholders even when a matching job reports full quality',async()=>{
  const q=new PrintQuality({printPages:async()=>result.pages} as unknown as Core,7,1);q.ready=true;
  await expect(printExport(result,q,()=>{},()=>false)).rejects.toThrow('pictures are not ready');
});

it('refuses a truncated full-page reply instead of silently printing one of several pages',async()=>{
  const quality={job:7,summary:{registration:{}},wait:async()=>{},core:{printPages:async()=>['<svg/>']}} as any;
  await expect(printExport({job_id:7,pages:['frame 1','frame 2']} as any,quality,()=>{},()=>false)).rejects.toThrow('expected 2, received 1');
});

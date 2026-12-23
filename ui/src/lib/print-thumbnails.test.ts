import {it,expect,vi} from 'vitest';
import {PrintThumbnails} from './print-thumbnails';
const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
it('draws in-view pages first, reprioritises a scroll, then fills all 33 pages at idle',async()=>{
  const calls:number[]=[],published:number[]=[],idles:(()=>void)[]=[];
  const q=new PrintThumbnails(33,async i=>{calls.push(i);return `blob:${i}`;},i=>published.push(i),vi.fn(),vi.fn(),()=>new Promise(resolve=>idles.push(resolve)));
  q.inView([0,1,2,3,4,5]);q.start();await flush();
  expect(calls).toEqual([]);expect(idles).toHaveLength(1);
  for(let i=0;i<6;i++){idles.shift()!();await flush();}
  expect(calls).toEqual([0,1,2,3,4,5]);
  q.inView([28,29,30]);for(let i=0;i<3;i++){idles.shift()!();await flush();}
  expect(calls.slice(6,9)).toEqual([28,29,30]);
  for(let i=0;i<33 && idles.length;i++){idles.shift()!();await flush();}
  expect(new Set(published).size).toBe(33);expect(calls).toHaveLength(33);q.close();
});
it('disposes late raster URLs, keeps old generations out, and names failures',async()=>{
  let finish!:(url:string)=>void;
  const publish=vi.fn(),discard=vi.fn(),failed=vi.fn();
  const q=new PrintThumbnails(2,()=>new Promise(resolve=>finish=resolve),publish,discard,failed,async()=>{});
  q.inView([1]);await flush();q.close();finish('blob:old');await flush();
  expect(publish).not.toHaveBeenCalled();expect(discard).toHaveBeenCalledWith('blob:old');
  const broken=new PrintThumbnails(2,async i=>{if(i===0)throw Error('503 invented tile');return 'blob:ok';},publish,discard,failed,async()=>{});
  broken.inView([0,1]);broken.start();await flush();
  expect(failed).toHaveBeenCalledWith(0,expect.objectContaining({message:'503 invented tile'}));expect(publish).toHaveBeenCalledWith(1,'blob:ok');broken.close();
});

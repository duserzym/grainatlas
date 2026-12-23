import { afterEach, expect, test, vi } from 'vitest';
import { ToneWork, toneWork, installToneEvents } from './tone-work';
import { ToneTables } from './tone-table';
import { neutralTone } from './bundle-tone';
afterEach(()=>{toneWork.end();toneWork.flush();vi.useRealTimers();});

test('unrelated pointer releases keep persistence deferred; lifecycle boundaries still drain it',()=>{
  const doc=new EventTarget() as unknown as Document,win=new EventTarget() as unknown as Window;
  const flush=vi.fn(),remove=installToneEvents(doc,win,flush);
  win.dispatchEvent(new Event('pointerup'));win.dispatchEvent(new Event('pointercancel'));
  expect(flush).not.toHaveBeenCalled();
  win.dispatchEvent(new Event('pagehide'));expect(flush).toHaveBeenCalledOnce();
  remove();
});

function frames() {
  const callbacks=new Map<number,FrameRequestCallback>();let id=0;
  return {request:(run:FrameRequestCallback)=>{callbacks.set(++id,run);return id;},cancel:(id:number)=>callbacks.delete(id),
    paint(){const batch=[...callbacks.values()];callbacks.clear();batch.forEach(run=>run(0));},get size(){return callbacks.size;}};
}
test('60 tone changes send one latest request per frame, never queue behind an in-flight call',async()=>{
  const raf=frames(),calls:number[]=[],release:((lut:Uint8Array)=>void)[]=[],painted:number[]=[];
  const tables=new ToneTables({toneLut:tone=>{calls.push(tone.exposure!);return new Promise(resolve=>release.push(resolve));}},raf.request,raf.cancel);
  const owner={};
  for(let i=0;i<60;i++)tables.set(owner,{...neutralTone(),exposure:i},lut=>painted.push(lut[0]));
  expect(raf.size).toBe(1);raf.paint();expect(calls).toEqual([59]);
  for(let i=60;i<120;i++){tables.set(owner,{...neutralTone(),exposure:i},lut=>painted.push(lut[0]));raf.paint();}
  expect(calls).toEqual([59]);expect(raf.size).toBe(0);
  release.shift()!(new Uint8Array([59]));await Promise.resolve();await Promise.resolve();
  expect(painted).toEqual([]);expect(raf.size).toBe(1);
  raf.paint();expect(calls).toEqual([59,119]);
  release.shift()!(new Uint8Array([119]));await Promise.resolve();await Promise.resolve();expect(painted).toEqual([119]);
  expect(raf.size).toBe(0);tables.cancel(owner);
});
test('suspending a screen cancels unsent work, discards late replies, and recovers after errors',async()=>{
  const raf=frames(),publish=vi.fn(),error=vi.fn();let reject!:(error:Error)=>void,resolve!:(lut:Uint8Array)=>void;
  const core={toneLut:vi.fn(()=>new Promise<Uint8Array>((a,b)=>{resolve=a;reject=b;}))};
  const tables=new ToneTables(core,raf.request,raf.cancel),owner={};
  tables.set(owner,neutralTone(),publish,error);tables.cancel(owner);raf.paint();expect(core.toneLut).not.toHaveBeenCalled();
  tables.set(owner,neutralTone(),publish,error);raf.paint();tables.cancel(owner);resolve(new Uint8Array(256));await Promise.resolve();expect(publish).not.toHaveBeenCalled();
  tables.set(owner,neutralTone(),publish,error);raf.paint();reject(new Error('synthetic table failure'));await Promise.resolve();expect(error).toHaveBeenCalledOnce();
  tables.set(owner,neutralTone(),publish,error);raf.paint();resolve(new Uint8Array(256));await Promise.resolve();expect(publish).toHaveBeenCalledOnce();
});
test('histogram/inset work freezes while held, keeps only the latest value, and refreshes once at idle',()=>{
  vi.useFakeTimers();const work=new ToneWork(),key={},pictures:number[]=[];let value=0;
  work.begin();for(value=1;value<=60;value++)work.defer(key,()=>pictures.push(value));value=60;
  vi.advanceTimersByTime(1000);expect(pictures).toEqual([]);
  work.end();vi.advanceTimersByTime(119);expect(pictures).toEqual([]);
  vi.advanceTimersByTime(1);expect(pictures).toEqual([60]);
  work.defer(key,()=>pictures.push(61));work.cancel(key);vi.advanceTimersByTime(1000);expect(pictures).toEqual([60]);
});
for(const boundary of ['pointerup','change','pointercancel','beforeunload','pagehide','visibilitychange'])test(`${boundary} preserves final durable work once with the required task boundary`,()=>{
  vi.useFakeTimers();const doc=new EventTarget() as unknown as Document,win=new EventTarget() as unknown as Window;
  const flush=vi.fn(),saved:number[]=[],key={};let last=0;
  const remove=installToneEvents(doc,win,flush);
  toneWork.begin();for(last=0;last<=60;last++)toneWork.defer(key,()=>saved.push(last),true);last=60;
  const e=new Event(boundary,{bubbles:true});
  if(boundary==='change') {Object.defineProperty(e,'target',{value:{closest:()=>({})}});doc.dispatchEvent(e);}
  else if(boundary==='visibilitychange'){Object.defineProperty(doc,'visibilityState',{value:'hidden'});doc.dispatchEvent(e);}
  else win.dispatchEvent(e);
  const input = ['pointerup','change','pointercancel'].includes(boundary);
  expect(saved).toEqual(input ? [] : [60]);
  if (input) { expect(flush).not.toHaveBeenCalled(); vi.advanceTimersByTime(0); }
  expect(saved).toEqual([60]);vi.advanceTimersByTime(1000);expect(saved).toEqual([60]);remove();
});

test('pagehide immediately after release drains durable work before its scheduled task', () => {
  vi.useFakeTimers();
  const doc = new EventTarget() as unknown as Document, win = new EventTarget() as unknown as Window;
  const saved: number[] = [], remove = installToneEvents(doc, win, () => saved.push(2));
  toneWork.begin(); toneWork.defer({}, () => saved.push(1), true);
  win.dispatchEvent(new Event('pointerup')); expect(saved).toEqual([]);
  win.dispatchEvent(new Event('pagehide')); expect(saved).toEqual([1, 2]);
  vi.runAllTimers(); expect(saved).toEqual([1, 2]); remove();
});

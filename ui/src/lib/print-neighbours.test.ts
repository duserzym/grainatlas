import {it,expect,vi} from 'vitest';
import {idlePrintNeighbours} from './print-neighbours';
import type {PrintScreen} from './print-screen';
const flush=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
function setup() {
  vi.useFakeTimers();const doc=new EventTarget(),callbacks=new Map<number,(deadline:{timeRemaining:()=>number})=>void>();let sequence=0;
  const win=Object.assign(new EventTarget(),{requestIdleCallback:(fn:any)=>{callbacks.set(++sequence,fn);return sequence;},cancelIdleCallback:(id:number)=>callbacks.delete(id)});
  vi.stubGlobal('document',doc);vi.stubGlobal('window',win);
  const ready=new Set(['page 16:1600','page 0:1600']),calls:string[]=[],signals:AbortSignal[]=[];
  const screen={zoomReady:(svg:string,pixels=3200)=>ready.has(`${svg}:${pixels}`),error:'',stopped:false,canPrefetch:true,resolved:(svg:string,pixels=1600)=>ready.has(`${svg}:${pixels}`)?svg:undefined,warm:vi.fn(async(svg:string,_pixels:number,signal:AbortSignal)=>{calls.push(svg);signals.push(signal);ready.add(`${svg}:${_pixels}`);}),fail:vi.fn()} as unknown as PrintScreen;
  Object.assign(screen,{warmZoom:(...args:unknown[])=>screen.warm(...args as [string,number,AbortSignal])});
  const idle=async(time=20)=>{await vi.advanceTimersByTimeAsync(100);expect(callbacks.size).toBe(1);const [id,run]=callbacks.entries().next().value!;callbacks.delete(id);run({timeRemaining:()=>time});await flush();};
  return {doc,win,callbacks,screen,calls,signals,ready,idle,close:()=>{vi.useRealTimers();vi.unstubAllGlobals();}};
}
it('after a sharp page warms the next zoom density before the two neighbours at separate idle boundaries',async()=>{
  const h=setup();let close=()=>{};
  try {
    close=idlePrintNeighbours(h.screen,Array.from({length:33},(_,i)=>`page ${i}`),16);
    expect(h.calls).toEqual([]);await h.idle(0);expect(h.calls).toEqual([]);
    await h.idle();expect(h.calls).toEqual(['page 16']);
    expect(h.screen.warm).toHaveBeenCalledWith('page 16',3200,expect.any(AbortSignal));
    await h.idle();expect(h.calls).toEqual(['page 16','page 17']);await h.idle();expect(h.calls).toEqual(['page 16','page 17','page 15']);
    expect(h.screen.warm).toHaveBeenCalledWith('page 17',1600,expect.any(AbortSignal));
    await vi.advanceTimersByTimeAsync(1000);expect(h.callbacks.size).toBe(0);
  }finally{close();h.close();}
});
it('current-page density starts at the first idle boundary and advances before neighbours after zoom',async()=>{
 const h=setup();let close=()=>{},density=3200;
 try {
  Object.assign(h.screen,{nextZoomDensity:()=>density});close=idlePrintNeighbours(h.screen,['page 0','page 1'],0);
  await vi.advanceTimersByTimeAsync(0);expect(h.callbacks.size).toBe(1);
  await h.idle();expect(h.screen.warm).toHaveBeenLastCalledWith('page 0',3200,expect.any(AbortSignal));
  density=6400;h.win.dispatchEvent(new Event('print-viewport'));
  await vi.advanceTimersByTimeAsync(0);expect(h.callbacks.size).toBe(1);
  await h.idle();expect(h.screen.warm).toHaveBeenLastCalledWith('page 0',6400,expect.any(AbortSignal));
  expect(h.calls).toEqual(['page 0','page 0']);
 }finally{close();h.close();}
});
it('input cancels queued and active work, restarts after idle, and teardown removes every listener',async()=>{
  const h=setup();let close=()=>{},finish=()=>{};
  try {
    vi.mocked(h.screen.warm).mockImplementationOnce((_svg,_pixels,signal)=>new Promise<void>((resolve,reject)=>{h.signals.push(signal);finish=resolve;signal.addEventListener('abort',()=>reject(signal.reason));}));
    close=idlePrintNeighbours(h.screen,['page 0','page 1','page 2'],0);
    await vi.advanceTimersByTimeAsync(100);h.doc.dispatchEvent(new Event('pointerdown'));expect(h.callbacks.size).toBe(0);
    await h.idle();expect(h.signals[0].aborted).toBe(false);h.doc.dispatchEvent(new Event('keydown'));await flush();expect(h.signals[0].aborted).toBe(true);
    await h.idle();expect(h.calls).toEqual(['page 0']);finish();close();
    for(const event of ['pointerdown','keydown','wheel'])h.doc.dispatchEvent(new Event(event));
    await vi.advanceTimersByTimeAsync(1000);expect(h.callbacks.size).toBe(0);expect(h.screen.fail).not.toHaveBeenCalled();
  }finally{close();h.close();}
});
it('prefetch respects foreground headroom and real failures are shown once',async()=>{
  const h=setup();let close=()=>{};
  try {
    Object.assign(h.screen,{canPrefetch:false});close=idlePrintNeighbours(h.screen,['page 0','page 1'],0);await vi.advanceTimersByTimeAsync(1000);expect(h.calls).toEqual([]);close();
    Object.assign(h.screen,{canPrefetch:true});vi.mocked(h.screen.warm).mockRejectedValueOnce(Error('503 invented neighbour'));vi.mocked(h.screen.fail).mockImplementation(()=>{h.screen.error='503 invented neighbour';});
    close=idlePrintNeighbours(h.screen,['page 0','page 1'],0);await h.idle();expect(h.screen.fail).toHaveBeenCalledOnce();await vi.advanceTimersByTimeAsync(1000);expect(h.callbacks.size).toBe(0);
  }finally{close();h.close();}
});

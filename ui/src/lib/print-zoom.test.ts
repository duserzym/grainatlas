import {it,expect,vi,afterEach} from 'vitest';
import {SharpPrintView,preparePrintZoom,type PrintZoomRequest} from './print-zoom';
import {fit,zoomAt} from './canvas/view';
import type {PrintScreen} from './print-screen';
const deferred=()=>{let resolve!:()=>void,reject!:(reason:unknown)=>void;const promise=new Promise<void>((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
afterEach(()=>vi.useRealTimers());
it('a cold zoom paints no enlarged frame before decode, then publishes once within 150 ms',async()=>{
 vi.useFakeTimers();let view=fit(900,650,1260,1782);const old=view,wait=deferred(),writes=vi.fn(next=>view=next),delayed=vi.fn();
 const camera=new SharpPrintView(()=>view,writes,()=>1782,request=>{request.wait=wait.promise;},delayed),next=zoomAt(view,450,325,3);
 camera.set(next);expect(view).toBe(old);expect(camera.get()).toBe(next);
 await vi.advanceTimersByTimeAsync(100);expect(writes).not.toHaveBeenCalled();wait.resolve();await vi.advanceTimersByTimeAsync(0);
 expect(writes).toHaveBeenCalledExactlyOnceWith(next);expect(delayed).not.toHaveBeenCalledWith(true);
});
it('continuous wheel/pinch requests accumulate around the pointer and stale decode cannot rewind them',async()=>{
 let view=fit(900,650,1260,1782);const waits=[deferred(),deferred()],writes=vi.fn(next=>view=next);let i=0;
 const camera=new SharpPrintView(()=>view,writes,()=>1782,request=>{request.wait=waits[i++].promise;},vi.fn());
 camera.set(zoomAt(camera.get(),205,133,2));const latest=zoomAt(camera.get(),205,133,1.5);camera.set(latest);
 waits[0].resolve();await Promise.resolve();expect(writes).not.toHaveBeenCalled();
 waits[1].resolve();await Promise.resolve();expect(writes).toHaveBeenCalledExactlyOnceWith(latest);
 camera.set({...latest,cx:latest.cx+5});expect(writes).toHaveBeenCalledTimes(2);
});
it('warm zooms and zoom-out/pan publish synchronously; fit/teardown invalidate pending work',async()=>{
 let view=fit(900,650,1260,1782);const writes=vi.fn(next=>view=next),wait=deferred();let cold=false;
 const camera=new SharpPrintView(()=>view,writes,()=>1782,r=>{if(cold)r.wait=wait.promise;},vi.fn());
 camera.set(zoomAt(view,450,325,2));expect(writes).toHaveBeenCalledTimes(1);
 cold=true;camera.set(zoomAt(view,450,325,.8));expect(writes).toHaveBeenCalledTimes(2);
 camera.set(zoomAt(view,450,325,2));camera.clear();wait.resolve();await Promise.resolve();expect(writes).toHaveBeenCalledTimes(2);
});
it('a decode exceeding 150 ms shows progress, stays sharp and completes the requested step automatically',async()=>{
 vi.useFakeTimers();const view=fit(900,650,1260,1782),wait=deferred(),publish=vi.fn(),delayed=vi.fn();
 const camera=new SharpPrintView(()=>view,publish,()=>1782,r=>{r.wait=wait.promise;},delayed);
 camera.set(zoomAt(view,450,325,3));await vi.advanceTimersByTimeAsync(150);
 expect(delayed).toHaveBeenCalledWith(true);expect(camera.get().zoom).toBe(view.zoom*3);expect(publish).not.toHaveBeenCalled();
 wait.resolve();await Promise.resolve();expect(publish).toHaveBeenCalledOnce();expect(delayed).toHaveBeenLastCalledWith(false);
});
it('the real main-page binding promotes decoded pictures before zoom and removes its listeners on exit',async()=>{
 let decoded=false;const viewport=new EventTarget(),wait=deferred(),ready=vi.fn(()=>wait.promise.then(()=>{decoded=true;})),fail=vi.fn();
 const waitingForZoom=vi.fn();const screen={resolved:()=>decoded?'invented':undefined,ready,fail,waitingForZoom} as unknown as PrintScreen;
 const release=preparePrintZoom({closest:()=>viewport} as unknown as Element,screen,'invented');
 const request:PrintZoomRequest={pixels:3200};viewport.dispatchEvent(new CustomEvent('print-before-zoom',{detail:request}));
 expect(ready).toHaveBeenCalledWith('invented',3200);expect(request.wait).toBeDefined();wait.resolve();await request.wait;
 viewport.dispatchEvent(new Event('print-zoom-delayed'));expect(waitingForZoom).toHaveBeenLastCalledWith(true);release();expect(waitingForZoom).toHaveBeenLastCalledWith(false);
 const next:PrintZoomRequest={pixels:6400};viewport.dispatchEvent(new CustomEvent('print-before-zoom',{detail:next}));expect(next.wait).toBeUndefined();
});
it('a page/screen change or cancelled preparation cannot apply a stale zoom to the next page',async()=>{
 const viewport=new EventTarget(),wait=deferred(),screen={resolved:()=>undefined,ready:()=>wait.promise,fail:vi.fn(),waitingForZoom:vi.fn()} as unknown as PrintScreen;
 const release=preparePrintZoom({closest:()=>viewport} as unknown as Element,screen,'old page'),request:PrintZoomRequest={pixels:3200};
 viewport.dispatchEvent(new CustomEvent('print-before-zoom',{detail:request}));release();wait.resolve();
 await expect(request.wait).rejects.toMatchObject({name:'AbortError'});
});

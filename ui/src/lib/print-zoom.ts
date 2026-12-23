import type {View} from './canvas/view';

export type PrintZoomRequest={pixels:number;wait?:Promise<void>};
/** Keep gesture calculations cumulative while the painted camera waits for pixels. */
export class SharpPrintView {
  private requested?:View;
  private epoch=0;
  private read:()=>View;
  private publish:(view:View)=>void;
  private pixels:()=>number;
  private prepare:(request:PrintZoomRequest)=>void;
  private delayed:(waiting:boolean)=>void;
  constructor(read:()=>View,publish:(view:View)=>void,pixels:()=>number,prepare:(request:PrintZoomRequest)=>void,delayed:(waiting:boolean)=>void) {
    this.read=read;this.publish=publish;this.pixels=pixels;this.prepare=prepare;this.delayed=delayed;
  }
  get(){return this.requested ?? this.read();}
  clear(){this.epoch++;this.requested=undefined;this.delayed(false);}
  set(next:View) {
    const request:PrintZoomRequest={pixels:Math.max(1600,Math.ceil(this.pixels()*next.zoom))};
    if(next.zoom>this.read().zoom)this.prepare(request);
    const epoch=++this.epoch;
    if(!request.wait){this.requested=undefined;this.delayed(false);this.publish(next);return;}
    this.requested=next;
    // An unusually slow decode stays explicit and completes automatically. Never
    // enlarge a soft frame or discard the user's accumulated wheel/pinch target.
    const timer=setTimeout(()=>{if(epoch===this.epoch)this.delayed(true);},150);
    void request.wait.then(()=>{if(epoch===this.epoch){this.requested=undefined;this.delayed(false);this.publish(next);}},()=>{if(epoch===this.epoch)this.clear();}).finally(()=>clearTimeout(timer));
  }
}
/** Called only by the named main page, scoped to its own PanZoom workspace. */
export function preparePrintZoom(node:Element,screen:import('./print-screen').PrintScreen,svg:string) {
  const viewport=node.closest('[data-view]');
  let closed=false;
  const prepare=(event:Event)=>{
    const request=(event as CustomEvent<PrintZoomRequest>).detail;
    if(screen.resolved(svg,request.pixels)!==undefined)return;
    request.wait=screen.ready(svg,request.pixels).then(()=>{
      if(closed || screen.resolved(svg,request.pixels)===undefined)throw new DOMException('Print zoom cancelled or superseded','AbortError');
    }).catch(error=>{screen.fail(error);throw error;});
  };
  const delayed=()=>screen.waitingForZoom(true),resumed=()=>screen.waitingForZoom(false);
  viewport?.addEventListener('print-before-zoom',prepare);
  viewport?.addEventListener('print-zoom-delayed',delayed);
  viewport?.addEventListener('print-zoom-ready',resumed);
  return ()=>{closed=true;resumed();viewport?.removeEventListener('print-before-zoom',prepare);viewport?.removeEventListener('print-zoom-delayed',delayed);viewport?.removeEventListener('print-zoom-ready',resumed);};
}

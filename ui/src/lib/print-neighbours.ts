import {isCancellation} from './cancellation';
import type {PrintScreen} from './print-screen';

/** Only two sharp neighbours, next first. Never warm the whole mount. */
export function idlePrintNeighbours(screen:PrintScreen,pages:string[],page:number):()=>void {
  let closed=false,active=false,idle:number|undefined,timer:ReturnType<typeof setTimeout>|undefined;
  let controller=new AbortController();
  const cancel=()=>{clearTimeout(timer);if(idle!==undefined)window.cancelIdleCallback(idle);idle=undefined;controller.abort(new DOMException('Print prefetch cancelled','AbortError'));};
  const schedule=()=>{
    if(closed || active || screen.error || screen.stopped || !screen.canPrefetch)return;
    const zoom=!screen.zoomReady(pages[page],3200);
    const next=zoom ? page : [page+1,page-1].find(i=>i>=0 && i<pages.length && !screen.resolved(pages[i]));
    if(next===undefined)return;
    timer=setTimeout(()=>{
      const run=async()=>{
        idle=undefined;if(closed)return;
        active=true;const signal=controller.signal;
        try {if(zoom)await screen.warmZoom(pages[next],3200,signal);else await screen.warm(pages[next],1600,signal);}
        catch(error){if(!closed && !isCancellation(error))screen.fail(error);}
        finally {active=false;schedule();}
      };
      if('requestIdleCallback' in window)idle=window.requestIdleCallback(deadline=>{idle=undefined;if(deadline.timeRemaining()<8){schedule();return;}void run();});
      else void run();
    },100);
  };
  const input=()=>{cancel();controller=new AbortController();schedule();};
  schedule();
  document.addEventListener('pointerdown',input,true);document.addEventListener('keydown',input,true);document.addEventListener('wheel',input,{capture:true,passive:true});
  return ()=>{closed=true;cancel();document.removeEventListener('pointerdown',input,true);document.removeEventListener('keydown',input,true);document.removeEventListener('wheel',input,true);};
}

import {isCancellation} from './cancellation';
import type { PrintScreen } from './print-screen';

/** One label-only page per idle boundary, after the first sharp sheet. Input
 * cancels queued work; a foreground operation never queues behind the mount. */
export function idlePrintNotices(screen: PrintScreen, total: number): () => void {
  let closed=false, active=false, idle:number|undefined, timer:ReturnType<typeof setTimeout>;
  let controller=new AbortController();
  const cancel=()=>{controller.abort();controller=new AbortController();clearTimeout(timer);if(idle!==undefined)window.cancelIdleCallback(idle);idle=undefined;};
  const schedule=()=>{
    cancel();
    if(closed || active || screen.noticesComplete(total))return;
    timer=setTimeout(()=>{
      if('requestIdleCallback' in window)idle=window.requestIdleCallback(deadline=>{idle=undefined;if(deadline.timeRemaining()<8){schedule();return;}void run();});
      else void run();
    },100);
  };
  const run=async()=>{
    if(closed || active)return;
    active=true;const signal=controller.signal;
    try {await screen.nextNotice(total,signal);}
    catch(error){if(!closed && !signal.aborted && !isCancellation(error)){screen.fail(error);return;}}
    finally {active=false;}
    schedule();
  };
  const input=()=>{cancel();schedule();};
  schedule();
  document.addEventListener('pointerdown',input,true);document.addEventListener('keydown',input,true);document.addEventListener('wheel',input,{capture:true,passive:true});
  return ()=>{closed=true;cancel();document.removeEventListener('pointerdown',input,true);document.removeEventListener('keydown',input,true);document.removeEventListener('wheel',input,true);};
}

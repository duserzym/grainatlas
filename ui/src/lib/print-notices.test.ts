import {it,expect,vi} from 'vitest';
import {idlePrintNotices} from './print-notices';
import type {PrintScreen} from './print-screen';
it('waits for idle, cancels queued checks on input and stops queuing on disposal',async()=>{
  vi.useFakeTimers();
  const doc=new EventTarget(),callbacks=new Map<number,(deadline:{timeRemaining:()=>number})=>void>();let next=0,done=0;
  vi.stubGlobal('document',doc);
  vi.stubGlobal('window',{requestIdleCallback:(fn:any)=>{callbacks.set(++next,fn);return next;},cancelIdleCallback:(id:number)=>callbacks.delete(id)});
  const screen={noticesComplete:(total:number)=>done>=total,nextNotice:vi.fn(async()=>{done++;}),fail:vi.fn()} as unknown as PrintScreen;
  try {
    const close=idlePrintNotices(screen,3);
    expect(screen.nextNotice).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);expect(callbacks.size).toBe(1);
    doc.dispatchEvent(new Event('pointerdown'));expect(callbacks.size).toBe(0);
    await vi.advanceTimersByTimeAsync(100);
    const [id,run]=callbacks.entries().next().value!;callbacks.delete(id);run({timeRemaining:()=>0});
    expect(screen.nextNotice).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    const [id2,run2]=callbacks.entries().next().value!;callbacks.delete(id2);run2({timeRemaining:()=>20});
    await Promise.resolve();await Promise.resolve();expect(screen.nextNotice).toHaveBeenCalledOnce();
    close();await vi.advanceTimersByTimeAsync(500);expect(callbacks.size).toBe(0);
    doc.dispatchEvent(new Event('keydown'));await vi.advanceTimersByTimeAsync(100);expect(callbacks.size).toBe(0);
  }finally{vi.unstubAllGlobals();vi.useRealTimers();}
});
it('makes a failed notice task visible and does not spin on the error',async()=>{
  vi.useFakeTimers();vi.stubGlobal('document',new EventTarget());vi.stubGlobal('window',{});
  const screen={noticesComplete:()=>false,nextNotice:vi.fn(async()=>{throw Error('Invented notice failure');}),fail:vi.fn()} as unknown as PrintScreen;
  try {
    const close=idlePrintNotices(screen,2);await vi.advanceTimersByTimeAsync(1000);
    expect(screen.nextNotice).toHaveBeenCalledOnce();expect(screen.fail).toHaveBeenCalledWith(expect.objectContaining({message:'Invented notice failure'}));close();
  }finally{vi.unstubAllGlobals();vi.useRealTimers();}
});
it('an active idle notice aborted by input swallows its late error and resumes without another input',async()=>{
 vi.useFakeTimers();const doc=new EventTarget();vi.stubGlobal('document',doc);vi.stubGlobal('window',{});
 let done=false;
 const screen={noticesComplete:()=>done,nextNotice:vi.fn().mockImplementationOnce((_total:number,signal:AbortSignal)=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('invalid: print job replaced; make sheets again'))))).mockImplementation(async()=>{done=true;}),fail:vi.fn()} as unknown as PrintScreen;
 const close=idlePrintNotices(screen,2);
 try{
  await vi.advanceTimersByTimeAsync(100);expect(screen.nextNotice).toHaveBeenCalledOnce();
  const signal=vi.mocked(screen.nextNotice).mock.calls[0][1]!;doc.dispatchEvent(new Event('pointerdown'));expect(signal.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(300);expect(screen.nextNotice).toHaveBeenCalledTimes(2);expect(screen.fail).not.toHaveBeenCalled();expect(done).toBe(true);
 }finally{close();vi.unstubAllGlobals();vi.useRealTimers();}
});

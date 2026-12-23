import {it,expect,vi} from 'vitest';
import {PrintAhead,PREPARED_PLAN_BUDGET} from './print-ahead';
import type {SheetPlan} from './core/types';
it('joins the exact running plan, cancels superseded work, and never publishes a late plan',async()=>{
  const ahead=new PrintAhead(),cancel=vi.fn();let finish!:(p:SheetPlan)=>void;
  const first=ahead.prepare('a',async install=>{install(cancel);return new Promise(resolve=>finish=resolve);});
  await Promise.resolve();expect(ahead.join('a')).toBe(first);
  const second=ahead.prepare('b',async()=>({id:'new'} as unknown as SheetPlan));
  expect(cancel).toHaveBeenCalledOnce();finish({id:'old'} as unknown as SheetPlan);
  expect(await first).toBeNull();expect(await second).toEqual({id:'new'});expect(await ahead.join('a')).toBeNull();ahead.clear();
});
it('bounds retained plan memory and permits retry after an idle failure',async()=>{
  const ahead=new PrintAhead();
  expect(await ahead.prepare('a',async()=>({text:'x'.repeat(PREPARED_PLAN_BUDGET)} as unknown as SheetPlan))).toBeNull();
  expect(await ahead.prepare('b',async()=>{throw Error('cancelled');})).toBeNull();
  expect(await ahead.prepare('b',async()=>({id:'retry'} as unknown as SheetPlan))).toEqual({id:'retry'});
});

it('joins first-page preparation once and transfers its resources to the foreground',async()=>{
  const {warmPrintOpening,takeWarmOpening,cancelWarmOpening}=await import('./print-ahead');
  const owner={},screen={release:vi.fn()},core={printTask:vi.fn()},result={job_id:17,pages:['invented']};
  let finish!:(value:any)=>void;
  const work=vi.fn(async()=>new Promise<any>(resolve=>finish=resolve));
  const first=warmPrintOpening(owner,'same',work);
  expect(warmPrintOpening(owner,'same',work)).toBe(first);
  await Promise.resolve();const joined=takeWarmOpening(owner,'same');cancelWarmOpening(owner);
  finish({screen,core,result});expect(await joined).toEqual({screen,core,result});
  expect(work).toHaveBeenCalledOnce();expect(screen.release).not.toHaveBeenCalled();expect(core.printTask).not.toHaveBeenCalled();
});
it('cancels late first-page publication and disposes an unclaimed cached page',async()=>{
  const {warmPrintOpening,cancelWarmOpening}=await import('./print-ahead');
  const owner={},screen={release:vi.fn()},core={printTask:vi.fn(async()=>new Uint8Array())},result={job_id:18,pages:['invented']};
  let finish!:(value:any)=>void;
  const late=warmPrintOpening(owner,'old',async()=>new Promise<any>(resolve=>finish=resolve));
  await Promise.resolve();cancelWarmOpening(owner);finish({screen,core,result});expect(await late).toBeNull();
  expect(screen.release).toHaveBeenCalledOnce();expect(core.printTask).toHaveBeenCalledWith(18,'cancel');
  await warmPrintOpening(owner,'new',async()=>({screen,core,result} as any));cancelWarmOpening(owner);
  expect(screen.release).toHaveBeenCalledTimes(2);
});
it('reports an idle acquisition failure and keeps cancellation quiet',async()=>{
  const {warmPrintOpening,cancelWarmOpening}=await import('./print-ahead');
  const owner={},failed=vi.fn();
  expect(await warmPrintOpening(owner,'failed',async()=>{throw Error('503 invented tile');},failed)).toBeNull();
  expect(failed).toHaveBeenCalledOnce();expect(String(failed.mock.calls[0][0])).toContain('503');
  const cancelled=warmPrintOpening(owner,'cancelled',async signal=>{await Promise.resolve();signal.throwIfAborted();throw Error('unreachable');},failed);
  cancelWarmOpening(owner);expect(await cancelled).toBeNull();expect(failed).toHaveBeenCalledOnce();
});
it('keeps an idle failure for the matching foreground opening, with an explicit successful retry',async()=>{
  const {warmPrintOpening,takeWarmOpening}=await import('./print-ahead');
  const owner={},error=new Error('503 invented crop');
  expect(await warmPrintOpening(owner,'same',async()=>{throw error;})).toBeNull();
  await expect(takeWarmOpening(owner,'other')).resolves.toBeNull();
  await expect(takeWarmOpening(owner,'same')).rejects.toThrow('503 invented crop');
  // The failure is consumed once by the foreground. Try again performs work.
  await expect(takeWarmOpening(owner,'same')).resolves.toBeNull();
  const ready={screen:{release:vi.fn()},core:{printTask:vi.fn()},result:{job_id:19,pages:['invented']}};
  const retry=vi.fn(async()=>ready as any);
  await warmPrintOpening(owner,'same',retry);
  await expect(takeWarmOpening(owner,'same')).resolves.toBe(ready);expect(retry).toHaveBeenCalledOnce();
});

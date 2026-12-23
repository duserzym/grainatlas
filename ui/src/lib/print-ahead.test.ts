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

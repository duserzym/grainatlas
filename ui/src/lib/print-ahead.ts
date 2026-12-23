import type {Core} from './core/core';
import type {Grain,Project,SheetParams,SheetPlan,ToneParams} from './core/types';
import {revision} from './print-cache';
export const PREPARED_PLAN_BUDGET=8*1024*1024;
export function preparationKey(project:Project,params:SheetParams,grains:Record<string,Grain[]>,tone:Record<string,ToneParams>) {
  const {printed:_printed,...p}=params;
  return JSON.stringify([project.uuid,project.areas,project.sample_metadata,project.print_items,project.print_sheets,project.image_edits,
    p,tone,Object.keys(grains).sort().map(id=>[id,revision(grains[id])]),project.grainatlas_ui]);
}
/** One isolated planning worker; terminate stale work rather than queue it on
 * the interactive session. Retain only a bounded plan, never frames or pixels. */
export class PrintAhead {
  private entry:{key:string;promise:Promise<SheetPlan|null>;cancel:()=>void}|null=null;
  prepare(key:string,work:(install:(cancel:()=>void)=>void)=>Promise<SheetPlan>):Promise<SheetPlan|null> {
    if(this.entry?.key===key)return this.entry.promise;
    this.clear();
    const entry={key,cancel:()=>{},promise:Promise.resolve<SheetPlan|null>(null)};
    this.entry=entry;
    entry.promise=Promise.resolve().then(()=>work(cancel=>{entry.cancel=cancel;if(this.entry!==entry)cancel();})).then(plan=>{
      if(this.entry!==entry)return null;
      if(JSON.stringify(plan).length*2>PREPARED_PLAN_BUDGET){this.entry=null;return null;}
      return plan;
    }).catch(()=>{if(this.entry===entry)this.entry=null;return null;});
    return entry.promise;
  }
  join(key:string) {return this.entry?.key===key ? this.entry.promise : Promise.resolve(null);}
  matches(key:string) {return this.entry?.key===key;}
  clear() {const old=this.entry;this.entry=null;old?.cancel();}
}
const preparing=new WeakMap<object,PrintAhead>();
export function printAhead(owner:object) {let v=preparing.get(owner);if(!v){v=new PrintAhead();preparing.set(owner,v);}return v;}
export async function prepareIsolatedPrint(create:()=>Promise<Core>,project:Project,params:SheetParams,grains:Record<string,Grain[]>,tone:Record<string,ToneParams>,install:(cancel:()=>void)=>void) {
  const core=await create();install(()=>void core.dispose());
  try {await core.blank('print planning');await core.loadProject(JSON.stringify(project));return (await core.printSheets(params,grains,tone)).plan;}
  finally {await core.dispose();}
}

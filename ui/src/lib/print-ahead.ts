import type {Core} from './core/core';
import type {Grain,Project,SheetParams,SheetPlan,ToneParams} from './core/types';
import {revision,printKey} from './print-cache';
export const PREPARED_PLAN_BUDGET=8*1024*1024;
export function preparationKey(project:Project,params:SheetParams,grains:Record<string,Grain[]>,tone:Record<string,ToneParams>) {
  const {printed:_printed,...p}=params;
  return printKey([project.uuid,project.package,project.areas,project.sample_metadata,project.print_items,project.print_sheets,project.image_edits,
    p,tone,Object.keys(grains).sort().map(id=>[id,revision(grains[id])]),project.grainatlas_ui]);
}
/** One isolated planning worker; terminate stale work rather than queue it on
 * the interactive session. Retain only a bounded plan, never frames or pixels. */
export class PrintAhead {
  error:unknown=null;
  private entry:{key:string;promise:Promise<SheetPlan|null>;cancel:()=>void}|null=null;
  prepare(key:string,work:(install:(cancel:()=>void)=>void)=>Promise<SheetPlan>):Promise<SheetPlan|null> {
    if(this.entry?.key===key)return this.entry.promise;
    this.clear();this.error=null;
    const entry={key,cancel:()=>{},promise:Promise.resolve<SheetPlan|null>(null)};
    this.entry=entry;
    entry.promise=Promise.resolve().then(()=>work(cancel=>{entry.cancel=cancel;if(this.entry!==entry)cancel();})).then(plan=>{
      if(this.entry!==entry)return null;
      if(JSON.stringify(plan).length*2>PREPARED_PLAN_BUDGET){this.entry=null;return null;}
      return plan;
    }).catch(error=>{if(this.entry===entry){this.entry=null;this.error=error;}return null;});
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
  try {await core.blank('print planning');await core.loadProject(JSON.stringify(project));return (await core.printSheets(params,grains,tone,undefined,0)).plan;}
  finally {await core.dispose();}
}

export interface PreparedOpening {
  core:Core;
  base:SheetPlan;
  result:import('./core/types').SheetResult;
  screen:import('./print-screen').PrintScreen;
}
interface Warming {key:string;promise:Promise<PreparedOpening|null>;controller:AbortController;claimed:boolean;value?:PreparedOpening}
const warming=new WeakMap<object,Warming>();
const failedOpenings=new WeakMap<object,{key:string;error:unknown}>();
function releaseOpening(value:PreparedOpening) {value.screen.release();void value.core.printTask(value.result.job_id!,'cancel').catch(()=>{});}
/** Plan, first-page tiles and decoded page belong to one joinable ticket. */
export function warmPrintOpening(owner:object,key:string,work:(signal:AbortSignal)=>Promise<PreparedOpening>,failed?:(error:unknown)=>void):Promise<PreparedOpening|null> {
  const previous=warming.get(owner);if(previous?.key===key)return previous.promise;
  cancelWarmOpening(owner);
  failedOpenings.delete(owner);
  const ticket:Warming={key,controller:new AbortController(),claimed:false,promise:Promise.resolve(null)};
  warming.set(owner,ticket);
  ticket.promise=Promise.resolve().then(()=>work(ticket.controller.signal)).then(value=>{
    if(ticket.controller.signal.aborted || warming.get(owner)!==ticket){releaseOpening(value);return null;}
    if(value.result.pages.reduce((n,svg)=>n+svg.length*2,0)>PREPARED_PLAN_BUDGET){releaseOpening(value);warming.delete(owner);return null;}
    ticket.value=value;return value;
  }).catch(error=>{if(warming.get(owner)===ticket){warming.delete(owner);if(!ticket.controller.signal.aborted){failedOpenings.set(owner,{key,error});failed?.(error);}}return null;});
  return ticket.promise;
}
export async function takeWarmOpening(owner:object,key:string):Promise<PreparedOpening|null> {
  const failure=()=>{const failed=failedOpenings.get(owner);if(failed?.key===key){failedOpenings.delete(owner);throw failed.error;}return null;};
  const ticket=warming.get(owner);if(ticket?.key!==key)return failure();
  ticket.claimed=true;
  const value=await ticket.promise;
  if(warming.get(owner)===ticket)warming.delete(owner);
  return value ?? failure();
}
export function cancelWarmOpening(owner:object,force=false) {
  const ticket=warming.get(owner);if(!ticket || ticket.claimed && !force)return;
  warming.delete(owner);ticket.controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));
  if(ticket.value)releaseOpening(ticket.value);
}
export function warmOpeningMatches(owner:object,key:string) {return warming.get(owner)?.key===key;}

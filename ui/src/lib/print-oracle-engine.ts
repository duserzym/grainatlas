// Only reachable from the VITE_FREEZE_ROWS test build or Node test harnesses.
import type {Project,SheetPlan,Grain,ToneParams,ItemPage} from './core/types';
import {readPrintEdits} from './strip-edit';
import {separatePage} from './page-items/adapter';
export interface PrintOracleInput {project:Project;plan:SheetPlan;grains:Record<string,Grain[]>;tone:Record<string,ToneParams>;page:number}
export interface PrintOraclePage {svg:string;items?:ItemPage;page:number}
export function freshPrintPage(wasm:typeof import('./core/pkg/grainatlas.js'),input:PrintOracleInput):PrintOraclePage {
 const session=new wasm.Session('Invented page verification');
 try{
  // A settings dialog can hold un-applied project metadata. Verify the
  // current accepted plan, including its own metadata/design snapshot.
  // Grains arrive separately; avoid encoding/loading duplicate UI polygons.
  const {grains:_grains,...ui}=(input.project.grainatlas_ui??{}) as Record<string,unknown>;
  const project={...input.project,grainatlas_ui:ui};
  session.load_project(JSON.stringify({...project,sample_metadata:input.plan.meta.sample_metadata,print_items:input.plan.params.print_items}));
  // Reopen the saved project: derive a fresh automatic cut, then replay the
  // versioned recipe once. The displayed plan supplies accepted presentation
  // settings only; its materialised strips must never become engine inputs.
  const grains=JSON.stringify(input.grains),tone=JSON.stringify(input.tone);
  const stored=readPrintEdits(project.print_sheets);
  const automatic=stored?.base_plan ?? JSON.parse(session.print_sheets_lazy(JSON.stringify(input.plan.params),grains,tone,'',input.page)).plan;
  const base={...automatic,params:input.plan.params,print_spots:input.plan.print_spots,print_labels:input.plan.print_labels};
  const result=JSON.parse(session.print_plan_lazy(JSON.stringify(base),JSON.stringify(stored ?? []),grains,tone,input.page));
  if(result.dropped?.length)throw Error(`Fresh page verification dropped edits: ${result.dropped.map((d:{index:number;reason:string})=>`${d.index+1}: ${d.reason}`).join('; ')}`);
  const value=JSON.parse(new TextDecoder().decode(session.print_task(result.job_id,'screen',input.page)));
  // Reopening paints the measured item layer above its background. Preserve
  // that actual screen order (including the unplaced notice), without sorting
  // primitives or weakening comparisons outside Arrange.
  const layers=value.items ? separatePage(value.svg,value.items) : null;
  return {svg:layers?.separated ? layers.background+layers.overlay : value.svg,items:value.items,page:input.page};
 }finally{session.free();}
}

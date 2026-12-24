// Only reachable from the VITE_FREEZE_ROWS test build or Node test harnesses.
import type {Project,SheetPlan,Grain,ToneParams,ItemPage} from './core/types';
import {readPrintEdits} from './strip-edit';
import {spotDisplay,readLabelOptions} from './print-labels';
import {separatePage} from './page-items/adapter';
export interface PrintOracleInput {project:Project;automaticPlan:SheetPlan;style:'sheets'|'spots';grains:Record<string,Grain[]>;tone:Record<string,ToneParams>;page:number}
export interface PrintOraclePage {svg:string;items?:ItemPage;page:number;pageAreas:string[][]}
export function freshPrintPage(wasm:typeof import('./core/pkg/grainatlas.js'),input:PrintOracleInput):PrintOraclePage {
 const session=new wasm.Session('Invented page verification');
 try{
  // Verify the accepted unedited cut, including its params/meta/design.
  // A metadata refresh deliberately retains its original piece positions.
  const automatic=input.automaticPlan;
  if(automatic.edit_summary)throw Error('Page verification requires the accepted automatic plan');
  const {grains:_grains,...ui}=(input.project.grainatlas_ui??{}) as Record<string,unknown>;
  const project={...input.project,grainatlas_ui:ui};
  session.load_project(JSON.stringify({...project,sample_metadata:automatic.meta.sample_metadata,print_items:automatic.params.print_items}));
  const grains=JSON.stringify(input.grains),tone=JSON.stringify(input.tone);
  const stored=readPrintEdits(project.print_sheets);
  const base=spotDisplay(automatic,input.style==='spots' || !!automatic.params.template && automatic.params.spots!=='none',
    ui.spots as import('./core/types').Spot[] ?? [],readLabelOptions(ui));
  base.params={...base.params};
  if(input.style==='spots') {delete base.params.template;delete base.params.print_items;base.params.planner_version=2;base.params.grain_labels=true;}
  const result=JSON.parse(session.print_plan_lazy(JSON.stringify(base),JSON.stringify(stored ?? []),grains,tone,input.page));
  if(result.dropped?.length)throw Error(`Fresh page verification dropped edits: ${result.dropped.map((d:{index:number;reason:string})=>`${d.index+1}: ${d.reason}`).join('; ')}`);
  const value=JSON.parse(new TextDecoder().decode(session.print_task(result.job_id,'screen',input.page)));
  // Reopening paints the measured item layer above its background. Preserve
  // that actual screen order (including the unplaced notice), without sorting
  // primitives or weakening comparisons outside Arrange.
  const layers=value.items ? separatePage(value.svg,value.items) : null;
  return {svg:layers?.separated ? layers.background+layers.overlay : value.svg,items:value.items,page:input.page,pageAreas:result.plan.sheet_bodies.map((_:unknown,page:number)=>[...new Set<string>(result.plan.strips.filter((s:{sheet:number;hidden?:boolean})=>s.sheet===page && !s.hidden).map((s:{area:string})=>s.area))])};
 }finally{session.free();}
}

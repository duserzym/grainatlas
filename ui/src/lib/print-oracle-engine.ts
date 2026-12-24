// Only reachable from the VITE_FREEZE_ROWS test build or Node test harnesses.
import type {Project,SheetParams,SheetPlan,Grain,ToneParams,ItemPage} from './core/types';
import {readPrintEdits} from './strip-edit';
import {readItems} from './page-items/model';
import {printKey} from './print-cache';
import {presentedPrintEdits,presentedPrintPlan} from './print-presentation';
import {readLabelOptions} from './print-labels';
import {separatePage} from './page-items/adapter';
export interface PrintOracleInput {project:Project;automaticPlan:SheetPlan;shownPlan?:SheetPlan;controls?:SheetParams;style:'sheets'|'spots';grains:Record<string,Grain[]>;tone:Record<string,ToneParams>;page:number;expectedDropped?:import('./core/types').DroppedEdit[]}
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
  // Text, line and style edits change only the project's page design; the
  // accepted cut keeps the design it was planned with. The page shows the former.
  const design=input.project.print_items ?? automatic.params.print_items;
  session.load_project(JSON.stringify({...project,sample_metadata:input.project.sample_metadata,print_items:design}));
  const grains=JSON.stringify(input.grains),tone=JSON.stringify(input.tone);
  const stored=readPrintEdits(project.print_sheets);
  const controls=input.controls ?? automatic.params;
  // Independently read the controls/project, never trust automaticPlan as the
  // specification of what is requested. This catches a corrupted accepted cut.
  if(input.shownPlan) {
    const design=readItems(input.project.print_items),shown=input.shownPlan.params;
    const template=input.style==='spots'?undefined:design?.template ?? controls.template;
    const version=input.style==='spots'?2:design?3:controls.planner_version ?? 0;
    const items=input.project.print_items ?? controls.print_items;
    if((shown.planner_version??0)!==version || shown.template!==template || printKey(shown.print_items)!==printKey(items))
      throw Error(`Shown print plan does not match the requested planner version, template or page design: ${JSON.stringify({style:input.style,version:shown.planner_version,wantedVersion:version,template:shown.template,wantedTemplate:template,designMatches:printKey(shown.print_items)===printKey(items)})}`);
  }
  const base=presentedPrintPlan(automatic,controls,input.style,design,
    ui.spots as import('./core/types').Spot[] ?? [],readLabelOptions(ui),input.project.sample_metadata ?? {});
  const result=JSON.parse(session.print_plan_lazy(JSON.stringify(base),JSON.stringify(presentedPrintEdits(base,stored ?? [],input.project.print_items)),grains,tone,input.page));
  if(input.expectedDropped && printKey(result.dropped??[])!==printKey(input.expectedDropped))throw Error('Fresh page verification disagrees about dropped edits');
  if(result.dropped?.length && !input.expectedDropped)throw Error(`Fresh page verification dropped edits: ${result.dropped.map((d:{index:number;reason:string})=>`${d.index+1}: ${d.reason}`).join('; ')}`);
  const value=JSON.parse(new TextDecoder().decode(session.print_task(result.job_id,'screen',input.page)));
  // Reopening paints the measured item layer above its background. Preserve
  // that actual screen order (including the unplaced notice), without sorting
  // primitives or weakening comparisons outside Arrange.
  const layers=value.items ? separatePage(value.svg,value.items) : null;
  return {svg:layers?.separated ? layers.background+layers.overlay : value.svg,items:value.items,page:input.page,pageAreas:result.plan.sheet_bodies.map((_:unknown,page:number)=>[...new Set<string>(result.plan.strips.filter((s:{sheet:number;hidden?:boolean})=>s.sheet===page && !s.hidden).map((s:{area:string})=>s.area))])};
 }finally{session.free();}
}

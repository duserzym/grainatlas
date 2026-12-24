import type {Project,SheetParams,SheetPlan,Spot,SpotLabelOptions} from './core/types';
import {readItems} from './page-items/model';
import {spotDisplay} from './print-labels';
import {printKey} from './print-cache';

/** Presentation owns these fields; the accepted cutting recipe never does. */
export function printPresentationParams(sheet:SheetParams,style:string,design:Project['print_items']):SheetParams {
  const items=readItems(design);
  const params={...sheet,print_items:design === undefined ? sheet.print_items : design,...(items?{template:items.template,planner_version:3}:{})};
  if(style==='spots') {
    delete params.template;
    params.planner_version=2;params.grain_labels=true;
  }
  return params;
}
export function presentedPrintPlan(accepted:SheetPlan,sheet:SheetParams,style:string,design:Project['print_items'],spots:Spot[],labels:SpotLabelOptions,details=accepted.meta.sample_metadata):SheetPlan {
  const requested=printPresentationParams(sheet,style,design);
  const params={...accepted.params,template:requested.template,planner_version:requested.planner_version,
    print_items:requested.print_items,spots:requested.spots,spot_names:requested.spot_names,grain_labels:requested.grain_labels};
  const plan=spotDisplay({...accepted,params,meta:{...accepted.meta,sample_metadata:details}},style==='spots' || !!params.template && params.spots!=='none',spots,labels);
  if(style==='spots')delete plan.params.template;
  return plan;
}
/** A v2 spots cut has different page budgets and cannot stand in for sheets. */
export function printCutMatches(plan:SheetPlan,sheet:SheetParams,design:Project['print_items']):boolean {
  const wanted=printPresentationParams(sheet,'sheets',design);
  return plan.params.template===wanted.template && (plan.params.planner_version??0)===(wanted.planner_version??0);
}
export function printPresentationReason(plan:SheetPlan,sheet:SheetParams,style:string,design:Project['print_items']):string {
  const wanted=printPresentationParams(sheet,style,design),actual=plan.params;
  if(actual.template!==wanted.template || (actual.planner_version??0)!==(wanted.planner_version??0) || printKey(actual.print_items)!==printKey(wanted.print_items ?? design))
    return 'Page design does not match the controls; make print sheets again';
  if((actual.spots??'placed')!==(wanted.spots??'placed') || (actual.spot_names??'full')!==(wanted.spot_names??'full') || (actual.grain_labels??true)!==(wanted.grain_labels??true))
    return 'Spot display does not match the controls; make print sheets again';
  return '';
}

/** V3 recipes own a cutting snapshot too. Rebind only its presentation for
 * this request; never rewrite the saved recipe or its paper geometry. */
export function presentedPrintEdits<T extends import('./core/types').PrintEdits | import('./core/types').StripEdit[]>(plan:SheetPlan,input:T,design:Project['print_items']):T {
  if(Array.isArray(input))return input;
  const {template,planner_version,spots,spot_names,grain_labels}=plan.params;
  const display={template,planner_version,spots,spot_names,grain_labels,print_items:plan.params.print_items ?? design};
  const params={...input.params,...display};
  if(!input.base_plan)return {...input,params};
  const base_plan={...input.base_plan,meta:plan.meta,print_spots:plan.print_spots,print_labels:plan.print_labels,
    params:{...input.base_plan.params,...display}};
  return {...input,params,base_plan};
}

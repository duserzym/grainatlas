import type {Grain,Project,SheetParams,ToneParams} from './core/types';
import {printKey,revision} from './print-cache';

/** Provenance of an automatic cut, independent of its displayed frame and
 * saved edit recipe. Keep the whole parameter/design/meta records: item text,
 * styles and sizes can change the measured header/body used by the planner.
 * Ownership is derived from these ordered area records and immutable grains.
 * Pixels themselves are not read by plan_sheets or items::reflow. */
export function printPlanningKey(project:Project|null,params:SheetParams,grains:Record<string,Grain[]>,tone:Record<string,ToneParams>,source?:unknown):string {
  const {printed:_clock,...planning}=params;
  const ui=project?.grainatlas_ui as {spots?:object;print_label_pins?:unknown;print_label_size_mm?:unknown}|undefined;
  return printKey([source,project?.uuid,project?.package,project?.sample_metadata,project?.areas,
    project?.image_edits,project?.print_items,planning,tone,
    revision(ui?.spots),ui?.print_label_pins,ui?.print_label_size_mm,
    Object.keys(grains).sort().map(id=>[id,revision(grains[id])])]);
}

import {printUiWork} from './print-timings.ts';
import type { Project, Spot, SpotLabelOptions } from './core/types';

/** loadProject stores UI metadata but print grains are passed separately.
 * Omit before snapshot/stringify so saved polygons never cross this path. */
export function printProject(project: Project, spots: Spot[], labels: SpotLabelOptions) {
  const {grains: _grains, ...ui} = (project.grainatlas_ui ?? {}) as Record<string,unknown>;
  return {...project,grainatlas_ui:{...ui,spots,print_label_pins:labels.pins,print_label_size_mm:labels.size_mm}};
}

/** Omit outlines before snapshotting; count the actual transport text. */
export function printProjectJson(project:Project,spots:Spot[],labels:SpotLabelOptions,snapshot:(value:ReturnType<typeof printProject>)=>unknown) {
  const value=JSON.stringify(snapshot(printProject(project,spots,labels)));
  printUiWork.projectEncodes++;printUiWork.projectCharacters+=value.length;
  return value;
}

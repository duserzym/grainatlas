import type { Project } from './core/types';
/** Export::begin parses Project then uses area recipes and options only. The
 * extension's dense UI geometry does not contribute to any plan field. Keep
 * the full project for the actual save/export and its metadata. */
export function mosaicPlanProject(project: Project): Project {
  const { grainatlas_ui: _ui, ...plan } = project;
  return plan;
}

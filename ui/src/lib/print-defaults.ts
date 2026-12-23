import type {Project,SheetParams} from './core/types';
import {readPrintEdits} from './strip-edit';
import {readItems} from './page-items/model';
/** Shared by the panel and pixel-free idle planning. */
export function defaultPrintSheet(project:Project|null):SheetParams {
  const savedPrint=readPrintEdits(project?.print_sheets),design=readItems(project?.print_items);
  return {
    ...(design ? {template:design.template} : !savedPrint ? {template:'strip' as const} : {}),
    header:savedPrint?.params.header ?? (savedPrint?.edits.length ? 'full':'compact'),
    orientation:savedPrint ? (savedPrint.params.orientation ?? (savedPrint.params.landscape ? 'landscape':'portrait')):'landscape',
    writing_gap_mm:9,largest_grain_mm:60,repeat_context:false,grain_labels:!!savedPrint && !savedPrint.params.template,
    spots:savedPrint && !savedPrint.params.template ? 'none':'placed',spot_names:'full',paper:'tabloid',landscape:true,
    packing:'lines',organize:'mount',margin_mm:8,um_per_mm:'auto',pad_um:22,gap_break_um:420,context_um:0,
    min_group:3,min_cluster_grains:5,overlap_um:0,min_grain_um:35,max_grain_um:0,spot_sizes_um:[15,20,25,30,35,50],
    enhance:{denoise:false,denoise_h:0.7,sharpen:false,sharpen_radius:1.6,sharpen_amount:0.55,strip:false,strip_grey:22,strip_margin_um:6},
    title:'',lab:'',project:'',registration_file:'',printed:'',...savedPrint?.params,
    ...(project?.print_items!==undefined?{print_items:project.print_items}:{}),
    planner_version:savedPrint ? (savedPrint.params.planner_version ?? 0):3,
  };
}
export function printFileParams(p:SheetParams,name:string,path?:string):SheetParams {
  const file=path?.split(/[/\\]/).pop() ?? `${name}.grainatlas`,stem=file.replace(/\.grainatlas$/i,'');
  return {...p,project:file,registration_file:`${stem.toLowerCase()===name.toLowerCase()?stem:name}_print_registration.json`};
}

<script lang="ts">
  import {untrack} from 'svelte';
  import {current} from '../lib/store.svelte';
  import {printAhead,preparationKey,prepareIsolatedPrint} from '../lib/print-ahead';
  import {defaultPrintSheet,printFileParams} from '../lib/print-defaults';
  import {printProject} from '../lib/print-project';
  $effect(()=>{
    const state=current(),owner=printAhead(state),screen=state.screen;
    if(screen==='layout')return; // The opening screen can join the existing run.
    if(!state.project || state.readOnly || state.loadingProject || state.busy) {owner.clear();return;}
    const project=printProject(state.project,state.spots,state.printLabels);
    const grains=state.grains,tone=state.tone;
    const params=printFileParams(defaultPrintSheet(state.project),state.pkg?.name ?? state.project.package.name ?? 'grainatlas',state.projectPath?.path);
    const key=preparationKey(project,params,grains,tone);
    if(!state.project.areas.some(a=>grains[a.id]?.some(g=>!g.artifact)) || state.project.areas.some(a=>grains[a.id]?.some(g=>!g.artifact) && !a.mosaic)) {owner.clear();return;}
    if(owner.matches(key))return;
    owner.clear();
    // No timeout: input takes priority even if an old CPU stays continuously busy.
    const start=()=>untrack(()=>void owner.prepare(key,async install=>{
      const {WasmCore}=await import('../lib/core/wasm');
      return prepareIsolatedPrint(async()=>new WasmCore(),$state.snapshot(project),$state.snapshot(params),$state.snapshot(grains),$state.snapshot(tone),install);
    }));
    const idle='requestIdleCallback' in window ? window.requestIdleCallback(start) : globalThis.setTimeout(start,250);
    return ()=>{if('requestIdleCallback' in window)window.cancelIdleCallback(idle);else globalThis.clearTimeout(idle);};
  });
</script>

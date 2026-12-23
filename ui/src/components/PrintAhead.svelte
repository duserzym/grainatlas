<script lang="ts">
  import {untrack} from 'svelte';
  import {current} from '../lib/store.svelte';
  import {printAhead,preparationKey,prepareIsolatedPrint,warmPrintOpening,cancelWarmOpening,warmOpeningMatches} from '../lib/print-ahead';
  import {defaultPrintSheet,printFileParams} from '../lib/print-defaults';
  import {printProject} from '../lib/print-project';
  import {PrintScreen} from '../lib/print-screen';
  import {publishedPrintTones,preparePublishedPrintTones,printScreenIdentities} from '../lib/published-print';
  import {printScreenSource} from '../lib/print-crops';
  import {spotDisplay} from '../lib/print-labels';
  import {loadRemainingPublished} from '../lib/published-pixels';
  import {readPrintEdits} from '../lib/strip-edit';
  $effect(()=>{
    const state=current(),owner=printAhead(state),screen=state.screen;
    if(screen==='layout')return; // Foreground claims the existing ticket.
    if(screen!=='canvas' || !state.project || state.readOnly || state.loadingProject || state.busy) {owner.clear();cancelWarmOpening(state);return;}
    const project=printProject(state.project,state.spots,state.printLabels);
    const grains=state.grains,tone=publishedPrintTones(state);
    const params=printFileParams(defaultPrintSheet(state.project),state.pkg?.name ?? state.project.package.name ?? 'grainatlas',state.projectPath?.path);
    const key=preparationKey(project,params,grains,tone);
    if(!state.project.areas.some(a=>grains[a.id]?.some(g=>!g.artifact)) || state.project.areas.some(a=>grains[a.id]?.some(g=>!g.artifact) && !a.mosaic)) {owner.clear();cancelWarmOpening(state);return;}
    if(warmOpeningMatches(state,key))return;
    owner.clear();cancelWarmOpening(state);
    let idle:number|undefined,timer:ReturnType<typeof setTimeout>|undefined,remainingTimer:ReturnType<typeof setTimeout>|undefined;
    let remainder=new AbortController();
    const stopRemainder=()=>{clearTimeout(remainingTimer);remainder.abort();};
    const start=()=>untrack(()=>void warmPrintOpening(state,key,async signal=>{
      signal.throwIfAborted();
      await preparePublishedPrintTones(state,signal);
      const preparedTone=publishedPrintTones(state);
      const stop=()=>owner.clear();signal.addEventListener('abort',stop,{once:true});
      try {
        const {WasmCore}=await import('../lib/core/wasm');
        const plan=await owner.prepare(key,install=>prepareIsolatedPrint(async()=>new WasmCore(),$state.snapshot(project),$state.snapshot(params),grains,$state.snapshot(preparedTone),install));
        signal.throwIfAborted();if(!plan)throw owner.error ?? new Error('The print plan exceeds the idle preparation memory limit.');
        const core=await state.core;
        await core.loadProject(JSON.stringify($state.snapshot(project)));signal.throwIfAborted();
        const meta=await core.sheetMeta();
        const p={...$state.snapshot(params),printed:new Date().toISOString().slice(0,16).replace('T',' ')+' UTC'};
        const base=spotDisplay({...plan,meta,params:p},!!p.template && p.spots!=='none',$state.snapshot(state.spots),$state.snapshot(state.printLabels));
        const result=await core.printPlanRender(base,readPrintEdits(state.project?.print_sheets) ?? [],grains,$state.snapshot(preparedTone));
        if(signal.aborted){if(result.job_id)await core.printTask(result.job_id,'cancel');signal.throwIfAborted();}
        const preview=new PrintScreen(core,result.job_id!,()=>{},result,printScreenIdentities(state),undefined,printScreenSource(state));
        const cancel=()=>preview.release();signal.addEventListener('abort',cancel,{once:true});
        try {
          if(result.pages[0])await preview.complete(result.pages[0]);
          signal.throwIfAborted();
          // Full-area assembly follows the finished first page. It is disposable
          // idle work: foreground input and a tab/screen switch stop it.
          const rest=remainder;
          remainingTimer=setTimeout(()=>{
            if(rest.signal.aborted || current()!==state || state.screen!=='canvas')return;
            void loadRemainingPublished(state,()=>result.plan.strips.filter(s=>s.sheet===0).map(s=>s.area),rest.signal).catch(error=>{
              if(!rest.signal.aborted)state.error=String(error);
              else if(state.pixelsLoad?.error==='Stopped.')state.pixelsLoad=null;
            });
          },100);
          return {core,base,result,screen:preview};
        } catch(error) {preview.release();if(result.job_id)void core.printTask(result.job_id,'cancel').catch(()=>{});throw error;}
        finally {signal.removeEventListener('abort',cancel);}
      } finally {signal.removeEventListener('abort',stop);owner.clear();}
    },error=>{state.error=`Print preview preparation failed: ${error instanceof Error ? error.message : String(error)}`;}));
    const schedule=()=>{if('requestIdleCallback' in window)idle=window.requestIdleCallback(start);else timer=setTimeout(start,250);};
    schedule();
    // A Print Layout click joins. Other real input cancels immediately, then
    // restarts only when the UI has idle time again with its latest inputs.
    const input=(event:Event)=>{
      const target=event.target as Element|null;
      if(target?.closest('nav[aria-label="Screens"] button')?.textContent?.trim()==='Print Layout')return;
      owner.clear();cancelWarmOpening(state);stopRemainder();remainder=new AbortController();
      if(idle!==undefined)window.cancelIdleCallback(idle);clearTimeout(timer);
      timer=setTimeout(schedule,250);
    };
    const close=()=>{owner.clear();cancelWarmOpening(state,true);stopRemainder();};
    window.addEventListener('pagehide',close);
    document.addEventListener('pointerdown',input,true);document.addEventListener('keydown',input,true);
    document.addEventListener('wheel',input,{capture:true,passive:true});
    return ()=>{
      stopRemainder();
      if(idle!==undefined)window.cancelIdleCallback(idle);clearTimeout(timer);
      window.removeEventListener('pagehide',close);
      document.removeEventListener('pointerdown',input,true);document.removeEventListener('keydown',input,true);
      document.removeEventListener('wheel',input,true);
      // Reading live state in cleanup preserves the ticket on a Layout click.
      if(state.screen!=='layout'){owner.clear();cancelWarmOpening(state);}
    };
  });
</script>

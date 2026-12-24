<script lang="ts">
  import {printCache} from '../lib/print-cache';
  import {onDestroy,untrack} from 'svelte';
  import {current} from '../lib/store.svelte';
  import {printAhead,preparationKey,warmPrintOpening,cancelWarmOpening,warmOpeningMatches} from '../lib/print-ahead';
  import {defaultPrintSheet,printFileParams} from '../lib/print-defaults';
  import {printProject,printProjectJson} from '../lib/print-project';
  import {PrintScreen} from '../lib/print-screen';
  import {publishedPrintTones,preparePublishedPrintTones,printScreenIdentities} from '../lib/published-print';
  import {printScreenSource} from '../lib/print-crops';
  import {printPresentationParams,presentedPrintEdits,presentedPrintPlan} from '../lib/print-presentation';
  import {loadRemainingPublished} from '../lib/published-pixels';
  import {readPrintEdits} from '../lib/strip-edit';
  // Pixel warming has its own lifecycle: a warm preview and an empty grain list
  // must not prevent remaining areas from resuming after the last input.
  $effect(()=>{
    const state=current();state.remote?.atlas;state.readOnly;state.loadingProject;state.busy;
    if(state.screen!=='canvas' || !state.remote || state.readOnly || state.loadingProject || state.busy)return;
    let controller=new AbortController(),timer:ReturnType<typeof setTimeout>,idle:number|undefined;
    const run=()=>{const signal=controller.signal;if(signal.aborted || current()!==state)return;void loadRemainingPublished(state,()=>state.areaId?[state.areaId]:[],signal).catch(error=>{
      // The loader retains the per-area error and Retry action. Idle work must
      // not raise an unrelated app-wide error over the current screen.
      if(signal.aborted && state.pixelsLoad?.error==='Stopped.')state.pixelsLoad=null;
    });};
    const schedule=()=>{timer=setTimeout(()=>{if('requestIdleCallback' in window)idle=window.requestIdleCallback(run);else run();},500);};
    const stop=()=>{clearTimeout(timer);if(idle!==undefined)window.cancelIdleCallback(idle);controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));};
    const input=()=>{stop();controller=new AbortController();schedule();};
    schedule();
    document.addEventListener('pointerdown',input,true);document.addEventListener('keydown',input,true);
    document.addEventListener('wheel',input,{capture:true,passive:true});window.addEventListener('pagehide',stop);
    return ()=>{stop();document.removeEventListener('pointerdown',input,true);document.removeEventListener('keydown',input,true);document.removeEventListener('wheel',input,true);window.removeEventListener('pagehide',stop);};
  });
  let prepared:ReturnType<typeof current>|null=null; // plain on purpose: never a dependency
  onDestroy(()=>{if(prepared){printAhead(prepared).clear();cancelWarmOpening(prepared,true);}});
  $effect(()=>{
    const state=current(),owner=printAhead(state),screen=state.screen;
    // A cleanup sees the values from before the change, so it would throw the
    // ticket away on the very click that claims it. Decide here instead.
    if(prepared && prepared!==state){printAhead(prepared).clear();cancelWarmOpening(prepared,true);}
    prepared=state;
    if(screen==='layout' && state.project && !state.readOnly && !state.loadingProject)return; // Foreground claims the existing ticket.
    if(screen!=='canvas' || !state.project || state.readOnly || state.loadingProject || state.busy) {owner.clear();cancelWarmOpening(state,true);return;}
    // Layout validates this retained result when it is mounted again. Do not
    // start a duplicate engine job during a short visit to Canvas.
    if(printCache.has(String(state.id)))return;
    const project=printProject(state.project,state.spots,state.printLabels);
    const grains=state.grains,tone=publishedPrintTones(state);
    const params=printFileParams(printPresentationParams(defaultPrintSheet(state.project),'sheets',state.project.print_items),state.pkg?.name ?? state.project.package.name ?? 'grainatlas',state.projectPath?.path);
    const key=preparationKey(project,params,grains,tone);
    if(!state.project.areas.some(a=>grains[a.id]?.some(g=>!g.artifact)) || state.project.areas.some(a=>grains[a.id]?.some(g=>!g.artifact) && !a.mosaic)) {owner.clear();cancelWarmOpening(state);return;}
    if(warmOpeningMatches(state,key))return;
    owner.clear();cancelWarmOpening(state);
    let idle:number|undefined,timer:ReturnType<typeof setTimeout>|undefined;
    const start=()=>untrack(()=>void warmPrintOpening(state,key,async signal=>{
      signal.throwIfAborted();
      await preparePublishedPrintTones(state,signal);
      const preparedTone=publishedPrintTones(state);
      const stop=()=>owner.clear();signal.addEventListener('abort',stop,{once:true});
      try {
        // Reuse the session/font/outline transport. Idle planning owns one
        // joinable ticket; opening claims it instead of starting another worker.
        const core=await state.core;
        await core.loadProject(printProjectJson(state.project!,state.spots,state.printLabels,value=>$state.snapshot(value)));signal.throwIfAborted();
        const p={...$state.snapshot(params),printed:new Date().toISOString().slice(0,16).replace('T',' ')+' UTC'};
        const first=await core.printSheets(p,grains,$state.snapshot(preparedTone),undefined,0);
        if(signal.aborted){if(first.job_id)void core.printTask(first.job_id,'cancel').catch(()=>{});signal.throwIfAborted();}
        const base=first.plan;
        const presented=presentedPrintPlan(base,p,'sheets',state.project?.print_items,$state.snapshot(state.spots),$state.snapshot(state.printLabels));
        const stored=readPrintEdits(state.project?.print_sheets);
        let result=first;
        if(stored?.edits.length) {
          try {result=await core.printPlanRender(presented,presentedPrintEdits(presented,stored,state.project?.print_items),grains,$state.snapshot(preparedTone),0);}
          finally {if(first.job_id)void core.printTask(first.job_id,'cancel').catch(()=>{});}
        }
        if(signal.aborted){if(result.job_id)await core.printTask(result.job_id,'cancel');signal.throwIfAborted();}
        const preview=new PrintScreen(core,result.job_id!,()=>{},result,printScreenIdentities(state),undefined,printScreenSource(state));
        // Transfer the plan immediately. Sharp pictures stay joinable on the
        // screen owner; held image tiles must not withhold stats or Cancel.
        if(result.pages[0])void preview.complete(result.pages[0]).catch(error=>preview.fail(error));
        signal.throwIfAborted();
        return {core,base,result,screen:preview};
      } finally {signal.removeEventListener('abort',stop);owner.clear();}
    }));
    const schedule=()=>{if('requestIdleCallback' in window)idle=window.requestIdleCallback(start);else timer=setTimeout(start,250);};
    schedule();
    // A Print Layout click joins. Other real input cancels immediately, then
    // restarts only when the UI has idle time again with its latest inputs.
    const input=(event:Event)=>{
      const target=event.target as Element|null;
      if(target?.closest('nav[aria-label="Screens"] button')?.textContent?.trim()==='Print Layout')return;
      owner.clear();cancelWarmOpening(state);
      if(idle!==undefined)window.cancelIdleCallback(idle);clearTimeout(timer);
      timer=setTimeout(schedule,250);
    };
    const close=()=>{owner.clear();cancelWarmOpening(state,true);};
    window.addEventListener('pagehide',close);
    document.addEventListener('pointerdown',input,true);document.addEventListener('keydown',input,true);
    document.addEventListener('wheel',input,{capture:true,passive:true});
    return ()=>{
      if(idle!==undefined)window.cancelIdleCallback(idle);clearTimeout(timer);
      window.removeEventListener('pagehide',close);
      document.removeEventListener('pointerdown',input,true);document.removeEventListener('keydown',input,true);
      document.removeEventListener('wheel',input,true);
    };
  });
</script>

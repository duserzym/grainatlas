<script lang="ts">
  import {isCancellation} from '../lib/cancellation';
  import {followBandPictures} from '../lib/print-band-picture';
  import {releasePicture} from '../lib/print-picture';
  import type {PrintScreen} from '../lib/print-screen';
  import type {PrintPageFrame} from '../lib/print-page-frame';
  import {LatestPrintValue} from '../lib/print-latest';
  import type { Core } from '../lib/core/core';
  import { readItems } from '../lib/page-items/model';
  import { withItems } from '../lib/page-items/adapter';
  import type { PrintItems } from '../lib/page-items/types';
  import { areaImageEdits, printViewGrains, imageTransform, applyAffine, pointBounds } from '../lib/image-edits';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { current } from '../lib/store.svelte';
  import type { PrintEditorState } from '../lib/print-cache';
  import type { Grain, SheetPlan, SheetRect, SheetResult, StripKey, ToneParams } from '../lib/core/types';
  import type { StripEdit } from '../lib/core/types';
  import type { LayoutAction, GrainSelection } from '../lib/strip-edit';
  import { chosen, nudge } from '../lib/arrange';
  import { bandImageKey, measuredFullWidthBands, ownsLayoutKeys, proposeLayoutEdits, sheetRows, historyPage, emptyPages, moveSelectedGrains, makePrintEdits, readPrintEdits, sameKey, splitPairs, StripHistory } from '../lib/strip-edit';
  import LayoutToolbar from './layout-edit/LayoutToolbar.svelte';
  import SegmentedControl from '../lib/ui/SegmentedControl.svelte';
  import StripControls from './StripControls.svelte';
  import StripPage from './StripPage.svelte';

  const app = current();
  const unsupportedDesign=$derived(app.project?.print_items!==undefined&&!readItems(app.project.print_items));
  const displayGrains=$derived(Object.fromEntries(Object.entries(app.grains).map(([id,gs])=>{
    const a=app.project?.areas.find(a=>a.id===id),m=app.stitched[id]?.mosaic??a?.mosaic;
    return [id,m?printViewGrains(gs,areaImageEdits(app.project,id),[m.w*m.um_per_px,m.h*m.um_per_px]):gs];
  })));
  let { viewportKey = '', onfit = (_key: string) => {}, pageFrame, screen, placement = true, lazyFrames = true, base, result, urls, controls, history, editorState = $bindable(), storedDropped = 0, page = $bindable(0), enabled, onresult, onpending, onchange, onrestored, onrefused, onautomatic = () => {} }: {
    viewportKey?:string; onfit?:(key:string)=>void; pageFrame?:PrintPageFrame; screen?:PrintScreen|null; placement?: boolean; lazyFrames?: boolean; onautomatic?:()=>void; editorState: PrintEditorState;
    base: SheetPlan; result: SheetResult; urls: string[]; controls: HTMLElement; history: StripHistory; page?: number; enabled: boolean;
    storedDropped?: number; onresult: (r: SheetResult) => void; onpending: (v: boolean) => void; onchange: () => void;
    onrestored: () => void; onrefused: (reason: string) => void;
  } = $props();
  let revision = $state(0);
  let message = $state('');
  let selectionMode = $state<'grains' | 'bands'>('bands');
  const announce = (text: string) => { message = text; };
  let busy = $state(false);
  let grainSelection = $state<GrainSelection[]>([]);
  const activeEdits = $derived.by(() => { void revision; return history.edits; });
  const lockedRows = $derived(result.plan.sheet_bodies.flatMap((_, i) => sheetRows(result.plan, i)).filter(row => row.some(s => s.locked)).length);
  const lockedSheets = $derived(result.plan.locked_sheets?.length ?? 0);
  let images = $state<Record<string, string>>({});
  let displayedEmpty=$state(untrack(()=>result.plan.sheet_bodies.length>1 && emptyPages(result.plan).includes(page)));
  let view = $state<ReturnType<typeof StripPage>>();
  let stripControls = $state<ReturnType<typeof StripControls>>();
  export function confirmAutomatic() { stripControls?.confirmAutomatic(); }
  let disposed = false;
  const bandPictures=new Map<string,HTMLImageElement>();
  const cache = new Map<string, Promise<string>>();
  const selected = $derived(result.plan.strips.find(s => editorState.selection && sameKey(s.key, editorState.selection)));
  const count = $derived.by(() => { void revision; return history.count + storedDropped; });
  const canUndo = $derived.by(() => { void revision; return app.canUndo; });
  const canRedo = $derived.by(() => { void revision; return app.canRedo; });
  const pairs = $derived.by(() => { void revision; return splitPairs(base, history.edits); });
  const heldPictures=new Map<string,import('../lib/print-picture').PrintPicture>();
  let activeBandKeys=new Set<string>();
  function prunePictures(){
    const next={...images};
    for(const [key,url] of Object.entries(next))if(!activeBandKeys.has(key)){
      delete next[key];cache.delete(key);bandPictures.delete(url);
      const picture=heldPictures.get(key);
      if(picture){heldPictures.delete(key);releasePicture(picture);}else URL.revokeObjectURL(url);
    }
    images=next;
  }
  const bounds = $derived.by(() => {
    const rects: Record<string, SheetRect> = {};
    for (const rec of app.project?.areas ?? []) {
      const area=rec.id,m=app.stitched[area]?.mosaic ?? rec.mosaic;
      if(!m)continue;
      const size:[number,number]=[m.w*m.um_per_px,m.h*m.um_per_px];
      const image=imageTransform(areaImageEdits(app.project,area),size);
      const b=pointBounds([[0,0],[size[0],0],size,[0,size[1]]].map(p=>applyAffine(image,p as [number,number])));
      rects[area] = [0, 0, Math.ceil((b[2]-b[0])/m.um_per_px-1e-8)*m.um_per_px, Math.ceil((b[3]-b[1])/m.um_per_px-1e-8)*m.um_per_px];
    }
    return rects;
  });
  $effect(() => {
    if (!enabled) { editorState.splitting = false; view?.cancel(); untrack(() => ready(true)); }
  });
  $effect(() => {
    if (selected && selected.sheet !== page) { editorState.selection = null; editorState.selections = []; grainSelection = []; editorState.splitting = false; }
  });
  $effect(() => {
    page = Math.max(0, Math.min(page, result.pages.length - 1));
  });
  $effect(() => {
    if (!enabled || editorState.arrange) return;
    const bands = result.plan.strips.filter(s => !s.hidden && s.sheet === page).flatMap(s => s.bands);
    activeBandKeys=new Set(bands.map(bandImageKey));
    const tones = $state.snapshot(app.tone) as Record<string, ToneParams>;
    for (const band of bands) {
      const key = bandImageKey(band);
      if (cache.has(key)) continue;
      const rect = $state.snapshot(band.mosaic_rect_um) as SheetRect;
      const owner=screen,svg=result.pages[page];
      const all=result.plan.strips.filter(s=>!s.hidden).flatMap(s=>s.bands);
      const index=all.indexOf(band);
      const promise = (owner && index>=0 ? untrack(()=>owner.complete(svg)).then(()=>{
        if(disposed || !activeBandKeys.has(key))throw new DOMException('Print editor closed','AbortError');
        const picture=owner.retain(`grainatlas-band:${index}`);
        if(!picture)throw new Error('The sharp strip picture is missing. Try the preview again.');
        const held=heldPictures.get(key);
        if(held?.url===picture.url)releasePicture(picture);
        else {heldPictures.set(key,picture);if(held)void tick().then(()=>releasePicture(held));}
        return {url:picture.url,shared:true};
      }) : app.core.then(core => core.printBandImage(band.key.area, rect, tones)).then(bytes=>({url:URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/png' })),shared:false}))).then(async ({url,shared}) => {
        try {const image=bandPictures.get(url) ?? new Image();if(!image.src){image.src=url;await image.decode();}if(!disposed && activeBandKeys.has(key))bandPictures.set(url,image);} catch(error) {if(!shared)URL.revokeObjectURL(url);throw error;}
        if(disposed || !activeBandKeys.has(key)){
          if(shared){const held=heldPictures.get(key);if(held){heldPictures.delete(key);releasePicture(held);}}else URL.revokeObjectURL(url);
          cache.delete(key);return url;
        }
        if(shared && heldPictures.get(key)?.url!==url)return url;
        images = { ...images, [key]: url };
        void tick().then(()=>{if(!disposed)prunePictures();});
        return url;
      });
      cache.set(key, promise);
      promise.catch(e => { cache.delete(key); if (!disposed && !(e instanceof DOMException && e.name==='AbortError')) app.error = String(e); });
    }
  });
  $effect(()=>{
    if(!enabled || editorState.arrange)return;
    const owner=screen,all=result.plan.strips.filter(s=>!s.hidden).flatMap(s=>s.bands.map(b=>({band:b,sheet:s.sheet}))),index=page;
    if(!owner)return;
    const keys=new Map(all.flatMap((entry,i)=>entry.sheet===index?[[i,bandImageKey(entry.band)] as const]:[]));
    return untrack(()=>followBandPictures(owner,keys,key=>heldPictures.get(key)?.url,key=>{
      const old=images[key];if(old)bandPictures.delete(old);
      images={...images};
    },(key,picture,image)=>{
      if(disposed || !activeBandKeys.has(key)){releasePicture(picture);return;}
      const old=heldPictures.get(key);heldPictures.set(key,picture);
      bandPictures.set(picture.url,image);images={...images,[key]:picture.url};
      void tick().then(()=>{if(old){if(old.url!==picture.url)bandPictures.delete(old.url);releasePicture(old);}if(!disposed)prunePictures();});
    },error=>{if(!disposed && !isCancellation(error))app.error=String(error);}));
  });
  onDestroy(() => { disposed = true;bandPictures.clear(); onpending(false); for (const url of Object.values(images))if(![...heldPictures.values()].some(p=>p.url===url)) URL.revokeObjectURL(url);heldPictures.forEach(releasePicture);heldPictures.clear(); });

  export function setPageDesign(data:PrintItems):Promise<void> {
    if(app.readOnly || unsupportedDesign)return Promise.resolve();
    enqueue(async()=>{if(!app.project)return;app.checkpoint();app.project.print_items=data;app.dirty=true;app.persist();revision++;});
    return queue;
  }
  export function setPrintDisplay(value: Pick<SheetPlan['params'], 'spots' | 'spot_names' | 'grain_labels'>): Promise<void> {
    if (app.readOnly || unsupportedDesign) return Promise.resolve();
    enqueue(async () => {
      if (!app.project) return;
      const stored=readPrintEdits(app.project.print_sheets);
      app.checkpoint();
      app.project.print_sheets=Object.freeze({...(stored ?? {version:3,um_per_mm:result.plan.um_per_mm,edits:[]}),params:{...(stored?.params ?? $state.snapshot(result.plan.params)),...value}});
      app.dirty=true; app.persist();  revision++;
    });
    return queue;
  }
  function selectMany(keys:StripKey[]) { editorState.selections=keys;editorState.selection=keys[0]??null; }
  export function enterArrange() {
    // Entering is a view change. The first actual Arrange operation records it.
  }
  function select(key: StripKey | null) {
    editorState.selection = key; editorState.selections = key ? [key] : [];
    const s = result.plan.strips.find(s => key && sameKey(s.key, key));
    if (s) page = s.sheet;
  }
  let queue: Promise<void> = Promise.resolve();
  let refusal = $state('');
  let refusalSequence = $state(0);
  function refuse(reason:string) {refusal=reason;refusalSequence++;onrefused(reason);announce(reason);}
  function renderJob(core: Core, task: Promise<SheetResult>) {
    void task.then(r=>{if((disposed || r?.dropped?.length) && r?.job_id) void core.printTask(r.job_id,'cancel').catch(()=>{});},()=>{});
    return task;
  }
  let lastGroup = '';
  let lastEditTime = 0;
  let queued = 0;
  let itemsPending = false;
  let viewPending = false;
  let ownHistory = false;
  function updatePending() { busy = queued > 0 || itemsPending || viewPending; if (!disposed) onpending(busy); }
  function ready(value: boolean) { viewPending = !value; updatePending(); }
  function enqueue(task: () => Promise<void>) {
    refusal='';queued++;
    updatePending();
    queue = queue.then(() => disposed ? undefined : task()).catch(e => { if(!disposed && !isCancellation(e)){announce(String(e)); app.error = String(e);} }).finally(async () => { await tick(); queued--; updatePending(); });
  }
  function edit(e: LayoutAction | (() => Promise<LayoutAction | null>), destination?: number, group = '', nudgeDelta?: [number, number]) {
    if (app.readOnly) return;
    if (unsupportedDesign) { refuse('This page design uses an unsupported version, so it cannot be edited here.'); return; }
    const pending = typeof e === 'function' ? e : $state.snapshot(Array.isArray(e) ? e : [e]) as StripEdit[];
    const actionTime = Date.now();
    enqueue(async () => {
      const prepared = typeof pending === 'function' ? await pending() : pending;
      if (!prepared) return;
      const actions = Array.isArray(prepared) ? prepared : [prepared];
      if (editorState.arrange && (base.params.planner_version ?? 0) < 2 && !actions.some(e=>e.op==='arrange') && !result.plan.strips.some(s=>s.transform) && !history.edits.some(e=>e.op==='arrange')) actions.unshift({op:'arrange'});
      if (nudgeDelta) for (const op of actions) {
        if (op.op === 'move') {
          const source = result.plan.strips.find(s => sameKey(s.key, op.strip));
          if (source) op.origin_mm = [source.origin_mm[0] + nudgeDelta[0], source.origin_mm[1] + nudgeDelta[1]];
        } else if (op.op === 'move_grains' && 'sheet' in op.to) {
          const next = moveSelectedGrains(result.plan, op.grains.map(grain => ({ area: op.area, grain })), displayGrains, nudgeDelta, op.to.sheet, history.edits)[0];
          if (next?.op === 'move_grains') op.to = next.to;
        } else if ((op.op === 'transform' || op.op === 'transform_page')) for (const piece of op.pieces) {
          const source = result.plan.strips.find(s => sameKey(s.key, piece.strip));
          if (source) {
            piece.origin_mm = [source.origin_mm[0] + nudgeDelta[0], source.origin_mm[1] + nudgeDelta[1]];
            piece.scale = source.transform?.scale ?? 1;
            piece.rotation_deg = source.transform?.rotation_deg ?? 0;
          }
        }
      }
      const beforeEmpty = new Set(emptyPages(result.plan));
      const proposed = await proposeLayoutEdits(result.plan, history.edits, actions, candidate => replay(candidate, candidate.length === history.edits.length ? page : destination ?? page));
      if (!proposed || disposed) return;
      if ('refused' in proposed) { if (proposed.result) onresult(proposed.result); lastGroup = ''; refuse(proposed.refused); return; }
      const { edits, result: r } = proposed;
      const unchanged=JSON.stringify(r.plan.strips)===JSON.stringify(result.plan.strips) && JSON.stringify(r.plan.sheet_bodies)===JSON.stringify(result.plan.sheet_bodies);
      if (!group || group !== lastGroup || actionTime - lastEditTime > 400) app.checkpoint();
      lastGroup = group; lastEditTime = actionTime;
      history.load(edits);
      for (const action of actions) if (action.op === 'unplace_grains') grainSelection = grainSelection.filter(g => g.area !== action.area || !action.grains.includes(g.grain));
      onresult(r); onchange(); revision++;
      if (destination !== undefined) page = Math.max(0, Math.min(destination, r.pages.length - 1));
      if(unchanged && actions.some(a=>['transform','transform_page','auto_arrange','auto_arrange_page','repack'].includes(a.op))) {
        const local = edits.at(-1);
        refuse(local?.op === 'transform_page' || local?.op === 'auto_arrange_page' ? `Page ${page + 1} already has these piece positions. Choose a different position or size.` : 'No change: the pieces are already as close to that as the page allows.'); return;
      }
      const op = actions[actions.length - 1];
      if(op.op==='label' && (r.plan.params.planner_version ?? 0)>=2) {announce('Strip label saved. It is shown in the list only and is not printed on this layout.');return;}
      const emptied = emptyPages(r.plan).filter(i => !beforeEmpty.has(i));
      if (emptied.length) { announce(`Page ${emptied[0] + 1} is empty. Remove empty page is available in Pages.`); return; }
      announce(op.op === 'lock' ? (op.locked ? 'Layout locked' : 'Layout unlocked') : op.op === 'rerun' ? 'Unlocked layout updated; locked rows and sheets kept' : 'Layout updated');
    });
  }
  function fitBands(keys: StripKey[], gap: number, destination: number) {
    edit(() => measuredFullWidthBands(result.plan, keys, gap, async actions => {
      const r = await replay([...history.edits, ...actions], destination);
      if (r?.job_id) { const core=await app.core; await core.printTask(r.job_id,'cancel'); }
      if (r?.dropped?.length) { refuse(r.dropped[0].reason); return null; }
      return r;
    }), destination);
  }
  function undo() { if (app.readOnly || unsupportedDesign) return; enqueue(() => restoreFrom('undo', 'Layout edit undone')); }
  function redo() { if (app.readOnly || unsupportedDesign) return; enqueue(() => restoreFrom('redo', 'Layout edit redone')); }
  function restoreFrom(action: 'undo' | 'redo', text: string) {
    ownHistory = true;
    try { app[action](); } finally { ownHistory = false; }
    return restore(text);
  }
  function automatic() {
    if (app.readOnly || unsupportedDesign) return;
    enqueue(async () => {
      const r = await replay([]); if (!r || disposed) return;
      app.checkpoint(); history.load([]); onchange(); lastGroup = ''; revision++;
      editorState.selections = []; editorState.selection = null; grainSelection = []; editorState.splitting = false;
      onresult(r); if (editorState.arrange) onautomatic(); announce('Automatic layout restored; this can be undone');
    });
  }
  const latestItems=new LatestPrintValue<PrintItems>(next=>commitItemsNow(next), value=>{itemsPending=value;updatePending();});
  function commitItems(next:PrintItems,actions:StripEdit[]=[]):Promise<void> {
    if (app.readOnly || unsupportedDesign) return Promise.resolve();
    return actions.length ? commitItemsNow(next,actions) : latestItems.set($state.snapshot(next));
  }
  function commitItemsNow(next:PrintItems, actions:StripEdit[]=[]):Promise<void> {
    if (app.readOnly || unsupportedDesign) return Promise.resolve();
    // Reactive proxies cannot be posted to the print worker.
    const data=$state.snapshot(next) as PrintItems;
    enqueue(async () => {
      if (!app.project) return;
      const previous=$state.snapshot(app.project.print_items);
      const immediate=actions.length===0;
      if(immediate){app.checkpoint();app.project.print_items=data;app.dirty=true;app.persist();revision++;}
      const core=await app.core;
      const stored=readPrintEdits(app.project.print_sheets);
      const render=(edits:StripEdit[],raw:unknown)=>{
        const input=edits.length?makePrintEdits(base,edits,result.plan,stored?.anchors,placement&&!editorState.arrange,stored):[];
        const plan={...base, ...(base.params.template && base.params.spots !== 'none' ? {print_spots:$state.snapshot(app.spots)} : {}),params:{...$state.snapshot(base.params),print_items:raw}};
        return renderJob(core, core.printPlanRender(withItems(plan,raw),input,app.grains,$state.snapshot(app.tone),lazyFrames ? page : undefined));
      };
      let edits=history.edits,r:SheetResult;
      if(immediate && result.job_id && core.printPageItems && readItems(previous)?.template===data.template && readItems(previous)?.fit_grains_around_items===data.fit_grains_around_items && JSON.stringify(readItems(previous)?.zone)===JSON.stringify(data.zone)) {
        // No polygons, replay, planning, crops or PNGs cross this path.
        const measured=await core.printPageItems(null,data,page+1);
        if(!measured) throw new Error('The print engine returned no measured page');
        const old=result.items?.find(p=>p.sheet===page+1);
        if(!old) throw new Error('The print page has no item layer');
        const inner=(svg:string)=>svg.replace(/^\s*<svg\b[^>]*>/,'').replace(/<\/svg>\s*$/,'');
        const pages=result.pages.slice();
        pages[page]=pages[page].replace(inner(old.svg),inner(measured.svg));
        r={...result,pages,items:result.items!.map(p=>p.sheet===page+1?measured:p),plan:{...result.plan,params:{...result.plan.params,print_items:data}}};
      }else if(immediate){
        r=await render(edits,data);
        if(r.dropped?.length){refuse(r.dropped.map(d=>d.reason).join('; '));return;}
      }else{
        // Use the existing atomic band proposal and rollback path. A refused member
        // must not checkpoint items or leave the export job on a rejected preview.
        const proposed=await proposeLayoutEdits(result.plan,history.edits,actions,candidate=>render(candidate,candidate.length===history.edits.length?previous:data));
        if(!proposed||disposed)return;
        if('refused' in proposed){if(proposed.result)onresult(proposed.result);refuse(proposed.refused);return;}
        edits=proposed.edits;r=proposed.result;
        app.checkpoint();app.project.print_items=data;app.dirty=true;
      }
      if(disposed)return;
      history.load(edits);onresult(r);onchange();revision++;
      announce('Page design updated');
    });
    return queue;
  }
  async function replay(edits: StripEdit[], destination = page): Promise<SheetResult | null> {
    const core = await app.core;
    // Grain rows are immutable. Their transport owns the copy boundary and can
    // reuse unchanged area arrays; snapshotting here repacks the entire mount.
    const stored = readPrintEdits(app.project?.print_sheets);
    const raw = $state.snapshot(app.project?.print_items);
    const targetTemplate = readItems(raw)?.template ?? (stored ? stored.params.template : base.params.template ? 'strip' : undefined);
    const display = {spot_names:stored?.params.spot_names ?? 'full',spots:stored?.params.spots ?? (targetTemplate ? 'placed' : 'none'), grain_labels:stored?.params.grain_labels ?? !targetTemplate} as const;
    // Automatic pages must regain their former body as well as their text on undo.
    if (!edits.length && targetTemplate !== base.params.template) {
      // Template changes can alter the page count. The engine clamps this
      // display hint to the restored plan before materializing its frame.
      return (await app.run('Updating page layout', () => renderJob(core, core.printSheets({ ...$state.snapshot(base.params), ...display, template: targetTemplate, print_items: raw }, app.grains, $state.snapshot(app.tone),undefined,lazyFrames ? destination : undefined)))) ?? null;
    }
    // Send anchors as well as edits so the engine can rematch saved band identities.
    const input = edits.length ? makePrintEdits(base, edits, result.plan, stored?.anchors, placement && !editorState.arrange, stored) : [];
    const plan = { ...base, print_spots:$state.snapshot(app.spots), print_labels:$state.snapshot(app.printLabels), params: { ...$state.snapshot(base.params), ...(stored ? {planner_version:stored.params.planner_version ?? 0} : {}), ...display, ...(targetTemplate ? {planner_version:3} : {}), print_items:raw, template:targetTemplate } } as SheetPlan;
    const grains = app.grains, tone = $state.snapshot(app.tone) as Record<string, ToneParams>;
    const frame = lazyFrames ? destination : undefined;
    // Capture this request before yielding: later input must not mix a new plan
    // or tone into the recipe already prepared. Keep the sharp page and busy
    // state while moving the transport copy into a separate Add page task.
    if (edits.at(-1)?.op === 'add_sheet') {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      if (disposed) return null;
    }
    return (await renderJob(core, core.printPlanRender(plan, input, grains, tone, frame))) ?? null;
  }
  async function restore(text: string) {
    lastGroup = '';
    history.load(readPrintEdits(app.project?.print_sheets)?.edits ?? []);
    const destination = historyPage(null, history.edits, page);
    const r = await replay(history.edits, destination);
    if (r && !disposed) { onresult(r); page = historyPage(r.plan, history.edits, page); onrestored(); revision++; announce(text); }
  }
  // App-wide undo also works when invoked from the shell or another screen.
  // Subscribe synchronously: a reactive effect runs after the input turn.
  onMount(() => app.onHistoryRestore(() => { if (!ownHistory) enqueue(() => restore('Layout history restored')); }));
  onMount(() => {
    function key(e: KeyboardEvent) {
      if (!enabled || document.querySelector('dialog[open]')) return;
      const el = e.target as HTMLElement;
      if (el.closest('[data-page-item], [data-page-items-overlay], [data-page-item-controls]') || el.isContentEditable || view?.itemsSelected?.()) return;
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'r') { e.preventDefault(); e.stopImmediatePropagation(); edit({ op: 'rerun' }); return; }
      if (e.key === 'Escape' && !el.closest('[data-layout-keyboard], [aria-roledescription]')) { e.preventDefault(); e.stopImmediatePropagation(); const active=view?.active(); view?.cancel(); if(!active){editorState.selections=[];editorState.selection=null;editorState.splitting=false;} return; }
      if (el.matches('input, textarea, select') || el.isContentEditable) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault(); e.stopImmediatePropagation(); if (e.shiftKey) redo(); else undo(); return;
      }
      if (e.defaultPrevented || ownsLayoutKeys(el) || e.altKey) return;
      if (e.key === '1' || e.key === '2') { selectionMode = e.key === '1' ? 'grains' : 'bands'; announce(`${selectionMode === 'grains' ? 'Grains' : 'Bands'} selection`); return; }
      const direction: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (editorState.arrange && direction[e.key] && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();e.stopImmediatePropagation();
        const strips=chosen(result.plan,editorState.selections??[]);
        const delta = direction[e.key].map(v => v * (e.shiftKey ? 10 : 1)) as [number, number];
        if(strips.length) edit({op:'transform',pieces:nudge(strips,direction[e.key],e.shiftKey)}, undefined, JSON.stringify([editorState.selections, delta]), delta);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') { if (view?.unplace()) { e.preventDefault(); e.stopImmediatePropagation(); } return; }
      if (selected && direction[e.key] && !e.metaKey && !e.ctrlKey) { e.preventDefault(); e.stopImmediatePropagation(); view?.nudgeSelection(direction[e.key], e.shiftKey); }

    }
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });
</script>

{#if enabled}
  {#if !editorState.arrange}
    <div class="edit-toolbar glass" data-ui>
      <LayoutToolbar {canUndo} {canRedo} edits={count} {lockedRows} {lockedSheets} {busy} onundo={undo} onredo={redo} onrerun={() => edit({ op: 'rerun' })} onreset={confirmAutomatic} />
      <SegmentedControl label="Select layout items" size="small" value={selectionMode} onchange={v => { selectionMode = v as 'grains' | 'bands'; view?.cancel(); }} options={[{ value: 'grains', label: 'Grains', testid: 'select-grains' }, { value: 'bands', label: 'Bands', testid: 'select-bands' }]} />
      <button class="small" aria-pressed={editorState.snap ?? true} onclick={() => editorState.snap = !(editorState.snap ?? true)} data-testid="layout-snap">Snap</button>
      <button class="icon" aria-label="Zoom out" onclick={() => view?.zoomBy(1 / 1.5)}>−</button><button class="icon" aria-label="Zoom in" onclick={() => view?.zoomBy(1.5)}>+</button><button class="small" aria-label="Fit" onclick={() => view?.fitAll()}>Fit</button>
    </div>
  {/if}
  <div class="layout-status glass" role="status" aria-live="polite" aria-atomic="true" data-testid="layout-edit-status" data-print-refusal={refusal || undefined} data-print-refusal-sequence={refusalSequence} data-layout-edits={JSON.stringify(activeEdits)}>{view?.pageItemStatus() || message || 'Choose a grain or band. Space picks up; arrows choose a target; Enter drops; Escape cancels.'}</div>
  <StripControls emptyPageOffer={displayedEmpty} {fitBands} edits={activeEdits} {grainSelection} {selectionMode} setSelectionMode={v => selectionMode = v} {announce} {busy} bind:this={stripControls} arrange={editorState.arrange} selections={editorState.selections??[]} {selectMany} target={controls} {result} {selected} {select} {edit} {undo} {redo} {automatic} {count} {canUndo} {canRedo} split={editorState.splitting} setSplit={v => editorState.splitting = v} axis={editorState.axis} setAxis={v => editorState.axis = v} {pairs} {page} />
  <StripPage onempty={empty=>displayedEmpty=empty} {viewportKey} {onfit} onready={ready} {pageFrame} {screen} itemResult={result} itemControls={controls} {commitItems} itemBusy={busy} onremove={i => stripControls?.removePage(i)} edits={activeEdits} bind:grainSelection {placement} {selectionMode} {announce} bind:this={view} arrange={editorState.arrange} pages={result.pages} selections={editorState.selections??[]} {selectMany} snap={editorState.snap??true} setSnap={v=>editorState.snap=v} {undo} {redo} {canUndo} {canRedo} automatic={confirmAutomatic} plan={result.plan} {urls} bind:page selected={editorState.selection} {select} {edit} {images} pictures={bandPictures} grains={displayGrains} {bounds} split={editorState.splitting} axis={editorState.axis} cancelSplit={() => editorState.splitting = false} />
{/if}

<style>
  .edit-toolbar {position:absolute;top:0;left:0;right:0;height:2.8rem;z-index:6;display:flex;align-items:center;gap:var(--space-1);padding:var(--space-1);white-space:nowrap;overflow-x:auto;}
  .edit-toolbar :global(.layout-toolbar) {flex:1;min-width:0;flex-wrap:nowrap;border:0;padding:0;background:none;}
  .edit-toolbar :global(.chips) {display:none;}
  .layout-status {background:var(--panel-opaque);position:absolute;bottom:var(--space-2);left:8rem;right:var(--space-2);z-index:4;padding:var(--space-1) var(--space-2);font-size:var(--font-small,12px);pointer-events:none;max-height:3rem;overflow:hidden;}
</style>

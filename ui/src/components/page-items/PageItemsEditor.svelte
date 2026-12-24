<script lang="ts">
  import './look.css';
  import { fieldLabels, humanizeItem, isRotatable } from '../../lib/page-items/presentation';
  import { onMount, onDestroy, untrack } from 'svelte';
  import { current } from '../../lib/store.svelte';
  import type { SheetPlan, SheetResult, StripEdit, StripKey } from '../../lib/core/types';
  import type { ViewPoint } from '../../lib/canvas/gestures';
  import type {PrintGesture} from '../../lib/print-gesture';
  import { separatePage, defaultStyle, fontFamilies, itemPages, loadFonts, measurePage, type ItemsCore } from '../../lib/page-items/adapter';
  import type { PageItem, ItemPage, PrintItems, ItemOverride, Run, FieldName, TextStyle } from '../../lib/page-items/types';
  import { emptyItems, readItems, patchItems, addItem, duplicateItems, deleteItems, resetItems, resetDesign, reorder, clone } from '../../lib/page-items/model';
  import { freeItemPosition, textToolbarPosition, handles, bounds, axisDelta, resizeItem, resizeSelection, roundBar, snap, arrange, hitBox, type Handle, type Guide, type Box } from '../../lib/page-items/geometry';
  import { effectiveScope, fieldNames, fieldValues, normalize, sheetFields, sheetScopeNote, typedValue, typedSheetValue } from '../../lib/page-items/runs';
  import { keyId, moveBandSelection, sameKey, stripBlock, snapBands } from '../../lib/strip-edit';
  import { bandOwnsItem, containerId, containerSelection, mapDraft } from '../../lib/page-items/selection';
  import MeasuredLayer from './MeasuredLayer.svelte';
  import ItemInspector from './ItemInspector.svelte';
  import TextToolbar from './TextToolbar.svelte';
  import FieldMenu from './FieldMenu.svelte';
  import InlineText from './InlineText.svelte';
  let { frameReady=true, plan, result, page, controls, gesture, onbackground = () => { }, onbandpreview = () => { }, bandSelection = [], selectBands, oncommit, grainMode = false, snapping = true, busy = false }: {
      frameReady?:boolean;
      gesture?:PrintGesture;
      plan: SheetPlan;
      result: SheetResult;
      page: number;
      controls: HTMLElement;
      onbackground?: (svg: string | null, source: string) => void;
      onbandpreview?: (keys: StripKey[], delta: [
          number,
          number
      ], boxes?: Record<string, Box>) => void;
      bandSelection?: StripKey[];
      selectBands: (keys: StripKey[]) => void;
      oncommit: (data: PrintItems, actions?: StripEdit[]) => Promise<void>;
      grainMode?: boolean;
      snapping?: boolean;
      busy?: boolean;
  } = $props();
  const app = current();
  let livePage = $state.raw<ItemPage | null>(null);
  let measured = $state.raw<ItemPage | null>(null), selected = $state<string[]>([]), scope = $state<'all' | 'sheet'>('all'), note = $state(''), editing = $state<PageItem | null>(null), fieldsOpen = $state(false);
  let draft = $state<Record<string, Partial<PageItem>>>({}), guides = $state<Guide[]>([]), box = $state<Box | null>(null);
  let inline = $state<ReturnType<typeof InlineText>>();
  let inspector: HTMLDivElement;
  let disposed = false, sequence = 0, measurementSequence = 0;
  let fontsReady = false;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let previewPage = $state.raw<ItemPage | null>(null);
  const raw = $derived(app.project?.print_items);
  const unreadable = $derived(raw !== undefined && !readItems(raw));
  let desired=$state.raw<PrintItems|null>(null);
  const data = $derived(desired ?? readItems(raw ?? plan.params.print_items) ?? emptyItems(plan.params.template));
  let inside = $state<string | null>(null);
  const visualDraft = $derived(mapDraft(measured?.items ?? [], draft));
  const items = $derived((measured?.items ?? []).map(i => ({ ...i, ...visualDraft[i.id] })));
  const chosen = $derived(items.filter(i => selected.includes(i.id)));
  const bands = $derived(plan.strips.filter(s => s.sheet === page && !s.hidden));
  const bandItems = $derived(bands.map(s => { const r = stripBlock(s); const id = `band:${keyId(s.key)}`; return { id, group: data.sheets[measured?.key ?? '']?.[id]?.group ?? data.all[id]?.group, kind: 'group', x: r[0], y: r[1], w: r[2] - r[0], h: r[3] - r[1], z: 0, edited: false, sheet: page + 1, sheet_dependent: true, true_scale: false } as PageItem; }));
  const selectedBands = $derived(bandItems.filter((_, i) => bandSelection.some(k => sameKey(k, bands[i].key))));
  const selectionBounds = $derived(bounds([...chosen.filter(movable), ...selectedBands.map(i => ({ ...i, ...draft[i.id] }))].filter(i => i.kind !== 'marks')));
  const key = $derived(measured?.key ?? '');
  const renderedPage=$derived(itemPages(result).find(p=>p.sheet===page+1));
  const layers = $derived(renderedPage ? separatePage(result.pages[page], renderedPage) : measured ? separatePage(result.pages[page], measured) : null);
  let releaseBackground=()=>{};
  $effect(() => {
    if(!frameReady)return;
    const notify=onbackground,source=result.pages[page];
    const background=layers?.separated ? layers.background : source;
    untrack(()=>notify(background,source));
    releaseBackground=()=>notify(null,source);
  });
  const basePage = $derived(livePage);
  const pageFieldValues = $derived(Object.assign({}, ...(measured?.items ?? []).map(item => fieldValues(item))));
  export function status() { return editing ? 'Enter adds a line; Cmd/Ctrl+Enter or click outside finishes; Escape cancels.' : selected.length ? 'Drag to move; double-click text to edit; arrows nudge; Escape clears.' : ''; }
  function movable(i: PageItem) { return i.kind !== 'marks' && !i.id.startsWith('spotmarker.'); }
  const canEdit = (i: PageItem) => ['text', 'grainlabel'].includes(i.kind) && !i.true_scale && !i.id.startsWith('spotname.');
  function openSpot(id: string) {
    const spot = app.spots.find(s => s.id === id.replace(/^spot(?:marker|name)\./, ''));
    if (!spot) return;
    app.areaId = spot.area_id; app.selection = [spot.id]; app.focusSpot = spot.id; app.screen = 'canvas';
  }
  let toolbarAnchor = $state({x: 8, y: 80, placement: 'above' as 'above' | 'below'});
  let overlay: SVGSVGElement;
  let toolbarHost: HTMLDivElement;
  let textToolbar = $state<ReturnType<typeof TextToolbar>>();
  let fieldAnchor = $state<HTMLButtonElement>();
  let altHeld = $state(false);
  let toolbarFrame = 0;
  function scheduleToolbar() {
    if (disposed || !chosen[0]?.style || toolbarFrame) return;
    toolbarFrame = requestAnimationFrame(() => { toolbarFrame = 0; positionToolbar(); });
  }
  function positionToolbar() {
    if (disposed || !chosen[0]?.style || !overlay || !textToolbar) return;
    const frame = overlay.getBoundingClientRect(), visual = bounds(chosen);
    const rect = (editing ? overlay.parentElement?.querySelector('[data-testid=page-item-text-editor]') : null)?.getBoundingClientRect() ?? {
      left:frame.left+visual.x/plan.paper_mm[0]*frame.width,
      right:frame.left+(visual.x+visual.w)/plan.paper_mm[0]*frame.width,
      top:frame.top+visual.y/plan.paper_mm[1]*frame.height,
      bottom:frame.top+(visual.y+visual.h)/plan.paper_mm[1]*frame.height,
    };
    const toolbar = textToolbar?.rect() ?? toolbarHost.getBoundingClientRect();
    toolbarAnchor = textToolbarPosition(rect, toolbar, {width:window.innerWidth,height:window.innerHeight});
  }
  $effect(() => { void chosen; void editing; scheduleToolbar(); });
  $effect(() => {
    if (selected.length) untrack(() => requestAnimationFrame(() => {
      const scroller = controls.closest('[data-testid=print-controls-scroll]') ?? controls.parentElement;
      if (inspector && scroller && !scroller.querySelector('[data-testid=dropped-edits]')) {
        const top = inspector.getBoundingClientRect().top, frame = scroller.getBoundingClientRect();
        if (top < frame.top || top > frame.bottom) scroller.scrollTop += top - frame.top;
      }
    }));
  });
  const scopeLocked = $derived(chosen.some(item=>typedSheetValue(item,basePage?.items.find(i=>i.id===item.id))));
  $effect(() => { if (scopeLocked) scope='sheet'; });
  const hidden = $derived([...items.filter(i => i.hidden).map(i => ({ id: i.id, label: humanizeItem(i) })), ...plan.strips.filter(s => s.hidden && s.sheet === page).map(s => ({ id: `band:${keyId(s.key)}`, label: `band ${s.label || s.area}` }))]);
  $effect(() => {
    void page;
    untrack(() => { cancel(); inside = null; selected = []; editing = null; measured = null; livePage = null; fieldsOpen = false; });
  });
  let liveBase: {geometry:string;params:string;page:number;template:string;task:Promise<ItemPage>}|undefined;
  $effect(() => {
    const token = ++measurementSequence;
    if(!frameReady)return;
    const p = page, r = $state.snapshot(raw), source = $state.snapshot(plan) as typeof plan;
    const gate=gesture,slot={};
    const rendered = itemPages(result).find(item => item.sheet === p + 1);
    const matches = JSON.stringify(result.plan.params.print_items) === JSON.stringify(r);
    untrack(() => {
      const install=(next:ItemPage)=>{if(disposed || token!==measurementSequence)return;if(!measured || JSON.stringify(measured)!==JSON.stringify(next))measured=next;if(!drag){draft={};previewPage=null;}};
      // A renderer reply already contains the matching measured layer. Install
      // it in this update rather than waiting behind font/default measurements.
      const immediate=fontsReady && rendered && matches;
      if(immediate){if(gate)gate.defer(slot,()=>install(rendered));else install(rendered);}
      void app.core.then(async core => {
        await loadFonts(core as ItemsCore);
        fontsReady = true;
        if(disposed || token!==measurementSequence)return;
        if(!immediate){
          const next = rendered && matches ? rendered : await measurePage(core as ItemsCore, source, r, p + 1);
          if (disposed || token !== measurementSequence) return;
          if(gate)gate.defer(slot,()=>install(next));else install(next);
        }
        if(disposed || token!==measurementSequence)return;
        const template=readItems(r)?.template ?? source.params.template;
        const geometry=JSON.stringify([...Object.entries(source).filter(([key])=>key!=='params' && key!=='item_context').flat(),
          ...Object.entries(source.item_context ?? {}).filter(([key])=>key!=='spot_pages').flat(),source.item_context?.spot_pages?.find(v=>v.sheet===p+1)]);
        const {print_items:_items,...parameters}=source.params,params=JSON.stringify(parameters);
        if(!liveBase || liveBase.geometry!==geometry || liveBase.params!==params || liveBase.page!==p || liveBase.template!==template) {
          const task=measurePage(core as ItemsCore, source, emptyItems(template), p+1,true);
          liveBase={geometry,params,page:p,template:template!,task};
          void task.catch(()=>{if(liveBase?.task===task)liveBase=undefined;});
        }
        const live = await liveBase.task;
        if (!disposed && token === measurementSequence) livePage = live;
      }).catch(error => { if (!disposed && token === measurementSequence) note = String(error); });
    });
    return ()=>gate?.forget(slot);
  });
  onMount(() => {
    controls.prepend(inspector);
    const modifiers = (event: KeyboardEvent) => { altHeld = event.altKey; };
    const clearModifiers = () => { altHeld = false; };
    window.addEventListener('keydown', modifiers, true);
    window.addEventListener('keyup', modifiers, true);
    window.addEventListener('blur', clearModifiers);
    // A fixed toolbar must live outside PanZoom's transformed content.
    (controls.closest('.ga-root') ?? document.body).append(toolbarHost);
    window.addEventListener('wheel', scheduleToolbar, {passive:true});
    window.addEventListener('pointermove', scheduleToolbar, {passive:true});
    window.addEventListener('scroll', scheduleToolbar, true);
    window.addEventListener('resize', scheduleToolbar);
    const key = (event: KeyboardEvent) => {
      const el = event.target as HTMLElement;
      if (el.closest('[data-item-handle], [data-zone-edge]') || el.matches('input,textarea,select') || el.isContentEditable || el.closest('[data-page-item-controls]')) return;
      const paste = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'v' && clipboard.length > 0;
      if (paste || selected.length && !el.matches('button') && !el.closest('[data-layout-keyboard]')) keydown(event);
    };
    document.addEventListener('keydown', key, true);
    return () => { cancelAnimationFrame(toolbarFrame); window.removeEventListener('keydown', modifiers, true); window.removeEventListener('keyup', modifiers, true); window.removeEventListener('blur', clearModifiers); window.removeEventListener('wheel', scheduleToolbar); window.removeEventListener('pointermove', scheduleToolbar); window.removeEventListener('scroll', scheduleToolbar, true); window.removeEventListener('resize', scheduleToolbar); inspector.remove(); toolbarHost.remove(); document.removeEventListener('keydown', key, true); };
  });
  onDestroy(() => { disposed = true; sequence++; measurementSequence++; clearTimeout(previewTimer); releaseBackground(); onbandpreview([], [0,0]); });
  function save(next: PrintItems, actions: StripEdit[] = []) {
    if (unreadable || app.readOnly || (!actions.length && JSON.stringify(next) === JSON.stringify(data))) return;
    desired=next;
    void oncommit(next, actions).catch(error => { note = String(error); }).finally(() => {
      if(desired===next)desired=null;
      if (!drag) {
        // Accepted drafts stay in place until measured items arrive. Refusals
        // restore the last accepted overlay as well as the export job.
        if (JSON.stringify(app.project?.print_items) !== JSON.stringify(next)) { draft = {}; previewPage = null; }
        onbandpreview([], [0, 0]);
      }
    });
  }
  function patch(patch: ItemOverride, ids = selected) { save(patchItems(data, ids, patch, key, scope)); }
  function choose(id: string, additive = false) {
    const item = items.find(i => i.id === id);
    const container = containerSelection(items, id, inside);
    const group = (item?.group === 'spotnames' ? undefined : item?.group) ?? (items.some(i => i.group === id) ? id : undefined);
    const ids = container ?? (inside && item && containerId(item) === inside ? [id] : group ? items.filter(i => i.group === group || i.id === group).map(i => i.id) : [id]);
    const wasSelected = container ? ids.every(id=>selected.includes(id)) : selected.includes(id);
    selected = additive ? (wasSelected ? selected.filter(i => !ids.includes(i)) : [...new Set([...selected, ...ids])]) : wasSelected ? selected : ids;
    const associated = group ? bandItems.flatMap((i, n) => i.group === group ? [bands[n].key] : []) : [];
    if (!additive && !wasSelected) selectBands(associated);
    else if (additive && group) selectBands(wasSelected ? bandSelection.filter(k => !associated.some(a => sameKey(k, a))) : [...bandSelection, ...associated.filter(k => !bandSelection.some(b => sameKey(k,b)))]);
  }
  function editText(item: PageItem) { if (!canEdit(item) || busy || unreadable || app.readOnly)
      return; editing = clone(item); selected = [item.id]; selectBands([]); }
  function finishText(runs: Run[], style: TextStyle) {
    const item = editing;
    if (!item) return;
    editing = null;
    const original = measured?.items.find(current => current.id === item.id) ?? item;
    if (JSON.stringify(normalize(runs)) === JSON.stringify(normalize(original.runs ?? [{text:original.resolved ?? ''}])) && JSON.stringify(style) === JSON.stringify({...defaultStyle,...original.style})) return;
    const base = basePage?.items.find(i => i.id === item.id);
    const rule = effectiveScope(item, base?.runs ?? item.runs ?? [], runs, scope);
    scope = rule.scope;
    note = rule.note;
    save(patchItems(data, [item.id], {runs, style}, key, rule.scope));
  }
  function styleChange(style: Partial<TextStyle>) { if (editing) {
      inline?.setStyle(style);
      editing = { ...editing, style: { ...defaultStyle, ...editing.style, ...style } };
  }
  else
      patch({ style }); }
  function add(kind: 'text' | 'line' | 'rect') {
    const id = `added.${crypto.randomUUID()}`, rect = overlay.getBoundingClientRect();
    const visible = overlay.closest('.paper-view')?.getBoundingClientRect() ?? rect;
    const cx=(Math.max(rect.left,visible.left)+Math.min(rect.right,visible.right))/2;
    const cy=(Math.max(rect.top,visible.top)+Math.min(rect.bottom,visible.bottom))/2;
    const centre:[number,number]=[(cx-rect.left)/rect.width*plan.paper_mm[0],(cy-rect.top)/rect.height*plan.paper_mm[1]];
    const placement=freeItemPosition(plan.paper_mm,plan.params.margin_mm,[kind==='line'?45:60,kind==='line'?.5:12],items.filter(i=>!i.hidden&&i.kind!=='marks'),bandItems,centre);
    const next=addItem(data,kind,key,scope,id,placement);
    selected=[id]; selectBands([]); save(next);
  }
  let clipboard: PageItem[] = [];
  function canCopy(): boolean {
    if (!chosen.length || selectedBands.length || chosen.some(item => !['text','line','rect','group'].includes(item.kind))) {
      note = 'Copying maps, bands and generated scientific symbols needs support from the print engine.';
      return false;
    }
    return true;
  }
  function duplicate() {
    if (!canCopy()) return;
    const result = duplicateItems(data, chosen, key, scope, () => `added.${crypto.randomUUID()}`);
    selected = result.ids;
    save(result.data);
  }
  function changeSelection(patch: ItemOverride) {
      let next = data;
      for (const item of chosen) {
          const safe = clone(patch);
          for (const k of ['w', 'h'] as const)
              if (safe[k] !== undefined)
                  safe[k] = Math.max(.5, safe[k]!);
          if (!movable(item))
              for (const k of ['x', 'y', 'w', 'h', 'rotation'] as const)
                  delete safe[k];
          if (item.true_scale) {
              delete safe.w;
              delete safe.h;
              delete safe.runs;
              if (safe.bar_um !== undefined)
                  safe.bar_um = roundBar(safe.bar_um);
          }
          next = patchItems(next, [item.id], safe, key, scope);
      }
      const changes: Record<string, Partial<PageItem>> = {};
      for (const item of selectedBands) {
          const ratio = patch.w !== undefined ? Math.max(.5, patch.w) / item.w : patch.h !== undefined ? Math.max(.5, patch.h) / item.h : 1;
          changes[item.id] = { x: patch.x ?? item.x, y: patch.y ?? item.y, w: item.w * ratio, h: item.h * ratio };
      }
      save(next, bandResizeEdits(changes, bandSelection));
  }
  function action(action: string) {
      if (action.startsWith('align-') || action.startsWith('distribute-')) {
          if (chosen.some(item => !movable(item))) return;
          let next = data;
          const transforms = arrange([...chosen, ...selectedBands], action);
          for (const i of chosen.filter(movable))
              if (transforms[i.id])
                  next = patchItems(next, [i.id], transforms[i.id], key, scope);
          const ops: StripEdit[] = selectedBands.flatMap(i => { const p = transforms[i.id], s = bands[bandItems.indexOf(i)]; return p && s ? moveBandSelection(plan, [s.key], [(p.x ?? i.x) - i.x, (p.y ?? i.y) - i.y]) : []; });
          save(next, ops);
          return;
      }
      switch (action) {
          case 'duplicate':
              duplicate();
              break;
          case 'delete':
              save(deleteItems(data, selected, key, scope), selectedBands.flatMap(i => { const s = bands[bandItems.indexOf(i)]; return s ? [{ op: 'hide' as const, strip: s.key }] : []; }));
              selected = [];
              selectBands([]);
              break;
          case 'reset-item':
              save(resetItems(data, selected, key, scope));
              break;
          case 'reset-page':
              save(resetDesign(data, key, scope));
              selected = [];
              break;
          case 'fit-grains':
              save({ ...clone(data), fit_grains_around_items: true });
              break;
          case 'use-live': {
              editing = null;
              fieldsOpen = false;
              note = '';
              let next = data;
              for (const item of chosen) {
                  const base = basePage?.items.find(i => i.id === item.id);
                  if (base?.runs)
                      next = patchItems(next, [item.id], { runs: base.runs }, key, scope);
                  else
                      next = resetItems(next, [item.id], key, scope);
              }
              save(next);
              break;
          }
          case 'style-similar': {
              let next = data;
              for (const item of chosen) {
                  if(item.id.startsWith('spotname.')) { next=patchItems(next,['spotnames'],{style:item.style},key,'all'); continue; }
                  next = patchItems(next, items.filter(i => i.kind === item.kind && i.id.split('.')[0] === item.id.split('.')[0]).map(i => i.id), { style: item.style }, key, 'all');
              }
              save(next);
              break;
          }
          case 'group':
              patch({ group: `group.${crypto.randomUUID()}` }, [...chosen.filter(movable).map(i=>i.id), ...selectedBands.map(i => i.id)]);
              break;
          case 'ungroup':
              patch({ group: '' }, [...chosen.filter(movable).map(i=>i.id), ...selectedBands.map(i => i.id)]);
              break;
          case 'forward':
          case 'backward': {
              let next = data;
              const order = reorder(items, selected, action === 'forward');
              for (const [id, z] of Object.entries(order))
                  next = patchItems(next, [id], { z }, key, scope);
              save(next);
              break;
          }
      }
  }
  type Drag = {
      start: [
          number,
          number
      ];
      items: PageItem[];
      bandKeys: StripKey[];
      handle?: Handle | 'rotate';
      duplicate: boolean;
      delta: [
          number,
          number
      ];
      moved: boolean;
      box?: boolean;
      additive?: boolean;
      zone?: boolean;
      toggle?: string;
      toggleBand?: StripKey;
  };
  let drag: Drag | null = null;
  let zonePreview = $state<number | null>(null);
  const zoneRect = $derived(data.zone?.positions[data.template]?.rect_mm ?? plan.sheet_bodies[page]?.body_rect_mm);
  export function press(p: ViewPoint): boolean {
      if (unreadable || editing || busy || app.readOnly)
          return false;
      if ((p.ev.target as Element).closest('[data-grain], [data-edge], [data-corner]')) return false;
      if ((p.ev.target as Element).closest('[data-zone-edge]')) {
          drag = { start: [p.x / 6, p.y / 6], items: [], bandKeys: [], duplicate: false, delta: [0, 0], moved: false, zone: true };
          return true;
      }
      const el = (p.ev.target as Element).closest('[data-page-item]'), id = el?.getAttribute('data-page-item'), handle = (p.ev.target as Element).getAttribute('data-item-handle') as Handle | 'rotate' | null;
      const additive = p.ev.shiftKey || p.ev.metaKey || p.ev.ctrlKey;
      if (!id && !handle) {
          if (grainMode) return false;
          const bandId = (p.ev.target as Element).closest('[data-strip]')?.getAttribute('data-strip');
          if (bandId) {
              const logical = bandItems.find(i => i.id === `band:${bandId}`);
              if (logical?.group && !additive) {
                  selected = items.filter(i => i.group === logical.group).map(i => i.id);
                  selectBands(bandItems.flatMap((i, n) => i.group === logical.group ? [bands[n].key] : []));
              }
              if (!selected.length && !logical?.group)
                  return false;
              const band = bands.find(s => keyId(s.key) === bandId);
              if (!band)
                  return false;
              if (!additive && !bandSelection.some(k => sameKey(k, band.key))) {
                  selected = [];
                  return false;
              }
              const keys = bandSelection.some(k => sameKey(k, band.key)) ? bandSelection : [...bandSelection, band.key];
              const toggleBand=additive&&bandSelection.some(k=>sameKey(k,band.key))?band.key:undefined;
              selectBands(keys);
              drag = { start: [p.x / 6, p.y / 6], items: clone(chosen.filter(movable)), bandKeys: keys, toggleBand, duplicate: false, delta: [0, 0], moved: false };
              return true;
          }
          drag = { start: [p.x / 6, p.y / 6], items: [], bandKeys: [], duplicate: false, delta: [0, 0], moved: false, box: true, additive };
          box = { x: p.x / 6, y: p.y / 6, w: 0, h: 0 };
          return true;
      }
      const toggle = !handle && id && additive && (containerSelection(items,id,inside) ?? [id]).every(id=>selected.includes(id)) ? id : undefined;
      if (!handle && !toggle && id)
          choose(id, additive);
      (el?.querySelector('[data-testid=page-item]') as SVGElement | undefined)?.focus();
      const current = items.filter(i => selected.includes(i.id) && movable(i));
      drag = { start: [p.x / 6, p.y / 6], items: clone(current), bandKeys: [...bandSelection], toggle: toggle || undefined, handle: handle ?? undefined, duplicate: !handle && p.ev.altKey && current.some(i => data.added.some(a => a.id === i.id)), delta: [0, 0], moved: false };
      return true;
  }
  export function active() { return !!drag; }
  export function update(p: ViewPoint) {
      if (!drag)
          return;
      const d = drag;
      let [dx, dy] = axisDelta(p.x / 6 - d.start[0], p.y / 6 - d.start[1], p.ev.shiftKey && !d.handle);
      d.moved ||= Math.hypot(dx, dy) > .3;
      if (d.zone) {
          zonePreview = Math.max(plan.params.margin_mm, Math.min(plan.paper_mm[1] - plan.params.margin_mm - 10, p.y / 6));
          return;
      }
      if (d.box) {
          box = { x: Math.min(d.start[0], p.x / 6), y: Math.min(d.start[1], p.y / 6), w: Math.abs(p.x / 6 - d.start[0]), h: Math.abs(p.y / 6 - d.start[1]) };
          return;
      }
      const changed: Record<string, Partial<PageItem>> = {};
      guides = [];
      previewPage = null;
      if (!d.handle && d.bandKeys.length) {
          const snapped = snapBands(plan, d.bandKeys, [dx, dy], snapping && !p.ev.altKey ? 2 : 0, [...d.items.map(i=>{const b=bounds([i]);return [b.x,b.y,b.x+b.w,b.y+b.h] as [number,number,number,number];}), ...bands.filter(s=>d.bandKeys.some(k=>sameKey(k,s.key))).map(s=>stripBlock(s))]);
          [dx, dy] = snapped.delta;
          guides = snapped.guides.map(g => ({axis:g.axis === 0 ? 'x' : 'y', at:g.at}));
      }
      if (!d.handle && d.items.length && !d.bandKeys.length) {
          const b = bounds(d.items), snapped = snap({ ...b, x: b.x + dx, y: b.y + dy }, [...items.filter(i => !selected.includes(i.id) && !i.hidden).map(i => bounds([i])), ...bandItems.filter((_, n) => !d.bandKeys.some(k => sameKey(k, bands[n].key)))], plan.paper_mm, plan.params.margin_mm, snapping && !p.ev.altKey ? 1.5 : 0);
          dx += snapped.delta[0];
          dy += snapped.delta[1];
          guides = snapped.guides;
      }
      const resizingBands = bandItems.filter((_, n) => d.bandKeys.some(k => sameKey(k, bands[n].key)));
      if (d.handle && d.handle !== 'rotate' && (d.items.length > 1 || resizingBands.length)) {
          Object.assign(changed, resizeSelection([...d.items, ...resizingBands], d.handle, dx, dy, p.ev.shiftKey || resizingBands.length > 0));
          const boxes = Object.fromEntries(resizingBands.map(i => [i.id, { ...i, ...changed[i.id] }]));
          onbandpreview(d.bandKeys, [0, 0], boxes);
      }
      else
          for (const i of d.items) {
              if (d.handle === 'rotate') {
                  let angle = Math.atan2(p.y / 6 - i.y, p.x / 6 - i.x) * 180 / Math.PI - Math.atan2(-4, i.w / 2) * 180 / Math.PI;
                  if (p.ev.shiftKey)
                      angle = Math.round(angle / 15) * 15;
                  changed[i.id] = { rotation: angle };
              }
              else if (d.handle)
                  changed[i.id] = resizeItem(i, d.handle, dx, dy, p.ev.shiftKey);
              else
                  changed[i.id] = { x: i.x + dx, y: i.y + dy };
          }
      if (!d.handle) {
          for (const s of bands.filter(s => d.bandKeys.some(k => sameKey(k, s.key)))) {
              for (const i of measured?.items ?? []) {
                  if (changed[i.id])
                      continue;
                  const attached = s.bands.some(b => bandOwnsItem(s, b, i.id, plan.strips));
                  if (attached)
                      changed[i.id] = { x: i.x + dx, y: i.y + dy };
              }
          }
          onbandpreview(d.bandKeys, [dx, dy]);
      }
      draft = changed;
      d.delta = [dx, dy];
      clearTimeout(previewTimer);
      const token = ++sequence;
      previewTimer = setTimeout(() => { if (d.bandKeys.length)
          return; let transient = clone(data); for (const i of d.items)
          transient = patchItems(transient, [i.id], changed[i.id] ?? {}, key, scope); void app.core.then(core => measurePage(core as ItemsCore, $state.snapshot(plan), $state.snapshot(transient), page + 1)).then(next => { if (!disposed && token === sequence && drag === d)
          previewPage = next; }).catch(() => { }); }, 100);
  }
  function bandResizeEdits(changes: Record<string, Partial<PageItem>>, keys: StripKey[]): StripEdit[] {
      const pieces = bands.filter(s => keys.some(k => sameKey(k, s.key))).flatMap(s => {
          const r = stripBlock(s), patch = changes[`band:${keyId(s.key)}`];
          if (!patch)
              return [];
          const ratio = (patch.w ?? (r[2] - r[0])) / (r[2] - r[0]);
          return [{ area: s.area, strip: s.key, sheet: s.sheet, origin_mm: [(patch.x ?? r[0]) + (s.origin_mm[0] - r[0]) * ratio, (patch.y ?? r[1]) + (s.origin_mm[1] - r[1]) * ratio] as [
                      number,
                      number
                  ], scale: (s.transform?.scale ?? 1) * ratio, rotation_deg: s.transform?.rotation_deg ?? 0 }];
      });
      return [...new Set(pieces.map(p => p.area))].map(area => ({ op: 'transform', pieces: pieces.filter(p => p.area === area).map(({ area, ...piece }) => piece) }));
  }
  export function release(p: ViewPoint) {
      if (!drag)
          return;
      update(p);
      const d = drag;
      drag = null;
      guides = [];
      clearTimeout(previewTimer);
      sequence++;
      if (p.ev.type === 'pointercancel') {
          cancel();
          return;
      }
      if (d.zone) {
          if (d.moved && zonePreview !== null) {
              const next = clone(data);
              next.zone ??= { positions: {} };
              next.zone.positions[data.template] = { rect_mm: [zoneRect[0], zonePreview, zoneRect[2], zoneRect[3]] };
              next.fit_grains_around_items = true;
              save(next);
          }
          zonePreview = null;
          return;
      }
      if (d.box) {
          if (box && d.moved) {
              const hits = [...new Set(items.filter(i => !i.hidden && i.kind !== 'marks' && hitBox(i, box!)).flatMap(i => containerSelection(items,i.id,inside) ?? [i.id]))];
              selected = d.additive ? [...new Set([...selected, ...hits])] : hits;
              const keys = bandItems.flatMap((i, n) => hitBox(i, box!) ? [bands[n].key] : []);
              selectBands(d.additive ? [...bandSelection, ...keys.filter(k => !bandSelection.some(b => sameKey(k, b)))] : keys);
          }
          box = null;
          return;
      }
      if (!d.moved) {
          cancel();
          if (d.toggle) choose(d.toggle, true);
          if (d.toggleBand) selectBands(bandSelection.filter(k=>!sameKey(k,d.toggleBand!)));
          return;
      }
      let next = data;
      if (d.duplicate) {
          const result = duplicateItems(next, d.items.filter(i => data.added.some(a => a.id === i.id)), key, scope, () => `added.${crypto.randomUUID()}`, d.delta);
          next = result.data;
          selected = result.ids;
      }
      else
          for (const i of d.items)
              next = patchItems(next, [i.id], draft[i.id] ?? {}, key, scope);
      if (d.duplicate)
          draft = {};
      const actions = d.handle ? bandResizeEdits(draft, d.bandKeys) : !d.duplicate ? moveBandSelection(plan, d.bandKeys, d.delta) : [];
      save(next, actions);
  }
  export function cancel() { drag = null; draft = {}; guides = []; box = null; onbandpreview([], [0, 0]); zonePreview = null; previewPage = null; clearTimeout(previewTimer); sequence++; }
  // Pointer capture retargets dblclick to the canvas host, so ask what lies under the cursor.
  export function doubleClick(p: ViewPoint): boolean { const under = document.elementFromPoint(p.ev.clientX, p.ev.clientY) ?? p.ev.target as Element, id = under.closest('[data-page-item]')?.getAttribute('data-page-item'), item = items.find(i => i.id === id); if (item) {
      const container = containerId(item);
      if (container && inside !== container) {
          inside = container;
          selected = [item.id];
          selectBands([]);
          return true;
      }
      editText(item);
      return true;
  } return false; }
  export function hasSelection() { return selected.length > 0; }
  export function clearSelection() { inside = null; selected = []; editing = null; cancel(); }
  function keydown(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey, k = e.key.toLowerCase();
      const paste = mod && k === 'v' && clipboard.length > 0;
      if (app.readOnly || unreadable || busy || editing || e.defaultPrevented || (!selected.length && !bandSelection.length && !paste)) return;
      if (mod && k === 'z') {
          e.preventDefault();
          e.stopPropagation();
          if (e.shiftKey)
              app.redo();
          else
              app.undo();
          return;
      }
      if (mod && k === 'a') {
          e.preventDefault();
          e.stopPropagation();
          selected = [...new Set(items.filter(i => !i.hidden).flatMap(i => containerSelection(items,i.id,inside) ?? [i.id]))];
          selectBands(bands.map(band=>band.key));
          return;
      }
      if (mod && ['c', 'x', 'v', 'd', 'g', 'b', 'i', 'u'].includes(k)) {
          e.preventDefault();
          e.stopPropagation();
          if (k === 'c' || k === 'x') {
              if (!canCopy()) return;
              clipboard = clone(chosen);
              if (k === 'x')
                  action('delete');
          }
          else if (k === 'v') {
              const temp = clone(data);
              for (const item of clipboard)
                  if (!temp.added.some(a => a.id === item.id))
                      temp.added.push({ id: item.id, kind: item.kind as 'text', scope: 'all' });
              const copied = duplicateItems(temp, clipboard, key, scope, () => `added.${crypto.randomUUID()}`);
              copied.data.added = copied.data.added.filter(a => data.added.some(old => old.id === a.id) || copied.ids.includes(a.id));
              selected = copied.ids;
              save(copied.data);
          }
          else if (k === 'd')
              duplicate();
          else if (k === 'g')
              action(e.shiftKey ? 'ungroup' : 'group');
          else {
              const prop = ({ b: 'bold', i: 'italic', u: 'underline' } as const)[k as 'b'];
              styleChange({ [prop]: !chosen[0]?.style?.[prop] });
          }
          return;
      }
      if (e.key === 'Enter' && chosen[0]) {
          e.preventDefault();
          e.stopPropagation();
          const id=(e.target as Element).closest('[data-page-item]')?.getAttribute('data-page-item');
          editText(items.find(item=>item.id===id)??chosen[0]);
          return;
      }
      if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if(drag){cancel();return;}
          cancel();
          if (inside) {
              const container = inside;
              inside = null;
              selected = container === 'map' ? ['map'] : items.filter(item=>containerId(item)===container).map(item=>item.id);
          } else selected = [];
          selectBands([]);
          return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          e.stopPropagation();
          action('delete');
          return;
      }
      const dirs: Record<string, [
          number,
          number
      ]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (dirs[e.key]) {
          e.preventDefault();
          e.stopPropagation();
          const delta = dirs[e.key].map(n => n * (e.shiftKey ? 5 : .5)) as [
              number,
              number
          ];
          let next = data;
          const moved:Record<string,Partial<PageItem>>={};
          for (const i of chosen.filter(movable)) {
              next = patchItems(next, [i.id], { x: i.x + delta[0], y: i.y + delta[1] }, key, scope);
              moved[i.id]={x:i.x+delta[0],y:i.y+delta[1]};
          }
          draft={...draft,...moved};
          save(next, moveBandSelection(plan, bandSelection, delta));
      }
  }
</script>

<!-- One stationary root: onMount moves the inspector and toolbar elsewhere, and Svelte
     removes a component by walking siblings from its first node. -->
<div class="page-items-root">
<div bind:this={inspector} data-page-item-controls data-has-selection={selected.length>0} data-ui>
 <ItemInspector selection={[...chosen.map(item=>({...item, added:data.added.some(a=>a.id===item.id), typed:typedValue(item,basePage?.items.find(i=>i.id===item.id)), typedSheet:typedSheetValue(item,basePage?.items.find(i=>i.id===item.id))})),...selectedBands]} {scope} disabled={busy||unreadable||app.readOnly} note={scopeLocked ? sheetScopeNote : note} hiddenItems={hidden} onscope={v=>{if(!scopeLocked || v==='sheet')scope=v;}} onchange={changeSelection} onaction={action} onrestore={id=>{const band=plan.strips.find(s=>`band:${keyId(s.key)}`===id);if(band)save(data,[{op:'show',strip:band.key}]);else patch({hidden:false},[id]);}} onadd={add} oncanvas={openSpot}/>
 {#if unreadable}<p role="status" class="faint small">This page design uses an unsupported version. It is kept unchanged.</p>{/if}
 {#each measured?.warnings??[] as warning}<p class="faint small" role="status">{warning}</p>{/each}
</div>
 <div bind:this={toolbarHost} data-text-edit-controls data-page-item-controls data-ui class="floating-text" style:left={`${toolbarAnchor.x}px`} style:top={`${toolbarAnchor.y}px`}>
 {#if chosen[0]?.style}<TextToolbar bind:this={textToolbar} ondone={editing ? ()=>inline?.finish() : undefined} placement={toolbarAnchor.placement} canField={canEdit(chosen[0])} onreset={()=>action('reset-item')} onstylesimilar={()=>action('style-similar')} disabled={busy||unreadable||app.readOnly} style={editing?.style??chosen[0].style??defaultStyle} onchange={styleChange} onfield={anchor=>{fieldAnchor=anchor;if(!canEdit(chosen[0])){note='This label is generated at print scale.';return;}inline?.rememberSelection();fieldsOpen=true;}} typed={typedValue(chosen[0],basePage?.items.find(i=>i.id===chosen[0].id))} onuselive={()=>action('use-live')} />{/if}
 <FieldMenu anchor={fieldAnchor} placement={toolbarAnchor.placement} open={fieldsOpen} fields={fieldNames.map(id=>({id,label:fieldLabels[id],value:pageFieldValues[id],sheetDependent:sheetFields.has(id)}))} oninsert={f=>{if(editing)inline?.insertField(f as FieldName);else if(chosen[0]&&canEdit(chosen[0]))patch({runs:[...(chosen[0].runs??[]),{field:f as FieldName}]});fieldsOpen=false;}} onclose={()=>fieldsOpen=false}/>
 </div>

{#if layers?.separated&&measured}<MeasuredLayer page={previewPage??measured} draft={previewPage?{}:visualDraft} editing={editing?.id??null}/>{/if}
<svg bind:this={overlay} data-page-items-overlay aria-label="Page items" class="items-overlay" role="group" width={plan.paper_mm[0]*6} height={plan.paper_mm[1]*6} viewBox={`0 0 ${plan.paper_mm.join(' ')}`}>
 {#each items.filter(i=>!i.hidden) as item (item.id)}
  <g data-page-item={item.id} transform={`rotate(${item.rotation??0} ${item.x} ${item.y})`}>
   {#if (!previewPage && visualDraft[item.id] && ['text','grainlabel','line','rect'].includes(item.kind)) || (!layers?.separated && data.added.some(a=>a.id===item.id))}
    {#if item.kind==='text'||item.kind==='grainlabel'}<foreignObject x={item.x} y={item.y} width={item.w} height={Math.max(item.h,100)}><div class="text-preview" style={`font-family:${fontFamilies[item.style?.font??'plex-sans']};font-size:${item.style?.size_mm??3}px;font-weight:${item.style?.bold?700:400};font-style:${item.style?.italic?'italic':'normal'};text-decoration:${item.style?.underline?'underline':'none'};line-height:${item.style?.line_height??1.2};color:${item.style?.color??'#111'};text-align:${item.style?.align??'left'}`}>{item.resolved??item.runs?.map(r=>'text'in r?r.text:`{${r.field}}`).join('')}</div></foreignObject>{:else if item.kind==='line'}<line x1={item.x} y1={item.y} x2={item.x+item.w} y2={item.y+item.h} stroke={item.stroke??'#111'} stroke-width="0.3"/>{:else if item.kind==='rect'}<rect x={item.x} y={item.y} width={item.w} height={item.h} stroke={item.stroke??'#111'} fill={item.fill??'none'} stroke-width="0.3"/>{/if}
   {/if}
   <rect style:pointer-events={unreadable||app.readOnly?'none':(item.id.startsWith('spotmarker.')||item.kind==='grainlabel')&&grainMode&&!altHeld?'none':item.kind==='marks'?'stroke':undefined} data-testid="page-item" data-item-id={item.id} class="hit" class:chosen={selected.includes(item.id)} class:overlap={!!item.overlaps?.length} x={item.x} y={item.y} width={Math.max(.5,item.w)} height={Math.max(.5,item.h)} role="button" tabindex={unreadable||app.readOnly?-1:0} aria-label={humanizeItem(item)} aria-pressed={selected.includes(item.id)} onfocus={()=>{if(!selected.includes(item.id))choose(item.id);}} />
   {#if selected.includes(item.id)&&movable(item)&&chosen.length+selectedBands.length===1&&editing?.id!==item.id}
    {#each handles.filter(handle=>!item.true_scale || item.kind==='scalebar' && (handle==='e'||handle==='w')) as handle}<rect class="handle" data-item-handle={handle} data-testid={`item-handle-${handle}`} x={item.x+(handle.includes('e')?item.w:handle.includes('w')?0:item.w/2)-.8} y={item.y+(handle.includes('s')?item.h:handle.includes('n')?0:item.h/2)-.8} width="1.6" height="1.6" role="button" tabindex="0" aria-label={`Resize ${humanizeItem(item)} ${handle}`} onkeydown={e=>{if(e.key.startsWith('Arrow')){e.preventDefault();e.stopPropagation();const n=e.shiftKey?5:.5;patch(resizeItem(item,handle,e.key==='ArrowLeft'?-n:e.key==='ArrowRight'?n:0,e.key==='ArrowUp'?-n:e.key==='ArrowDown'?n:0));}}}/>{/each}
    {#if isRotatable(item.kind)&&!item.true_scale}<line class="rotation-stem" x1={item.x+item.w/2} x2={item.x+item.w/2} y1={item.y} y2={item.y-4}/><circle class="handle" data-item-handle="rotate" data-testid="item-rotation" cx={item.x+item.w/2} cy={item.y-4} r="1.2" role="button" tabindex="0" aria-label={`Rotate ${humanizeItem(item)}`} onkeydown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();e.stopPropagation();patch({rotation:(item.rotation??0)+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?15:1)});}}}/>{/if}
   {/if}
  </g>
 {/each}
 {#if !editing&&(chosen.filter(movable).length+selectedBands.length>1||selectedBands.length>0)}
  <g aria-label="Selection handles">
   {#each handles as handle}<rect class="handle" data-item-handle={handle} data-testid={`selection-handle-${handle}`} x={selectionBounds.x+(handle.includes('e')?selectionBounds.w:handle.includes('w')?0:selectionBounds.w/2)-.8} y={selectionBounds.y+(handle.includes('s')?selectionBounds.h:handle.includes('n')?0:selectionBounds.h/2)-.8} width="1.6" height="1.6" role="button" tabindex="0" aria-label={`Resize selection ${handle}`} onkeydown={e=>{if(e.key.startsWith('Arrow')){e.preventDefault();e.stopPropagation();const n=e.shiftKey?5:.5,changed=resizeSelection([...chosen,...selectedBands],handle,e.key==='ArrowLeft'?-n:e.key==='ArrowRight'?n:0,e.key==='ArrowUp'?-n:e.key==='ArrowDown'?n:0,selectedBands.length>0);let next=data;for(const i of chosen)next=patchItems(next,[i.id],changed[i.id]??{},key,scope);save(next,bandResizeEdits(changed,bandSelection));}}}/>{/each}
  </g>
 {/if}
 {#if zoneRect}<line data-zone-edge class="zone-edge" x1={zoneRect[0]} x2={zoneRect[2]} y1={zonePreview??zoneRect[1]} y2={zonePreview??zoneRect[1]} role="slider" tabindex="0" aria-label="Detail zone edge" aria-valuemin={plan.params.margin_mm} aria-valuemax={plan.paper_mm[1]-plan.params.margin_mm-10} aria-valuenow={zonePreview??zoneRect[1]} onkeydown={e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();e.stopPropagation();const next=clone(data),y=Math.max(plan.params.margin_mm,Math.min(plan.paper_mm[1]-plan.params.margin_mm-10,zoneRect[1]+(e.key==='ArrowDown'?1:-1)*(e.shiftKey?5:.5)));next.zone??={positions:{}};next.zone.positions[data.template]={rect_mm:[zoneRect[0],y,zoneRect[2],zoneRect[3]]};next.fit_grains_around_items=true;save(next);}}}/>{/if}
 {#if box}<rect class="box" data-testid="selection-box" x={box.x} y={box.y} width={box.w} height={box.h}/>{/if}
 {#each guides as guide}<rect class="guide" data-testid={bandSelection.length?"alignment-guide":"item-alignment-guide"} x={guide.axis==='x'?guide.at-0.175:plan.sheet_bodies[page].body_rect_mm[0]} y={guide.axis==='y'?guide.at-0.175:plan.sheet_bodies[page].body_rect_mm[1]} width={guide.axis==='x'?0.35:plan.sheet_bodies[page].body_rect_mm[2]-plan.sheet_bodies[page].body_rect_mm[0]} height={guide.axis==='y'?0.35:plan.sheet_bodies[page].body_rect_mm[3]-plan.sheet_bodies[page].body_rect_mm[1]}/>{/each}
</svg>
{#if editing}<InlineText bind:this={inline} item={editing} values={pageFieldValues} oncommit={finishText} oncancel={()=>editing=null}/>{/if}
</div>
<style>
 .page-items-root{display:contents;}
 .floating-text{position:fixed;z-index:80;max-width:calc(100vw - 16px);}
 .text-preview{white-space:pre-wrap;overflow-wrap:break-word;pointer-events:none;}
 .items-overlay{position:absolute;inset:0;pointer-events:none;overflow:visible;}
 .hit{fill:transparent;stroke:transparent;stroke-width:.3;pointer-events:all;cursor:move;}
 .hit:hover{stroke:var(--accent);stroke-dasharray:1 1;}
 .hit.chosen,.hit:focus-visible{stroke:var(--accent);stroke-width:.5;outline:none;}
 .hit.overlap{stroke:var(--warning);stroke-dasharray:1 1;}
 .zone-edge{stroke:var(--accent);stroke-opacity:.35;stroke-width:.7;stroke-dasharray:2 2;pointer-events:stroke;cursor:ns-resize;}
 .handle{fill:white;stroke:var(--accent);stroke-width:.3;pointer-events:all;}
 .handle[data-item-handle="nw"],.handle[data-item-handle="se"]{cursor:nwse-resize;}
 .handle[data-item-handle="ne"],.handle[data-item-handle="sw"]{cursor:nesw-resize;}
 .handle[data-item-handle="n"],.handle[data-item-handle="s"]{cursor:ns-resize;}
 .handle[data-item-handle="e"],.handle[data-item-handle="w"]{cursor:ew-resize;}
 .handle[data-item-handle="rotate"]{cursor:grab;}
 .rotation-stem{stroke:var(--accent);stroke-width:.3;pointer-events:none;}
 .box{fill:var(--accent-soft);stroke:var(--accent);stroke-width:.3;}
 .guide{fill:var(--accent);pointer-events:none;}
</style>

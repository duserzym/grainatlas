<script lang="ts">
  import {mountBandPicture} from '../lib/print-band-picture';
  import type {PrintScreen} from '../lib/print-screen';
  import {PrintGesture} from '../lib/print-gesture';
  import type {PrintPageFrame} from '../lib/print-page-frame';
  import PrintPage from './PrintPage.svelte';
  import {createScreenPage, revokeScreenPage, screenPage} from '../lib/print-page-urls';
  import { onDestroy, tick, untrack } from 'svelte';
  import PageItemsEditor from './page-items/PageItemsEditor.svelte';
  import type { Box } from '../lib/page-items/geometry';
  import type { PrintItems } from '../lib/page-items/types';
  import type { StripEdit, SheetPlan, SheetStrip, SheetResult } from '../lib/core/types';
  import type { LayoutAction, GrainSelection } from '../lib/strip-edit';
  import type { BandSlot, LayoutGuide } from '../lib/strip-edit';
  import DropMarker from './layout-edit/DropMarker.svelte';
  import DragGhost from './layout-edit/DragGhost.svelte';
  import PageStrip from './layout-edit/PageStrip.svelte';
  import ArrangePage from './ArrangePage.svelte';
  import PanZoom from '../lib/canvas/PanZoom.svelte';
  import { CLICK_SLOP, type ViewPoint } from '../lib/canvas/gestures';
  import type { Grain, SheetBand, SheetRect, StripKey } from '../lib/core/types';
  import { bandImageKey, bandSlot, stepSlot, sheetRows, stripRefusal, targetRefusal, sectionScale, bandRect, cropRect, grainChanges, keyId, sameKey, snapGap, stripBlock, targetGrains, boxSelection, cornerScale, pageItems, paperGrains, moveBandSelection, moveSelectedGrains, snapBands, toggleGrainSelection, grainGroups, placeSelection, unplaceSelection, LABEL_MM } from '../lib/strip-edit';
  let { onempty = (_empty: boolean) => {}, viewportKey = '', onfit = (_key: string) => {}, onready = (_ready: boolean) => {}, pageFrame, screen, itemResult:requestedResult, itemControls, commitItems, itemBusy=false, placement = true, selectionMode = 'bands', announce = () => {}, edits = [], grainSelection = $bindable([]), onremove = () => {}, plan:requestedPlan, urls, page = $bindable(0), selected, select, edit, images, pictures = new Map<string,HTMLImageElement>(), grains, bounds, split, axis, cancelSplit, arrange = false, pages = [], selections = [], selectMany, snap = true, setSnap = () => {}, undo = () => {}, redo = () => {}, canUndo = false, canRedo = false, automatic = () => {} }: {
    onempty?:(empty:boolean)=>void; viewportKey?:string; onfit?:(key:string)=>void; onready?:(ready:boolean)=>void; pageFrame?:PrintPageFrame; screen?:PrintScreen|null; itemResult?: SheetResult; itemControls?: HTMLElement; commitItems?:(data:PrintItems,actions?:StripEdit[])=>Promise<void>; itemBusy?:boolean;
    placement?: boolean; selectionMode?: 'grains' | 'bands'; announce?: (message: string) => void; edits?: StripEdit[]; grainSelection?: GrainSelection[]; onremove?: (sheet: number) => void;
    arrange?: boolean; pages?: string[]; selections?: StripKey[]; selectMany?: (keys: StripKey[]) => void; snap?: boolean; setSnap?: (v: boolean) => void;
    undo?: () => void; redo?: () => void; canUndo?: boolean; canRedo?: boolean; automatic?: () => void;
    plan: SheetPlan; urls: string[]; page?: number; selected: StripKey | null; select: (key: StripKey | null) => void; edit: (e: LayoutAction, destination?: number, group?: string, delta?: [number, number]) => void;
    pictures?:Map<string,HTMLImageElement>; images: Record<string, string>; grains: Record<string, Grain[]>; bounds: Record<string, SheetRect>; split: boolean; axis: 'x' | 'y'; cancelSplit: () => void;
  } = $props();
  export function pageItemStatus() { return itemEditor?.status() ?? ''; }
  let itemEditor = $state<ReturnType<typeof PageItemsEditor>>();
  let itemBandPreview=$state<{keys:StripKey[];delta:[number,number];boxes?:Record<string,Box>}>({keys:[],delta:[0,0]});
  let itemBackground=$state<{page:number;source:string;url:string;owner?:PrintScreen|null}|null>(null);
  let pageReady=$state(false);
  let arrangeReady=$state(false);
  let displayedPage=$state('');
  let displayedSource=$state('');
  const pageCurrent=$derived(displayedPage===`Page ${page+1}`);
  const gesture=new PrintGesture();
  let plan=$state.raw(untrack(()=>requestedPlan)),itemResult=$state.raw(untrack(()=>requestedResult));
  $effect(()=>{
    const layout=requestedPlan,result=requestedResult,slot={};
    gesture.defer(slot,()=>{plan=layout;itemResult=result;});
    return ()=>gesture.forget(slot);
  });
  function background(svg:string|null,source:string){
    if(svg===null && itemBackground?.source!==source)return;
    const owner=screen ?? screenPage(urls[page])?.screen;
    if(itemBackground?.source===source && svg===lastBackground && itemBackground.owner===owner)return;
    lastBackground=svg;const old=itemBackground?.url;
    itemBackground=svg?{page,source,owner,url:createScreenPage(svg,owner)}:null;
    if(old)void tick().then(()=>revokeScreenPage(old));
  }
  const hasItemEditor=$derived(!!plan.params.template && (plan.params.planner_version ?? 0)>=3 && !!itemResult && !!itemControls && !!commitItems && !split);
  const labelledFrameReady=$derived.by(()=>{requestedResult;return !screen || !!screen.page(page);});
  let lastBackground:string|null=null;
  // The old paper stays mounted during a handoff. Its empty-page offer belongs
  // to that paper until the replacement background has actually committed.
  const backgroundCurrent=$derived(hasItemEditor ? itemBackground?.source===itemResult?.pages[page] && displayedSource===itemBackground?.url : displayedSource===urls[page]);
  $effect(()=>{
    if(!arrange && pageReady && pageCurrent && backgroundCurrent) {
      const empty=plan.sheet_bodies.length>1 && !plan.strips.some(s=>!s.hidden && s.sheet===page);
      untrack(()=>onempty(empty));
    }
  });
  onDestroy(()=>{if(itemBackground)revokeScreenPage(itemBackground.url);});
  let fittedViewport = $state<string | null>(null);
  const viewportReady = $derived(fittedViewport === viewportKey);
  $effect(() => { const ready = arrange ? arrangeReady : pageReady && pageCurrent && backgroundCurrent && viewportReady && plan === requestedPlan && itemResult === requestedResult; untrack(() => onready(ready)); });
  function fitted(key: string) { fittedViewport = key; onfit(key); }
  const PX = 6;
  let panzoom = $state<ReturnType<typeof PanZoom>>();
  type Drag = { strip: SheetStrip; keys: StripKey[]; band?: SheetBand; edge?: number; corner?: number; previewScale?: number; start: [number, number]; screen: [number, number]; origin: [number, number]; delta: [number, number]; rect?: SheetRect; splitAt?: number | null; moved: boolean; selectedGrains?: GrainSelection[]; slot?: BandSlot; target?: StripKey; onBand?: boolean; onSheet?: boolean; refused?: string; pointer?: [number, number]; guides?: LayoutGuide[] };
  let drag = $state<Drag | null>(null);
  let box = $state<{ start: [number, number]; end: [number, number]; additive: boolean } | null>(null);
  let pickup = $state<{ strip: SheetStrip; grains?: GrainSelection[]; keys: StripKey[]; slot: BandSlot } | null>(null);
  let keyboardCrop = $state<{ band: SheetBand; edge: number; rect: SheetRect } | null>(null);
  const strips = $derived(plan.strips.filter(s => !s.hidden && s.sheet === page));
  const dropSlot = $derived(drag?.moved && drag.edge === undefined && drag.corner === undefined && !split ? drag.slot : pickup?.slot);
  const refusedDrop = $derived(drag?.refused ?? (pickup ? targetRefusal(plan, pickup.slot.sheet, pickup.slot.row) ?? undefined : undefined));
  const grainLookup = $derived(Object.fromEntries(Object.entries(grains).map(([area, items]) => [area, new Map(items.map(g => [g.id, g]))])));
  const scale = (s: SheetStrip) => sectionScale(plan, s, edits);
  const activeKeys = () => selections.length ? selections : selected ? [selected] : [];
  const grainPictures=$derived(paperGrains(plan,grains,edits));
  const grainChosen = (area: string, id: string) => grainSelection.some(g => g.area === area && g.grain === id);
  let arrangeView = $state<ReturnType<typeof ArrangePage>>();
  export function itemsSelected() { return itemEditor?.hasSelection() ?? false; }
  export function active() { return gesture.active || !!pickup || !!keyboardCrop || !!arrangeView?.active(); }
  export function cancel() { itemEditor?.cancel(); drag = null; box = null; pickup = null; keyboardCrop = null; arrangeView?.cancel(); gesture.end(); }
  export function zoomBy(value: number) { panzoom?.zoomBy(value); }
  export function fitAll() { panzoom?.fitAll(); }
  export function unplace() { if (selectionMode !== 'grains' || !grainSelection.length) return false; edit(unplaceSelection(grainSelection)); return true; }
  export function nudgeSelection(direction: [number, number], large = false) {
    const delta: [number, number] = [direction[0] * (large ? 5 : 0.5), direction[1] * (large ? 5 : 0.5)];
    const action = selectionMode === 'grains' ? moveSelectedGrains(plan, grainSelection, grains, delta, page, edits) : moveBandSelection(plan, activeKeys(), delta);
    if (!action.length) return;
    edit(action, undefined, JSON.stringify([selectionMode === 'grains' ? grainSelection : activeKeys(), delta]), delta);
  }
  function setBands(keys: StripKey[]) { if (selectMany) selectMany(keys); else select(keys[0] ?? null); }
  function startBox(p: ViewPoint) { box = { start: [p.x / PX, p.y / PX], end: [p.x / PX, p.y / PX], additive: p.ev.shiftKey || p.ev.metaKey || p.ev.ctrlKey }; return true; }
  function pressPage(p: ViewPoint) { if(!viewportReady || !pageCurrent)return true;gesture.begin();const el = p.ev.target as Element; if (split || el.closest('[data-grain], [data-edge], [data-corner]')) { itemEditor?.clearSelection(); return press(p); } return itemEditor?.press(p) || press(p); }
  function releasePage(p:ViewPoint) { try { if(itemEditor?.active())itemEditor.release(p);else release(p); } finally { gesture.end(); } }
  function press(p: ViewPoint) {
    const el = (p.ev.target as Element).closest('[data-strip]');
    const s = strips.find(s => keyId(s.key) === el?.getAttribute('data-strip'));
    if (!s) return split ? false : startBox(p);
    const band = s.bands.find(b => keyId(b.key) === (p.ev.target as Element).closest('[data-band]')?.getAttribute('data-band'));
    const edgeAttr = (p.ev.target as Element).getAttribute('data-edge'), cornerAttr = (p.ev.target as Element).getAttribute('data-corner');
    const grainId = (p.ev.target as Element).closest('[data-grain]')?.getAttribute('data-grain');
    const additive = p.ev.shiftKey || p.ev.metaKey || p.ev.ctrlKey;
    if (selectionMode === 'grains' && !grainId && edgeAttr === null && cornerAttr === null && !split) return startBox(p);
    let keys = activeKeys();
    if (grainId && selectionMode === 'grains') { grainSelection = toggleGrainSelection(grainSelection, { area: s.area, grain: grainId }, additive); keys = strips.filter(s => s.bands.some(b => b.grains.some(id => grainChosen(s.area, id)))).map(s => s.key); setBands(keys); }
    else {
      const has = keys.some(k => sameKey(k, s.key));
      keys = additive ? has ? keys.filter(k => !sameKey(k, s.key)) : [...keys, s.key] : has ? keys : [s.key];
      setBands(keys);
    }
    const refused = stripRefusal(plan, s); if (refused) { announce(refused); return true; }
    drag = { strip: s, keys, band, edge: edgeAttr === null ? undefined : Number(edgeAttr), corner: cornerAttr === null ? undefined : Number(cornerAttr), selectedGrains: grainId && selectionMode === 'grains' ? [...grainSelection] : undefined, start: [p.x / PX, p.y / PX], screen: [p.ev.clientX, p.ev.clientY], origin: [...s.origin_mm], delta: [0, 0], rect: band ? [...band.mosaic_rect_um] : undefined, moved: false };
    if (split && band) update(p);
    return true;
  }
  function update(p: ViewPoint) {
    if (box) { box.end = [p.x / PX, p.y / PX]; return; }
    if (!drag) return;
    const d = drag, k = scale(d.strip), dx = p.x / PX - d.start[0], dy = p.y / PX - d.start[1];
    d.moved ||= Math.hypot(p.ev.clientX - d.screen[0], p.ev.clientY - d.screen[1]) > CLICK_SLOP;
    if (split && d.band) {
      const b = d.band, a = axis === 'x' ? 0 : 1, r = bandRect(d.strip, b, k);
      const value = b.mosaic_rect_um[a] + ((a === 0 ? p.x : p.y) / PX - r[a]) * k;
      d.splitAt = snapGap(value, a, a === 0 ? [b.mosaic_rect_um[1], b.mosaic_rect_um[3]] : [b.mosaic_rect_um[0], b.mosaic_rect_um[2]], targetGrains(plan, d.strip.area, grains), b.mosaic_rect_um[a] + 0.001, b.mosaic_rect_um[a + 2] - 0.001);
    } else if (d.corner !== undefined) d.previewScale = cornerScale(k, d.strip.size_mm, [dx, dy], d.corner);
    else if (d.band && d.edge !== undefined) d.rect = cropRect(d.band.mosaic_rect_um, d.edge, d.band.mosaic_rect_um[d.edge] + (d.edge % 2 === 0 ? dx : dy) * k, bounds[d.strip.area] ?? d.band.mosaic_rect_um, targetGrains(plan, d.strip.area, grains));
    else {
      d.pointer = [p.ev.clientX, p.ev.clientY];
      const selectionRects = d.selectedGrains ? grainPictures.filter(g => d.selectedGrains!.some(s => s.area === g.area && s.grain === g.grain)).map(g => g.rect) : undefined;
      const snapped = snapBands(plan, d.keys, [dx, dy], snap && !p.ev.altKey ? 2 : 0, selectionRects);
      d.delta = snapped.delta; d.guides = snapped.guides;
      d.origin = [d.strip.origin_mm[0] + d.delta[0], d.strip.origin_mm[1] + d.delta[1]];
      const thumb = document.elementFromPoint(p.ev.clientX, p.ev.clientY)?.closest('[data-sheet]');
      if (thumb) {
        const sheet = Number(thumb.getAttribute('data-sheet'));
        d.slot = { sheet, row: sheetRows(plan, sheet).length, index: 0 }; d.target = undefined; d.onBand = false; d.onSheet = true;
        d.refused = targetRefusal(plan, sheet) ?? undefined;
      } else {
        d.onSheet = false;
        const rows = sheetRows(plan, page), body = plan.sheet_bodies[page].body_rect_mm, x = p.x / PX, y = p.y / PX;
        d.refused = y < body[1] ? 'Header cannot hold bands' : x < body[0] || x > body[2] || y > body[3] ? 'Drop inside the page body or on a page thumbnail' : undefined;
        let row = rows.findIndex(row => y <= Math.max(...row.map(s => s.origin_mm[1] + s.size_mm[1])) + 1.25);
        if (row < 0) row = rows.length;
        const members = rows[row] ?? []; let index = members.findIndex(s => x < s.origin_mm[0] + s.size_mm[0] / 2); if (index < 0) index = members.length;
        d.slot = { sheet: page, row, index };
        const target = members.find(s => !d.keys.some(k => sameKey(k, s.key)) && x >= s.origin_mm[0] && x <= s.origin_mm[0] + s.size_mm[0] && y >= s.origin_mm[1]);
        d.target = target?.key; d.onBand = !!target;
        if (target) d.refused ??= stripRefusal(plan, target) ?? undefined;
      }
      if (d.moved) announce(d.refused ?? `Page ${d.slot.sheet + 1}, row ${d.slot.row + 1}. Alt disables snap. Escape cancels.`);
    }
  }
  function release(p: ViewPoint) {
    if (p.ev.type === 'pointercancel') { cancel(); return; }
    if (box) {
      const b = box; box = null;
      const r: SheetRect = [Math.min(b.start[0], p.x / PX), Math.min(b.start[1], p.y / PX), Math.max(b.start[0], p.x / PX), Math.max(b.start[1], p.y / PX)];
      const hits = boxSelection(plan, page, r, grains, edits);
      if (selectionMode === 'grains') grainSelection = b.additive ? [...new Map([...grainSelection, ...hits.grains].map(g => [g.area + '/' + g.grain, g])).values()] : hits.grains;
      if (selectionMode === 'grains') setBands(hits.bands);
      else setBands(b.additive ? [...new Map([...activeKeys(), ...hits.bands].map(k => [keyId(k), k])).values()] : hits.bands);
      announce(`${selectionMode === 'grains' ? grainSelection.length : hits.bands.length} ${selectionMode} selected`); return;
    }
    if (!drag) return;
    update(p); const d = drag; drag = null;
    if (split && d.band) { if (d.splitAt != null) edit({ op: 'split', band: d.band.key, axis, at_um: d.splitAt }); cancelSplit(); }
    else if (d.corner !== undefined && d.previewScale && d.moved) edit({ op: 'scale_section', strips: d.keys.length ? d.keys : [d.strip.key], um_per_mm: d.previewScale });
    else if (d.band && d.edge !== undefined && d.rect && d.moved) edit({ op: 'crop', band: d.band.key, mosaic_rect_um: d.rect });
    else if (d.moved && d.slot) {
      if (d.refused) { announce(d.refused); return; }
      if (d.selectedGrains?.length) {
        const actions = d.target ? grainGroups(d.selectedGrains).map((group): StripEdit => ({ op: 'move_grains', ...group, to: { strip: d.target! } })) : d.onSheet ? placeSelection(d.selectedGrains, d.slot.sheet) : moveSelectedGrains(plan, d.selectedGrains, grains, d.delta, d.slot.sheet, edits);
        edit(actions, d.slot.sheet);
      } else if (d.onSheet && d.keys.length === 1) edit({ op: 'move', strip: d.keys[0], sheet: d.slot.sheet }, d.slot.sheet);
      else if (placement && d.keys.length === 1 && d.onBand && !p.ev.altKey) edit({ op: 'place', strip: d.strip.key, ...d.slot }, d.slot.sheet);
      else edit(moveBandSelection(plan, d.keys, d.slot.sheet === page ? d.delta : [0, 0], d.slot.sheet), d.slot.sheet);
    }
  }
  function previewScale(s: SheetStrip) { return drag?.corner !== undefined && sameKey(drag.strip.key, s.key) ? drag.previewScale ?? scale(s) : scale(s); }
  function previewStrip(s: SheetStrip): SheetStrip {
    const ratio = scale(s) / previewScale(s);
    return ratio === 1 ? s : { ...s, transform: { scale: (s.transform?.scale ?? 1) * ratio, rotation_deg: s.transform?.rotation_deg ?? 0 } };
  }
  function visibleBand(s: SheetStrip, b: SheetBand): SheetRect {
    const r = bandRect(s, b, previewScale(s));
    if (keyboardCrop && sameKey(keyboardCrop.band.key, b.key)) {
      const k = scale(s), cr = keyboardCrop.rect;
      return [r[0] + (cr[0] - b.mosaic_rect_um[0]) / k, r[1] + (cr[1] - b.mosaic_rect_um[1]) / k, r[0] + (cr[2] - b.mosaic_rect_um[0]) / k, r[1] + (cr[3] - b.mosaic_rect_um[1]) / k];
    }
    if (drag?.band && sameKey(drag.band.key, b.key) && drag.edge !== undefined && drag.rect) {
      return [r[0] + (drag.rect[0] - b.mosaic_rect_um[0]) / scale(drag!.strip), r[1] + (drag.rect[1] - b.mosaic_rect_um[1]) / scale(drag!.strip),
        r[0] + (drag.rect[2] - b.mosaic_rect_um[0]) / scale(drag!.strip), r[1] + (drag.rect[3] - b.mosaic_rect_um[1]) / scale(drag!.strip)];
    }
    return r;
  }
  function itemKey(event: KeyboardEvent, strip: SheetStrip, grain?: Grain) {
    if ((event.metaKey || event.ctrlKey) || event.altKey) return;
    const keys = [' ', 'Enter', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Delete', 'Backspace', 'l', 'L'];
    if (!keys.includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (!activeKeys().some(k => sameKey(k, strip.key))) setBands([strip.key]);
    if (event.key === 'Delete' || event.key === 'Backspace') { unplace(); return; }
    if (event.key.toLowerCase() === 'l') {
      edit({ op: 'lock', target: { strips: sheetRows(plan, strip.sheet).find(row => row.some(s => sameKey(s.key, strip.key)))?.map(s => s.key) ?? [strip.key] }, locked: !stripRefusal(plan, strip) }); return;
    }
    if (event.key === 'Escape') { cancel(); announce('Move cancelled'); return; }
    if (event.key === ' ' && !pickup) {
      const refusal = stripRefusal(plan, strip); if (refusal) { announce(refusal); return; }
      if (grain) {
        const ref = { area: strip.area, grain: grain.id };
        if (event.shiftKey) { grainSelection = toggleGrainSelection(grainSelection, ref, true); announce(`${grainSelection.length} grains selected`); return; }
        if (!grainChosen(strip.area, grain.id)) grainSelection = [ref];
      }
      pickup = { strip, keys: activeKeys(), grains: grain ? [...grainSelection] : undefined, slot: bandSlot(plan, strip) };
      announce(`${grain ? `${grainSelection.length} grains` : 'Band'} picked up. Arrows choose a row or slot; Page Up and Page Down choose sheets; Enter drops; Escape cancels.`);
      return;
    }
    if (!pickup) {
      const direction: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (direction[event.key]) nudgeSelection(direction[event.key], event.shiftKey);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      const p = pickup, refused = targetRefusal(plan, p.slot.sheet, p.slot.row);
      if (refused) { announce(refused); return; }
      if (p.grains) {
        const members = sheetRows(plan, p.slot.sheet)[p.slot.row];
        const target = members?.[Math.min(p.slot.index, members.length - 1)];
        if (target && target.sample !== p.strip.sample) { announce('Grains must stay with their sample; choose a new row or sheet'); return; }
        edit(grainGroups(p.grains).map((group): StripEdit => ({ op: 'move_grains', ...group, to: target ? { strip: target.key } : { sheet: p.slot.sheet } })), p.slot.sheet);
      } else edit(p.keys.map((strip, i): StripEdit => ({ op: 'place', strip, ...p.slot, index: p.slot.index + i })), p.slot.sheet);
      pickup = null; return;
    }
    pickup.slot = stepSlot(plan, pickup.slot, event.key, pickup.grains ? [] : pickup.keys);
    announce(targetRefusal(plan, pickup.slot.sheet, pickup.slot.row) ?? `Sheet ${pickup.slot.sheet + 1}, row ${pickup.slot.row + 1}, slot ${pickup.slot.index + 1}. Enter drops.`);
  }
  function cropKey(event: KeyboardEvent, strip: SheetStrip, band: SheetBand, edge: number) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { keyboardCrop = null; announce('Crop cancelled'); return; }
    const refused = stripRefusal(plan, strip); if (refused) { announce(refused); return; }
    if (event.key === 'Enter') { if (keyboardCrop) edit({ op: 'crop', band: band.key, mosaic_rect_um: keyboardCrop.rect }); keyboardCrop = null; return; }
    const rect: SheetRect = keyboardCrop && sameKey(keyboardCrop.band.key, band.key) ? [...keyboardCrop.rect] : [...band.mosaic_rect_um];
    const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const gs = targetGrains(plan, strip.area, grains), axis = edge % 2 as 0 | 1;
    const limits = bounds[strip.area] ?? band.mosaic_rect_um;
    const gaps = [limits[axis], limits[axis + 2], ...gs.flatMap(g => [g.bbox_um[axis], g.bbox_um[axis + 2]])].sort((a, b) => a - b);
    const next = event.shiftKey ? rect[edge] + direction * 50 : direction > 0 ? gaps.find(v => v > rect[edge] + 0.001) : [...gaps].reverse().find(v => v < rect[edge] - 0.001);
    if (next !== undefined) keyboardCrop = { band, edge, rect: cropRect(rect, edge, next, limits, gs) };
    announce('Crop preview updated at the same scale. Enter applies; Escape cancels.');
  }
  function cornerKey(event: KeyboardEvent, strip: SheetStrip) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { cancel(); return; }
    const bigger = event.key === 'ArrowRight' || event.key === 'ArrowDown';
    edit({ op: 'scale_section', strips: activeKeys().length ? activeKeys() : [strip.key], um_per_mm: scale(strip) / (bigger ? 1.05 : 0.95) });
  }
  function rectStyle(r: SheetRect) { return `left:${r[0] * PX}px;top:${r[1] * PX}px;width:${(r[2] - r[0]) * PX}px;height:${(r[3] - r[1]) * PX}px`; }
</script>

{#if arrange && selectMany}
  <ArrangePage {onempty} {viewportKey} {onfit} onready={value=>arrangeReady=value} {pageFrame} {screen} bind:this={arrangeView} {plan} {pages} {urls} bind:page {selections} select={selectMany} {edit} {snap} {setSnap} {undo} {redo} {canUndo} {canRedo} {automatic}/>
{:else}
<div class="editor-view">
  <div class="page-rail">
    <PageStrip pages={pageItems(plan)} current={page} onselect={i => page = i} onadd={at => edit({ op: 'add_sheet', at }, at)} {onremove} onmove={(from, to) => edit({ op: 'move_sheet', from, to }, to)} onlock={(sheet, locked) => edit({ op: 'lock', target: { sheet }, locked })}>
      {#snippet thumbnail(item)}<PrintPage src={urls[item.index]} alt="" class={`${dropSlot?.sheet === item.index ? 'drop' : ''} ${refusedDrop && dropSlot?.sheet === item.index ? 'refused' : ''}`} />{/snippet}
    </PageStrip>
  </div>
  <div class="paper-view" data-print-pending={!pageCurrent || undefined}>
    {#if !pageCurrent}<p class="drop-feedback glass panel small" role="status">Preparing Page {page+1}</p>{/if}
    <p id="layout-move-instructions" class="sr-only">Space picks up. Arrows choose a row or position. Page Up and Page Down choose sheets. Enter drops. Escape cancels. Shift or Cmd click adds to selection. Drag empty paper to box select; Space drag pans. Delete unplaces selected grains. Shift Space adds a grain. L locks the row.</p>
    {#if drag?.moved && drag.pointer && drag.edge === undefined && !split}
      <DragGhost label={drag.refused ?? `${drag.selectedGrains ? `${drag.selectedGrains.length} grains` : 'Band'} · sheet ${(drag.slot?.sheet ?? page) + 1}`} x={drag.pointer[0]} y={drag.pointer[1]} />
      <div class="drop-feedback"><DropMarker kind={drag.slot?.sheet !== page ? 'sheet' : drag.target ? 'band' : 'row'} refused={drag.refused} /></div>
    {/if}
    <PanZoom layoutKey={viewportKey} onfit={fitted} bind:this={panzoom} w={plan.paper_mm[0] * PX} h={plan.paper_mm[1] * PX} fitKey={plan.paper_mm.join(',')} label="Strip editor" gestures={{ onpress: pressPage, ondrag: p => itemEditor?.active() ? itemEditor.update(p) : update(p), onrelease: releasePage, oncancel: cancel, canNudge: () => !selected && !itemEditor?.hasSelection(), ondblclick: p => pageCurrent && (itemEditor?.doubleClick(p) || !!(p.ev.target as Element).closest('[data-strip]')) }}>
      <PrintPage {viewportReady} frame={pageFrame} {gesture} onready={v=>pageReady=v} ondisplay={(label,source)=>{displayedPage=label;displayedSource=source;}} class="page" src={hasItemEditor ? itemBackground?.page===page ? itemBackground.url : '' : urls[page]} alt="Page {page + 1}" width={plan.paper_mm[0] * PX} height={plan.paper_mm[1] * PX} data-testid="page" />
      {#if drag?.moved && !drag.selectedGrains && !split && drag.strip.bands.every(b=>pictures.has(images[bandImageKey(b)]))}
        {@const old = stripBlock(drag.strip)}
        <div class="erase" style={rectStyle(old)}></div>
        {#each drag.strip.bands as band}
          {@const r = bandRect({ ...drag.strip, origin_mm: drag.origin }, band, previewScale(drag!.strip))}
          {@const crop = drag.band && sameKey(drag.band.key, band.key) && drag.rect ? drag.rect : band.mosaic_rect_um}
          {@const cr: SheetRect = [r[0] + (crop[0] - band.mosaic_rect_um[0]) / scale(drag!.strip), r[1] + (crop[1] - band.mosaic_rect_um[1]) / scale(drag!.strip), r[0] + (crop[2] - band.mosaic_rect_um[0]) / scale(drag!.strip), r[1] + (crop[3] - band.mosaic_rect_um[1]) / scale(drag!.strip)]}
          <div class="band-preview" style={rectStyle(cr)} use:mountBandPicture={{picture:pictures.get(images[bandImageKey(band)])!,style:`position:absolute;left:${(r[0] - cr[0]) * PX}px;top:${(r[1] - cr[1]) * PX}px;width:${(r[2] - r[0]) * PX}px;height:${(r[3] - r[1]) * PX}px`}}></div>
        {/each}
      {/if}
      {#each strips.filter(s=>itemBandPreview.keys.some(k=>sameKey(k,s.key)) && s.bands.every(b=>pictures.has(images[bandImageKey(b)]))) as s (keyId(s.key))}
        <div class="erase" style={rectStyle(stripBlock(s))}></div>
        {#each s.bands as band}
          {@const original=stripBlock(s)}
          {@const target=itemBandPreview.boxes?.[`band:${keyId(s.key)}`]}
          {@const ratio=target?target.w/(original[2]-original[0]):1}
          {@const br=bandRect(s,band,scale(s))}
          {@const r:[number,number,number,number]=target?[target.x+(br[0]-original[0])*ratio,target.y+(br[1]-original[1])*ratio,target.x+(br[2]-original[0])*ratio,target.y+(br[3]-original[1])*ratio]:[br[0]+itemBandPreview.delta[0],br[1]+itemBandPreview.delta[1],br[2]+itemBandPreview.delta[0],br[3]+itemBandPreview.delta[1]]}
          <div class="band-preview" style={rectStyle(r)} use:mountBandPicture={{picture:pictures.get(images[bandImageKey(band)])!,style:'width:100%;height:100%'}}></div>
        {/each}
      {/each}
      <svg class="overlay" width={plan.paper_mm[0] * PX} height={plan.paper_mm[1] * PX} viewBox={`0 0 ${plan.paper_mm.join(' ')}`} aria-label="Strip boxes">
        <rect class="body" x={plan.sheet_bodies[page]?.body_rect_mm[0]} y={plan.sheet_bodies[page]?.body_rect_mm[1]} width={(plan.sheet_bodies[page]?.body_rect_mm[2] ?? 0) - (plan.sheet_bodies[page]?.body_rect_mm[0] ?? 0)} height={(plan.sheet_bodies[page]?.body_rect_mm[3] ?? 0) - (plan.sheet_bodies[page]?.body_rect_mm[1] ?? 0)} />
        {#each strips as s (keyId(s.key))}
          {@const moving = drag?.moved && !drag.selectedGrains && sameKey(drag.strip.key, s.key) && drag.edge === undefined && !split}
          {@const movedRect = stripBlock(previewStrip(s), drag?.moved && drag.keys.some(k => sameKey(k, s.key)) && !drag.selectedGrains && drag.edge === undefined && drag.corner === undefined ? [s.origin_mm[0] + drag.delta[0], s.origin_mm[1] + drag.delta[1]] : itemBandPreview.keys.some(k=>sameKey(k,s.key)) ? [s.origin_mm[0]+itemBandPreview.delta[0],s.origin_mm[1]+itemBandPreview.delta[1]] : s.origin_mm)}
          {@const itemBox=itemBandPreview.boxes?.[`band:${keyId(s.key)}`]}
          {@const r=itemBox?[itemBox.x,itemBox.y,itemBox.x+itemBox.w,itemBox.y+itemBox.h]:movedRect}
          {#if drag?.moved && !drag.selectedGrains && sameKey(drag.strip.key, s.key) && !split}<text class="moving-label" x={drag!.origin[0]} y={drag!.origin[1] + 3.1}>{s.sample} · {s.label}</text>{/if}
          <g data-strip={keyId(s.key)}>
            <rect data-testid="strip-block" data-grain-count={s.bands.reduce((n, b) => n + b.grains.length, 0)} data-section-scale={scale(s)} class="block" class:selected={activeKeys().some(k => sameKey(k, s.key))} aria-pressed={activeKeys().some(k => sameKey(k, s.key))} class:locked={!!stripRefusal(plan, s)} role="button" tabindex="0" aria-label={`Band ${s.label || s.area}, row ${bandSlot(plan, s).row + 1}`} aria-roledescription="movable band" aria-describedby="layout-move-instructions" data-layout-keyboard onkeydown={e => itemKey(e, s)} x={r[0]} y={r[1]} width={r[2] - r[0]} height={r[3] - r[1]} />
            {#if selectionMode === 'grains'}
              {#each s.bands as b}
                {@const br = bandRect(s, b, scale(s))}
                {#each b.grains.map(id => grainLookup[s.area]?.get(id)).filter((g): g is Grain => !!g) as grain (grain.id)}
                  <rect data-testid="layout-grain" data-grain={grain.id} data-band={keyId(b.key)} data-layout-keyboard class="grain" class:chosen={grainChosen(s.area, grain.id)} role="button" tabindex="0" aria-roledescription="movable grain" aria-label={`Grain ${grain.label ?? grain.number}`} aria-describedby="layout-move-instructions" onkeydown={e => itemKey(e, s, grain)} x={br[0] + (grain.bbox_um[0] - b.mosaic_rect_um[0]) / scale(s)} y={br[1] + (grain.bbox_um[1] - b.mosaic_rect_um[1]) / scale(s)} width={(grain.bbox_um[2] - grain.bbox_um[0]) / scale(s)} height={(grain.bbox_um[3] - grain.bbox_um[1]) / scale(s)} />
                {/each}
              {/each}
            {/if}
            {#if activeKeys().some(k => sameKey(k, s.key))}
              {#each s.bands as b (keyId(b.key))}
                {@const br = visibleBand(s, b)}
                <g data-band={keyId(b.key)}>
                  <rect class="band" class:splitting={split} class:grain-mode={selectionMode === 'grains'} data-testid="strip-band" x={br[0]} y={br[1]} width={br[2] - br[0]} height={br[3] - br[1]} />
                </g>
              {/each}
            {/if}
          </g>
        {/each}
        {#if box}
          <rect data-testid="selection-box" class="selection-box" x={Math.min(box.start[0], box.end[0])} y={Math.min(box.start[1], box.end[1])} width={Math.abs(box.end[0] - box.start[0])} height={Math.abs(box.end[1] - box.start[1])} />
        {/if}
        {#each drag?.guides ?? [] as guide}
          <rect data-testid="alignment-guide" class="guide" x={guide.axis === 0 ? guide.at - 0.175 : plan.sheet_bodies[page].body_rect_mm[0]} y={guide.axis === 1 ? guide.at - 0.175 : plan.sheet_bodies[page].body_rect_mm[1]} width={guide.axis === 0 ? 0.35 : plan.sheet_bodies[page].body_rect_mm[2] - plan.sheet_bodies[page].body_rect_mm[0]} height={guide.axis === 1 ? 0.35 : plan.sheet_bodies[page].body_rect_mm[3] - plan.sheet_bodies[page].body_rect_mm[1]} />
        {/each}
        {#if dropSlot && dropSlot.sheet === page}
          {@const rows = sheetRows(plan, page)}
          {@const row = rows[dropSlot.row]}
          {@const body = plan.sheet_bodies[page].body_rect_mm}
          {#if row}
            {@const member = row[dropSlot.index]}
            {@const x = member ? member.origin_mm[0] - 1.25 : row[row.length - 1].origin_mm[0] + row[row.length - 1].size_mm[0] + 1.25}
            <line class="insertion" class:refused={!!refusedDrop} x1={x} x2={x} y1={row[0].origin_mm[1]} y2={Math.max(...row.map(s => s.origin_mm[1] + s.size_mm[1]))} />
          {:else}
            {@const y = rows.length ? Math.max(...strips.map(s => s.origin_mm[1] + s.size_mm[1])) + 1.25 : body[1]}
            <line class="insertion" class:refused={!!refusedDrop} x1={body[0]} x2={body[2]} y1={y} y2={y} />
          {/if}
        {/if}
        {#if drag?.band && drag.rect && drag.edge !== undefined}
          {@const br = bandRect(drag.strip, drag.band, scale(drag!.strip))}
          {#each grainChanges(drag.band.mosaic_rect_um, drag.rect, targetGrains(plan, drag.strip.area, grains)).leaving as grain}
            <rect data-testid="grain-leaving" class="leaving" x={br[0] + (grain.bbox_um[0] - drag.band.mosaic_rect_um[0]) / scale(drag!.strip)} y={br[1] + (grain.bbox_um[1] - drag.band.mosaic_rect_um[1]) / scale(drag!.strip)} width={(grain.bbox_um[2] - grain.bbox_um[0]) / scale(drag!.strip)} height={(grain.bbox_um[3] - grain.bbox_um[1]) / scale(drag!.strip)} />
          {/each}
        {/if}
        {#if split && drag?.band && drag.splitAt != null}
          {@const br = bandRect(drag.strip, drag.band, scale(drag!.strip))}
          {@const at = (drag.splitAt - drag.band.mosaic_rect_um[axis === 'x' ? 0 : 1]) / scale(drag!.strip)}
          <line class="split" x1={axis === 'x' ? br[0] + at : br[0]} x2={axis === 'x' ? br[0] + at : br[2]} y1={axis === 'y' ? br[1] + at : br[1]} y2={axis === 'y' ? br[1] + at : br[3]} />
        {/if}
      </svg>
      {#if hasItemEditor && itemResult && itemControls && commitItems}
        <PageItemsEditor frameReady={labelledFrameReady} bind:this={itemEditor} {gesture} grainMode={selectionMode === 'grains'} onbackground={background} onbandpreview={(keys,delta,boxes)=>itemBandPreview={keys,delta,boxes}} plan={plan} result={itemResult} {page} controls={itemControls} bandSelection={selections} selectBands={setBands} oncommit={commitItems} snapping={snap} busy={itemBusy || !pageCurrent}/>
      {/if}
      <svg class="overlay" width={plan.paper_mm[0] * PX} height={plan.paper_mm[1] * PX} viewBox={`0 0 ${plan.paper_mm[0]} ${plan.paper_mm[1]}`} aria-label="Band handles">
        {#each strips.filter(s => activeKeys().some(k => sameKey(k, s.key))) as s (keyId(s.key))}
          {@const moving = drag?.moved && !drag.selectedGrains && sameKey(drag.strip.key, s.key) && drag.edge === undefined && !split}
          {@const movedRect = stripBlock(previewStrip(s), drag?.moved && drag.keys.some(k => sameKey(k, s.key)) && !drag.selectedGrains && drag.edge === undefined && drag.corner === undefined ? [s.origin_mm[0] + drag.delta[0], s.origin_mm[1] + drag.delta[1]] : itemBandPreview.keys.some(k=>sameKey(k,s.key)) ? [s.origin_mm[0]+itemBandPreview.delta[0],s.origin_mm[1]+itemBandPreview.delta[1]] : s.origin_mm)}
          {@const itemBox = itemBandPreview.boxes?.[`band:${keyId(s.key)}`]}
          {@const r = itemBox ? [itemBox.x,itemBox.y,itemBox.x+itemBox.w,itemBox.y+itemBox.h] : movedRect}
          <g data-strip={keyId(s.key)}>
            {#each s.bands as b (keyId(b.key))}
              {@const br = visibleBand(s, b)}
              <g data-band={keyId(b.key)}>
                  {#if !split && !moving}
                    {#each [0, 1, 2, 3] as edge}
                      <rect class="handle" data-testid={`crop-edge-${edge}`} data-edge={edge} data-layout-keyboard role="button" tabindex="0" aria-label={`Crop edge ${edge + 1} of ${s.label || s.area}`} aria-describedby="layout-move-instructions" onkeydown={e => cropKey(e, s, b, edge)} x={(edge % 2 === 0 ? br[edge] : (br[0] + br[2]) / 2) - 1.5} y={(edge % 2 === 1 ? br[edge] : (br[1] + br[3]) / 2) - 1.5} width="3" height="3" />
                    {/each}
                  {/if}
              </g>
            {/each}
            {#if activeKeys().some(k => sameKey(k, s.key)) && !split && !moving}
              {#each [0, 1, 2, 3] as corner}
                <rect class="corner handle" data-testid={`section-corner-${corner}`} data-corner={corner} data-layout-keyboard role="button" tabindex="0" aria-label={`Resize section corner ${corner + 1} of ${s.label || s.area}`} onkeydown={e => cornerKey(e, s)} x={(corner % 2 ? r[2] : r[0]) - 1.5} y={(corner < 2 ? r[1] : r[3]) - 1.5} width="3" height="3" />
              {/each}
            {/if}
          </g>
        {/each}
      </svg>
    </PanZoom>

  </div>
</div>
{/if}
<style>
  .paper-view[data-print-pending] :global(.overlay), .paper-view[data-print-pending] :global(.page-items-root) { visibility:hidden; }
  .editor-view { position: absolute; inset: 2.8rem 0 0; display: grid; grid-template-columns: 7.5rem minmax(0, 1fr); gap: var(--space-2); }
  .page-rail {min-width:0;min-height:0;overflow:hidden;padding:var(--space-1);}
  .page-rail :global(.drop) {outline:2px solid var(--accent);outline-offset:-2px;}
  .page-rail :global(.refused) {outline:2px dashed var(--danger);}
  .selection-box {fill:color-mix(in srgb,var(--accent) 12%,transparent);stroke:var(--accent);stroke-width:0.4;}
  .guide {fill:var(--accent);pointer-events:none;}
  .corner {cursor:nwse-resize;}
  .insertion {stroke:var(--accent);stroke-width:0.8;}
  .insertion.refused {stroke:var(--danger);stroke-dasharray:2 1;}
  .paper-view { position: relative; min-width: 0; min-height: 0; overflow: hidden; }
  :global(.page) { display: block; background: white; }
  .overlay { position: absolute; inset: 0; pointer-events: none; overflow: visible; }
  .body { fill: none; stroke: var(--text-faint); stroke-width: 0.2; stroke-dasharray: 2 2; }
  .block { fill: transparent; stroke: var(--accent); stroke-width: 0.25; pointer-events: all; cursor: move; }
  .block.selected { stroke-width: 0.8; }
  .band { fill: transparent; pointer-events: none; cursor: move; }
  .band.splitting { pointer-events: all; }
  .handle { fill: white; stroke: var(--accent); stroke-width: 0.4; pointer-events: all; cursor: crosshair; }
  .leaving { fill: none; stroke: var(--danger); stroke-width: 0.8; }
  .moving-label { fill: #000; font-size: 2.5px; }
  .split { stroke: var(--accent); stroke-width: 0.6; }
  .erase { position: absolute; background: white; pointer-events: none; }
  .band-preview { position: absolute; overflow: hidden; background: var(--hairline); pointer-events: none; }
  .sr-only {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);}
  .grain {fill:transparent;stroke:var(--accent);stroke-width:0.3;pointer-events:all;cursor:grab;}
  .grain.chosen {fill:color-mix(in srgb,var(--accent) 20%,transparent);stroke-width:0.8;}
  .band.grain-mode:not(.splitting) {pointer-events:none;}
  .block.locked {stroke:var(--text-muted);stroke-dasharray:2 1;cursor:not-allowed;}
  .block:focus-visible, .grain:focus-visible, .handle:focus-visible {outline:none;stroke:var(--accent);stroke-width:1;}
  .drop-feedback {position:absolute;top:var(--space-2);left:var(--space-2);z-index:5;pointer-events:none;}
</style>

<script lang="ts">
  import { displayToneTable } from '../lib/tone-table.svelte';
  import { identityLut } from '../lib/tone-controls';
  import { autoTone } from '../lib/actions';
  import SegmentedControl from '../lib/ui/SegmentedControl.svelte';
  import IconButton from '../lib/ui/IconButton.svelte';
  import MoreMenu from '../lib/ui/MoreMenu.svelte';
  import Stepper from '../lib/ui/Stepper.svelte';
  import { tabKeydown } from '../lib/ui-controls';
  import ProgressBar from '../lib/ui/ProgressBar.svelte';
  import StatusChip from '../lib/ui/StatusChip.svelte';
  import ImageEditPanel, { type ImageTool } from '../components/ImageEditPanel.svelte';
  import { publishedAreaReady, publishedAreaLoadable, requirePublishedAreas } from '../lib/published-pixels';
  import ImageEditOverlay from '../components/ImageEditOverlay.svelte';
  import { areaImageEdits, imagePointVisible, levelsLut, overviewHistogram, pointBounds, inverseAffine, storeImageEdits, type Point } from '../lib/image-edits';
  import type { AreaImageEdits } from '../lib/core/types';
  import { oversightSession } from '../lib/oversight';
  // Canvas screen: the infinite canvas with grains and spots.
  // Pointer-first: navigate with trackpad or mouse, click to place, drag a spot
  // to move it, use the size input to resize, double-click its name to rename;
  // the floating panel edits the hovered or selected object. Keys are extras.
  import { exportSpotLabels, grainNumber, splitChildren, mergedChild, reassignLineage, renumberLabels } from '../lib/grain-lineage';
  import { appendPathPoint, simplifyPath } from '../lib/split-path';
  import { grainForCut, splitPolygon, mergePolygons, polygonBoolean, polygonGrain } from '../lib/polygon-edit';
  import { setMode, undoDiscard } from '../lib/hosted-actions';
  import { app, current, type Overlay, type Tool } from '../lib/store.svelte';
  import Viewer, { type CanvasPoint } from '../lib/canvas/Viewer.svelte';
  import { toMosaic, toScreen, matrix, type View } from '../lib/canvas/view';
  import { onDestroy, tick, untrack } from 'svelte';
  import { pick, selectAll, addMany, toggleMany, clickHow, type PickHow, type Sel } from '../lib/selection';
  import { canvasBox, grainGrid } from '../lib/grain-selection';
  import { CLICK_SLOP } from '../lib/canvas/gestures';
  import { primaryModifier } from '../lib/platform';
  import GrainExportDialog from '../components/GrainExportDialog.svelte';
  import MosaicExportDialog from '../components/MosaicExportDialog.svelte';
  import { saveGrainExport } from '../lib/save-grain-export';
  import SpotBatchDialog from '../components/SpotBatchDialog.svelte';
  import RandomSpotsDialog from '../components/RandomSpotsDialog.svelte';
  import ChromiumPanel from '../components/ChromiumPanel.svelte';
  import type { RefMark } from '../lib/chromium';
  import { newSeed, pickComment, placementOf, redrawSpot, type RandomOptions, type RandomPick } from '../lib/random-spots';
  import { RingContrasts, type Contrast } from '../lib/canvas/contrast';
  import type { Core } from '../lib/core/core';
  import { ARTIFACT_LABELS, type ArtifactReason, type EditOp, type Grain, type GrainOwner, type Label, type SegmentParams, type Spot, type SpotKind } from '../lib/core/types';
  import { download } from '../lib/files';
  import { formatName, grainAt, relinkSpots, registeredSpot, newId, nextNumber, stageOf, type SnapTarget } from '../lib/spots';
  import { findGrainsInArea } from '../lib/grain-finding';
  import FloatingPanel from '../components/FloatingPanel.svelte';
  import PointerPreview from '../lib/canvas/PointerPreview.svelte';
  import HoverPreview from '../lib/canvas/HoverPreview.svelte';
  import { timed } from '../lib/sync-perf';
  import { SelectionMove } from '../lib/selection-move';
  import VirtualRows from '../lib/canvas/VirtualRows.svelte';
  import { indexOwnerGrains } from '../lib/canvas/grain-owners';
  import { pointerFrame } from '../lib/canvas/pointer-frame';
  import { BoundsGrid, SnapIndex, SpotIndex, latestFrame } from '../lib/canvas-pointer';
  import { editedOutline, outlineHandle } from '../lib/outline-vertices';
  import { emptyAddPreview, previewTransition, nextGrainName, namedNewGrain, overlappingGrains, detectGrainPreview, commitGrainPreview, type AddMode, type AddPreview, type AddSource } from '../lib/add-grain';
  import { appStorage } from '../lib/app-storage';
  import PluckPanel, { type PluckGrain } from '../components/PluckPanel.svelte';
  import TimsSection from '../components/TimsSection.svelte';
  import type { FractionOut } from '../lib/tims';
  import type { OutboxEntry } from '../lib/tims-outbox';
  import { spotDiameter, selectionSize, planSizeRepairs, applySizeRepairs, canvasArea, type SizeRepair } from '../lib/spot-size';
  import FixSizesDialog from '../components/FixSizesDialog.svelte';
  import SizeBox from '../components/SizeBox.svelte';
  import { SpotSizeEdit } from '../lib/spot-size-edit';
  import { isHosted, open as openLink } from '@lab/bridge';
  import { spotLink } from '../lib/upbdb';
  import MountPicker from '../components/MountPicker.svelte';
  import LaserPanel from '../components/LaserPanel.svelte';
  import ViewerMountInset from '../lib/ViewerMountInset.svelte';
  import EditorMountInset from '../lib/EditorMountInset.svelte';
  import { areaExtent, groupRegions, mountLayout } from '../lib/mount-inset';
  import { authToken, canSaveFolder, publish, saveAtlas } from '../lib/atlas';
  import { DATE_CHOICES, dateLabel, dateOf, fmtValue, matchResults, metricsOf, otherDates, rampColor, RAMP_CSS, valueOf, type SpotResult } from '../lib/results';
  import { ageColor, AGE_RAMP_CSS } from '../lib/colormap';
  import { refreshResults } from '../lib/results-load';
  import { beforeCheckedAction, parseLabels, runChecks } from '../lib/checks';
  import type { Finding } from '../lib/core/types';
  import { CHECK_TITLES } from '../lib/check-presentation';
  import { reviewSpots } from '../lib/store.svelte';
  import { reviewColourLookup } from '../lib/shellcmd';
  import { acquisitionPage } from '../lib/upbdb';
  import { findAllGrains, stitch } from '../lib/actions';
  import { autoSignalLabel, grainStatus } from '../lib/grain-status';
  import { ownerColourToken, ownerLegend, spotSample } from '../lib/grain-owners';
  import { shownGrains } from '../lib/grain-visibility';

  const modName = primaryModifier();

  import { presentation } from '../lib/presentation';
  import { sendSpotAction } from '../lib/spot-action';
  const isViewer = $derived(presentation.current === 'viewer');
  let spotMenu = $state<{ spot?: string; grain?: string; x: number; y: number } | null>(null);
  let pluck = $state<{ serial: string; scope: string | null; grains: PluckGrain[]; fraction: FractionOut | null; failed: OutboxEntry | null } | null>(null);
  const canPluck = $derived(!app.readOnly && !!app.project?.upbdb.mount_id && !oversightSession.readOnly);
  function pluckGrain(id: string, spot?: Spot, sample?: FractionOut['sample']): PluckGrain {
    const grain = Object.values(app.grains).flat().find(g => g.id === id);
    const area = app.project?.areas.find(a => (app.grains[a.id] ?? []).some(g => g.id === id));
    return { grain: id, label: grain?.label || (grain ? `Grain ${grain.number}` : id), spot: spot?.id, spotName: spot?.name,
      sample: sample ?? { id: '', name: grain?.sample || spot?.sample || area?.sample || area?.name || '' } };
  }
  function editPluck(fraction: FractionOut, failed: OutboxEntry | null = null) {
    if (!canPluck) return;
    pluck = { serial: newId(), scope: app.tims.store?.key ?? null, fraction, failed, grains: fraction.sources.map(s => ({ ...pluckGrain(s.atlas_grain_id, app.spots.find(p => p.id === s.atlas_spot_id), fraction.sample), spot: s.atlas_spot_id, spotName: app.spots.find(p => p.id === s.atlas_spot_id)?.name ?? s.spot_label ?? undefined })) };
  }
  function openPluck(id: string, spot?: Spot, add = false) {
    if (!canPluck) return;
    const selected = pluckGrain(id, spot);
    if (add && pluck) {
      if (!pluck.grains.some(g => g.grain === id)) pluck.grains = [...pluck.grains, selected];
    } else {
      const existing = app.tims.badges.get(id)?.fractions[0];
      if (existing) editPluck(existing);
      else pluck = { serial: newId(), scope: app.tims.store?.key ?? null, grains: [selected], fraction: null, failed: null };
    }
    if (spot) pickSpot(spot.id, add ? 'add' : 'only', true);
    else { selGrains = add ? [...new Set([...selGrains, id])] : [id]; app.selection = []; }
  }
  function pluckContext() {
    const spot = app.spots.find(s => s.id === spotMenu?.spot);
    const id = spot?.grain_id ?? spotMenu?.grain;
    if (id) openPluck(id, spot);
    spotMenu = null;
  }
  $effect(() => {
    const scope = app.tims.store?.key ?? null;
    if (!canPluck || (pluck?.scope && pluck.scope !== scope)) pluck = null;
    else if (pluck && !pluck.scope && scope) pluck.scope = scope;
  });
  function contextSpot(e: MouseEvent) {
    if ((!isViewer && !canPluck && ro) || !view || !(e.target instanceof Element)) return;
    // Editing: only a plain right-click opens the pluck menu. macOS fires contextmenu for
    // Ctrl+press, which is the Ctrl-drag box gesture, and that must keep its selection.
    if (!isViewer && (e.button !== 2 || e.ctrlKey)) return;
    const host = e.target.closest('.viewer[data-view]');
    if (!host) return;
    const bounds = host.getBoundingClientRect();
    const point = toMosaic(view, e.clientX - bounds.left, e.clientY - bounds.top);
    const spot = hitSpot(point[0] * umPerPx, point[1] * umPerPx);
    const grain = spot?.grain_id ?? grainAt(detections, point[0] * umPerPx, point[1] * umPerPx, app.layers.artifacts)?.id;
    if (!spot && (!grain || isViewer)) return;
    if (!isViewer && !canPluck && !spot) return;
    e.preventDefault();
    if (isViewer && spot) pickSpot(spot.id, 'only', true);
    spotMenu = { spot: spot?.id, grain, x: Math.max(0, Math.min(e.clientX, innerWidth - 175)), y: Math.max(0, Math.min(e.clientY, innerHeight - 80)) };
  }
  function actionSpot(action: 'edit' | 'studio') {
    const id = spotMenu?.spot ?? (app.selection.length === 1 ? app.selection[0] : null);
    const selected = app.spots.find(spot => spot.id === id);
    sendSpotAction(action, app.project?.uuid, selected?.id);
    spotMenu = null;
  }
  function closeSpotMenu(e: PointerEvent) {
    if (!(e.target instanceof Element) || !e.target.closest('[data-testid=spot-action-menu]')) spotMenu = null;
  }
  $effect(() => {
    if (!isViewer) return;
    editing = null; batch = null; gesture = null; drawing = null;
    lasso = null; stroke = null; splitStroke = null; rectangle = null; measure = null;
  });

  let core = $state<Core | null>(null);
  app.core.then((c) => (core = c));
  const areaId = $derived(app.areaId);
  let viewer = $state<ReturnType<typeof Viewer>>();
  let overlayView = $state<View>();
  let cameraMoving = $state(false);
  let navigating = $state(false);
  $effect(() => { app.tool; untrack(() => viewer?.settleOverlay()); });
  // The screen is made again on a tab switch: the tab keeps its view and gets it back.
  let viewport = $state<{ area: string; view: View } | null>(
    app.savedView ? { area: app.savedView.areaId, view: app.savedView.view } : null,
  );
  const view = $derived(viewport?.area === areaId ? viewport?.view : undefined);
  function setAreaView(id: string, next: View | undefined) {
    if (id !== areaId || !next) return;
    viewport = { area: id, view: next };
    app.savedView = { areaId: id, view: $state.snapshot(next) as View };
  }
  function changeArea(id: string) {
    if (id !== app.areaId) app.areaId = id;
  }
  let editImage = $state(false);
  // Server tiles already contain the raw display tone. Load their source and
  // adopt its hash-bound overlay before exposing editable tone controls.
  $effect(() => {
    if (editImage && app.remote && !ro && !publishedAreaReady(current(),app.areaId)) {
      const state = current();
      untrack(() => { if (state.areaId) void requirePublishedAreas(state,[state.areaId]).catch(error=>{state.error=String(error);}); });
    }
  });
  let publicationOpen = $state(false);
  const namedSpotCount = $derived(app.spots.filter(s => s.name.trim()).length);
  const publishStage = $derived(publicationOpen || app.sync.imageBusy ? 2 : !app.checksRan ? 0 : namedSpotCount !== app.spots.length ? 1 : 2);
  async function canvasPixels(ids: readonly string[]) {
    const state=current(),session=state.core,uuid=state.project?.uuid;
    await requirePublishedAreas(state,ids);
    if(current()!==state || session!==state.core || uuid!==state.project?.uuid || state.readOnly)
      throw new Error('The image changed while loading. Choose the tool again.');
  }
  async function withCanvasPixels(work:()=>unknown, all=false) {
    const id=areaId;
    try {
      await canvasPixels(all?(app.project?.areas ?? []).map(a=>a.id):id?[id]:[]);
      if(id!==areaId)throw new Error('The selected area changed. Try again.');
      await work();
    } catch(error) {app.error=String(error);}
  }
  function activateTool(tool: Tool) { clearOutlineProblem(); if (tool !== app.tool) { cancelAddPreview(); spotAfterGrain = null; } hoverFrame.clear(); dragFrame.clear(); vertexDrag = null; cursorScreen = null; snapHint = null; lastHover = null; imageTool = null; app.tool = tool; if (!ro && areaId && ['grain-brush','grain-outline','grain-split'].includes(tool)) void canvasPixels([areaId]).catch(error=>{app.error=String(error);}); }
  function editOutline() {
    if (ro || app.busy) return;
    if (app.tool === 'grain-add' && addPreview.grain) return; // Its corners are already editable.
    if (editableGrain) activateTool('grain-edit');
    else outlineProblem('Select one grain to edit its outline.', 'Choose Select, click a grain or its row in Grains, then press E.');
  }
  async function focusEditingCanvas() {
    await tick();
    const grain = app.tool === 'grain-add' ? addPreview.grain : editableGrain;
    if (grain) {
      const [x0, y0, x1, y1] = grain.bbox_um;
      centerOnUm((x0 + x1) / 2, (y0 + y1) / 2, Math.max(x1 - x0, y1 - y0, 1));
    }
    document.querySelector<HTMLElement>('[data-view]')?.focus({ preventScroll: true });
  }
  function outlineProblem(error: unknown, gesture: string) {
    app.notice = `${error instanceof Error ? error.message : String(error)} ${gesture}`;
    app.noticeAction = { label: 'Try on canvas', run: focusEditingCanvas };
  }
  function clearOutlineProblem() {
    if (app.noticeAction?.run === focusEditingCanvas) { app.noticeAction = null; app.notice = null; }
  }
  function cancelOutlineTool() {
    cancelGesture(); clearOutlineProblem(); activateTool('select'); void focusEditingCanvas();
  }
  function imageMode(value: string) { cancelAddPreview(); spotAfterGrain = null; editImage = value === 'image'; imageTool = null; polygonPoints = []; }
  let imageTool = $state<ImageTool>(null);
  let brushRadius = $state(12);
  let imageDraft = $state<AreaImageEdits | null>(null);
  let polygonPoints = $state<Point[]>([]);
  let imageDrag: { start: Point; base: AreaImageEdits; handle: string | null; angle: number; centre: Point } | null = null;
  const imageEdits = $derived(imageDraft ?? areaImageEdits(app.project, areaId));
  let rawImageHist = $state<Uint32Array | null>(null);
  $effect(() => {
    app.pixelsVersion;
    const id=areaId, c=core, source=tiles, image=mosaic, editing=editImage; let cancelled=false;
    rawImageHist=null;
    if (id && c && editing) void (async()=>{
      try { const h=await c.histogram(id); if(!cancelled)rawImageHist=h; }
      catch { if(!cancelled && source && image) try { const h=await overviewHistogram(source,id,image,()=>cancelled);if(!cancelled)rawImageHist=h; } catch { /* Levels remain editable while overview pixels are unavailable. */ } }
    })();
    return ()=>{cancelled=true;};
  });
  $effect(() => { areaId; imageDraft=null; polygonPoints=[]; imageDrag=null; before=false; showClipping=false; });
  $effect(() => { if (!editImage) { before=false; showClipping=false; } });
  function changeImage(e: AreaImageEdits) {
    if (!areaId || ro) return;
    const orientChanged=imageEdits.rotate_deg!==e.rotate_deg || imageEdits.flip_h!==e.flip_h || imageEdits.flip_v!==e.flip_v;
    imageDraft=null;
    storeImageEdits(current(),areaId,$state.snapshot(e));
    if(orientChanged) void tick().then(()=>viewer?.fitAll());
  }
  function finishImagePolygon() {
    if (polygonPoints.length>=3) { changeImage({...imageEdits,crop:{kind:'polygon',points_um:$state.snapshot(polygonPoints)}}); polygonPoints=[]; }
  }
  function eraseImage(e: AreaImageEdits,p:Point): AreaImageEdits {
    // Split strokes at the eraser, sampling at a fraction of either brush radius.
    const radius=Math.max(1,Number.isFinite(brushRadius)?brushRadius:12);
    const masks: AreaImageEdits['masks']=[];
    for (const stroke of e.masks) {
      let part:Point[]=[];
      const flush=()=>{if(part.length)masks.push({...stroke,points_um:part});part=[];};
      for(let i=0;i<stroke.points_um.length;i++) {
        const a=stroke.points_um[i], b=stroke.points_um[i+1]??a;
        const n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/Math.max(0.1,Math.min(radius,stroke.radius_um)/3)));
        for(let j=0;j<n;j++) {const q:Point=[a[0]+(b[0]-a[0])*j/n,a[1]+(b[1]-a[1])*j/n]; if(Math.hypot(q[0]-p[0],q[1]-p[1])<=radius+stroke.radius_um)flush();else part.push(q);}
      } flush();
    } return {...e,masks};
  }
  function imagePress(p:CanvasPoint):boolean {
    if(!editImage || ro) return false;
    const pt:Point=[p.x*umPerPx,p.y*umPerPx];
    const handle=p.ev.target instanceof Element?p.ev.target.getAttribute('data-image-handle'):null;
    if(imageTool==='polygon' && handle===null) {
      if(polygonPoints.length>=3 && Math.hypot(pt[0]-polygonPoints[0][0],pt[1]-polygonPoints[0][1])<10*k) finishImagePolygon();
      else polygonPoints=[...polygonPoints,pt];
      return true;
    }
    if(!imageTool && handle===null) return false;
    const base=structuredClone($state.snapshot(imageEdits));
    const box=base.crop?pointBounds(base.crop.points_um):[0,0,(mosaic?.w??1)*umPerPx,(mosaic?.h??1)*umPerPx];
    const centre:Point=[(box[0]+box[2])/2,(box[1]+box[3])/2];
    const screenCentre=view?toScreen(view,centre[0]/umPerPx,centre[1]/umPerPx):[0,0];
    imageDrag={start:pt,base,handle,angle:Math.atan2(p.sy-screenCentre[1],p.sx-screenCentre[0]),centre};
    if(imageTool==='mask' && handle===null) imageDraft={...base,masks:[...base.masks,{points_um:[pt],radius_um:Math.max(1,Number.isFinite(brushRadius)?brushRadius:12)}]};
    else if(imageTool==='erase' && handle===null) imageDraft=eraseImage(base,pt);
    else if(handle===null) imageDraft={...base,crop:{kind:'rect',points_um:[pt,pt]}};
    return true;
  }
  function imageMove(p:CanvasPoint) {
    if(!imageDrag) return;
    cursorScreen=[p.sx,p.sy];
    const pt:Point=[p.x*umPerPx,p.y*umPerPx], {base,handle}=imageDrag;
    if(handle==='rotate' && view) {
      const c=toScreen(view,imageDrag.centre[0]/umPerPx,imageDrag.centre[1]/umPerPx);
      imageDraft={...base,rotate_deg:base.rotate_deg+(Math.atan2(p.sy-c[1],p.sx-c[0])-imageDrag.angle)*180/Math.PI};
    } else if(handle!==null && base.crop) {
      const i=Number(handle);
      if(base.crop.kind==='polygon') {const pts=base.crop.points_um.map((q,j)=>j===i?pt:q);imageDraft={...base,crop:{...base.crop,points_um:pts}};}
      else {
        const b=pointBounds(base.crop.points_um);
        if([0,3,7].includes(i))b[0]=pt[0];if([1,2,5].includes(i))b[2]=pt[0];
        if([0,1,4].includes(i))b[1]=pt[1];if([2,3,6].includes(i))b[3]=pt[1];
        imageDraft={...base,crop:{kind:'rect',points_um:[[Math.min(b[0],b[2]),Math.min(b[1],b[3])],[Math.max(b[0],b[2]),Math.max(b[1],b[3])]]}};
      }
    } else if(imageTool==='mask' && imageDraft) {
      const masks=imageDraft.masks, last=masks[masks.length-1];
      if(Math.hypot(pt[0]-last.points_um.at(-1)![0],pt[1]-last.points_um.at(-1)![1])>Math.max(0.2,brushRadius/4)) imageDraft={...imageDraft,masks:[...masks.slice(0,-1),{...last,points_um:[...last.points_um,pt]}]};
    } else if(imageTool==='erase') imageDraft=eraseImage(imageDraft??base,pt);
    else imageDraft={...base,crop:{kind:'rect',points_um:[imageDrag.start,pt]}};
  }
  const insetMosaics = $derived(Object.fromEntries(Object.entries(app.stitched).flatMap(([id, s]) => (s?.mosaic ? [[id, s.mosaic]] : []))));
  const insetSpots = $derived(app.spots.filter((s) => selectedSpotIds.has(s.id)));
  let lut = $state<Uint8Array>(Uint8Array.from({ length: 256 }, (_, i) => i));
  let cursorScreen = $state<[number, number] | null>(null);
  const cursorUm = $derived(cursorScreen && view ? toMosaic(view, ...cursorScreen).map((x) => x * umPerPx) as [number, number] : null);
  let selGrains = $state<string[]>([]);
  const selectedGrainIds = $derived(new Set(selGrains));
  const selectedSpotIds = $derived(new Set(app.selection));
  let spotAnchor: string | null = null;
  let grainAnchor: string | null = null;
  let side = $state<HTMLElement>();
  let spotRows = $state<{ reveal(id: string): Promise<void> }>();
  let grainRows = $state<{ reveal(id: string): Promise<void> }>();
  // Notices float in main, outside the canvas's layout. Measure the toolbar,
  // floating controls and actual panels rather than duplicating their sizes in App's CSS.
  function publishNoticeBounds(canvas: HTMLDivElement) {
    const main = canvas.closest('main')!;
    const properties = ['--canvas-toolbar-bottom', '--canvas-notice-left', '--canvas-notice-right', '--canvas-notice-bottom'];
    const published = new Map<string, string>();
    let measureFrame = 0;
    function scheduleUpdate() {
      if (!measureFrame) measureFrame = requestAnimationFrame(() => { measureFrame = 0; update(); });
    }
    function bounds(selector: string) { return canvas.querySelector<HTMLElement>(selector)?.getBoundingClientRect(); }
    function update() {
      const area = main.getBoundingClientRect();
      const toolbar = bounds('.toolbar');
      const entry = bounds('.canvas-entry');

      let left = area.left;
      let right = bounds('.side, .side-mini')?.left ?? area.right;
      const floating = bounds('.floating');
      if (floating && floating.right > left && floating.left < right) {
        // Keep the wider horizontal interval when the info panel is open or dragged.
        if (right - floating.right >= floating.left - left) left = floating.right;
        else right = floating.left;
      }
      const bottom = Math.min(area.bottom, ...['.legend', '.owner-legend', '.status', '.zoom-controls'].map(selector => bounds(selector)?.top ?? area.bottom));
      const values = [Math.max(toolbar?.bottom ?? area.top, entry?.bottom ?? area.top) - area.top, left - area.left, area.right - right, area.bottom - bottom];
      properties.forEach((property, i) => {
        const value = `${Math.max(0, values[i])}px`;
        if (published.get(property) !== value) { main.style.setProperty(property, value); published.set(property, value); }
      });
    }
    const resize = new ResizeObserver(scheduleUpdate);
    const changes = new MutationObserver(records => {
      if (records.some(record => record.type === 'childList')) observe();
      else scheduleUpdate();
    });
    function observe() {
      resize.disconnect();
      changes.disconnect();
      resize.observe(canvas);
      // Only watch direct canvas children and the chrome's attributes, never the
      // viewer's changing SVG. Floating-panel movement changes style, not size.
      changes.observe(canvas, { childList: true });
      for (const element of canvas.querySelectorAll<HTMLElement>('.toolbar, .canvas-entry, .tool-options, .zoom-controls, .side, .side-mini, .floating, .legend, .owner-legend, .status')) {
        resize.observe(element);
        changes.observe(element, { attributes: true, attributeFilter: ['style', 'class'] });
      }
      scheduleUpdate();
    }
    observe();
    return { destroy() {
      resize.disconnect();
      changes.disconnect();
      cancelAnimationFrame(measureFrame);
      properties.forEach(property => main.style.removeProperty(property));
    } };
  }
  let spotSort = $state<'name' | 'diameter' | null>(null);
  let batch = $state<{ numbering: boolean; ids: string[] } | null>(null);
  let randomOpen = $state(false);
  /** Chromium reference points to mark while the Laser tab is open. */
  let chromiumMarks = $state<RefMark[]>([]);
  let pendingCentre = $state<{ area: string; x: number; y: number } | null>(null);
  let rectangle = $state<{ x: number; y: number; x2: number; y2: number; moved: boolean; start: CanvasPoint; how: 'only' | 'add' | 'toggle'; grains: boolean; fallbackGrains: boolean } | null>(null);
  let collapseSpot: string | null = null;
  let pressScreen: [number, number] | null = null;
  let tab = $state<'spots' | 'grains' | 'refOverlay' | 'link' | 'laser' | 'checks'>('spots');
  $effect(() => {
    if (app.checksRequested) { tab = 'checks'; app.checksRequested = false; }
  });
  let labelInput = $state<HTMLInputElement>();
  let checksBusy = $state(false);
  const checkGroups = $derived([...new Set(app.findings.map((f) => f.code))].map((code) => ({ code, rows: app.findings.filter((f) => f.code === code) })));
  async function checkNow(refreshLabels = false) {
    checksBusy = true;
    try { await runChecks(current(), refreshLabels); } catch (e) { app.error = `Checks: ${e instanceof Error ? e.message : e}`; }
    finally { checksBusy = false; }
  }
  async function loadLabels(file: File) {
    app.checkLabels = parseLabels(await file.text());
    await checkNow();
  }
  function selectFinding(f: Finding) {
    const selected = app.spots.filter((s) => f.spot_ids.includes(s.id));
    app.selection = selected.map((s) => s.id);
    if (!selected.length) return;
    const first = selected[0];
    if (first.area_id !== areaId) changeArea(first.area_id);
    // Resolve after the new area's viewer is ready; the effect below frames all spots there.
    pendingFinding = first.area_id;
  }
  let pendingFinding = $state<string | null>(null);
  $effect(() => {
    if (!pendingFinding || pendingFinding !== areaId || !viewer || !view) return;
    const ss = app.spots.filter((s) => selectedSpotIds.has(s.id) && s.area_id === areaId);
    pendingFinding = null;
    if (!ss.length) return;
    const xs = ss.flatMap((s) => [Math.min(s.x_um, s.x2_um ?? s.x_um) - (spotDiameter(s) ?? 0)/2, Math.max(s.x_um, s.x2_um ?? s.x_um) + (spotDiameter(s) ?? 0)/2]);
    const ys = ss.flatMap((s) => [Math.min(s.y_um, s.y2_um ?? s.y_um) - (spotDiameter(s) ?? 0)/2, Math.max(s.y_um, s.y2_um ?? s.y_um) + (spotDiameter(s) ?? 0)/2]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    viewer.centerOn((x0+x1)/2/umPerPx, (y0+y1)/2/umPerPx, Math.min(view.w/Math.max(100, (x1-x0)/umPerPx), view.h/Math.max(100, (y1-y0)/umPerPx)) * 0.65);
  });
  async function applySuggestions(rows: Finding[]) {
    const state = current();
    if (state.readOnly) return;
    const requested = new Map(rows.filter((f) => f.code === 'near_miss' && f.label).map((f) => [f.spot_ids[0], f.label!]));
    // A spot or label may have changed since the displayed run. Revalidate before renaming.
    const latest = await state.run('Matching acquisition labels', () => runChecks(state));
    if (!latest) return;
    const suggestions = new Map(latest.filter((f) => f.code === 'near_miss' && f.label === requested.get(f.spot_ids[0])).map((f) => [f.spot_ids[0], f.label!]));
    if (!suggestions.size) return;
    state.checkpoint();
    state.spots = state.spots.map((s) => suggestions.has(s.id) ? { ...s, name: suggestions.get(s.id)! } : s);
    await state.run('Checking renamed spots', () => runChecks(state));
  }
  function patternFor(id: string) { return app.settings.area_patterns?.[id]?.trim() ? app.settings.area_patterns[id] : app.settings.naming_pattern; }
  function setAreaPattern(value: string) {
    if (!areaId) return;
    app.settings.area_patterns = { ...app.settings.area_patterns, [areaId]: value };
    app.persist();
  }
  let pairPending = $state<[number, number] | null>(null);
  let overlayInput = $state<HTMLInputElement>();
  // Open state per visit; the position is remembered (app.layout, ux-conventions rule 7).
  let panel = $state({ open: true });
  let hoverId = $state<string | null>(null);
  let infoId = $state<string | null>(null);
  let infoTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingInfo: string | null = null;
  function updateInfo(target: string | null) {
    if (target === infoId) {
      if (infoTimer) clearTimeout(infoTimer);
      infoTimer = null;
      return;
    }
    if (infoTimer && pendingInfo === target) return;
    if (infoTimer) clearTimeout(infoTimer);
    pendingInfo = target;
    infoTimer = setTimeout(() => {
      infoTimer = null;
      if (hoverId === target) infoId = target;
    }, 250);
  }
  onDestroy(() => { if (infoTimer) clearTimeout(infoTimer); });
  $effect(() => {
    areaId;
    hoverId = null;
    cursorScreen = null;
    snapHint = null;
    infoId = null;
    spotAnchor = null;
    grainAnchor = null;
    selGrains = [];
    rectangle = null;
    batch = null;
    if (infoTimer) clearTimeout(infoTimer);
    infoTimer = null;
  });
  let snapHint = $state<SnapTarget | null>(null);
  // Grains are raw store records. Deep state would proxy base and fail saveVertices' identity guard.
  let vertexDrag = $state.raw<{ base: Grain; points: Point[]; index: number; changed: boolean } | null>(null);
  function saveVertices(base: Grain, points: Point[]) {
    if (app.tool === 'grain-add') {
      if (ro || addPreview.grain !== base) return;
      try { addPreview = previewTransition(addPreview, { type: 'adjust', grain: editedOutline(base, points) }); clearOutlineProblem(); }
      catch (e) { outlineProblem(e, 'The valid preview is kept. Drag a corner without crossing edges, or Cancel the preview.'); }
      return;
    }
    if (ro || app.busy || !areaId || !detections.includes(base)) return;
    try {
      const edited = editedOutline($state.snapshot(base) as Grain, $state.snapshot(points) as Point[]);
      // Same edit history/persistence route as all other outline edits. Spot records stay exact:
      // moving a boundary is not permission to rename, move or relink registered acquisitions.
      app.checkpoint();
      app.grains = { ...app.grains, [areaId]: detections.map(g => g.id === base.id ? edited : g) };
      app.persist();
      clearOutlineProblem();
    } catch(e) { outlineProblem(e, 'The previous outline is kept. Drag the corner again without crossing edges, or use Redraw. Done leaves outline editing.'); }
  }
  let lastHover: CanvasPoint | null = null;
  let dragCrossedSlop = false;
  // The previous target can itself be dragged. Simulate its ordered snap positions without
  // reactive writes so coalescing cannot change that path-dependent target between events.
  let livePrevious: Spot | null = null;
  let pendingMoveSnap: { p: CanvasPoint; point: Point; hint: SnapTarget | null } | null = null;
  const hoverFrame = latestFrame<CanvasPoint | null>(updateHover);
  const dragFrame = pointerFrame<CanvasPoint>(p => timed('drag.preview', () => dragNow(p)), () => !!(splitStroke || lasso || stroke || imageDrag));
  onDestroy(() => { hoverFrame.clear(); dragFrame.clear(); });
  $effect(() => { areaId; app.id; app.tool; ro; hoverFrame.clear(); dragFrame.clear(); vertexDrag = null; snapHint = null; lastHover = null; livePrevious = null; pendingMoveSnap = null; gesture = null; moveOffset = [0, 0]; });
  $effect(() => {
    app.spots; app.labels; app.grains; app.historyRevision; app.busy;
    untrack(() => { if (gesture) cancelGesture(); });
  });
  // In-progress gestures.
  let splitStroke = $state<{ points: Point[]; end: Point; straight: boolean } | null>(null);
  const splitPreview = $derived(splitStroke
    ? (splitStroke.straight ? [splitStroke.points[0], splitStroke.end] : [...splitStroke.points, splitStroke.end])
    : []);
  let drawing = $state<{ kind: SpotKind | 'measure'; x: number; y: number; x2: number; y2: number } | null>(null);
  let measure = $state<[number, number, number, number] | null>(null);
  let gesture = $state.raw<SelectionMove | null>(null);
  let moveOffset = $state.raw<Point>([0, 0]);
  let editing = $state<{ id: string; text: string; sx: number; sy: number } | null>(null);
  // Hand editing of outlines: the lasso (a freehand drag, or click by click) and the brush.
  let lasso = $state<{ pts: [number, number][]; op: EditOp; free: boolean; clicks: number; dragged: boolean } | null>(null);
  let lassoHover = $state<[number, number] | null>(null);
  let stroke = $state<{ pts: [number, number][]; op: EditOp } | null>(null);
  let snapEdges = $state(true);
  let brushUm = $state(20);
  $effect(() => {
    if (app.tool !== 'grain-split') splitStroke = null;
    if (app.tool !== 'grain-outline' && app.tool !== 'grain-add') lasso = null;
    if (app.tool !== 'grain-brush') stroke = null;
  });

  /** A bundle from a server shown read-only; `noPixels`: no stitched mosaic in the core (server tiles). */
  const ro = $derived(app.readOnly);
  const noPixels = $derived(!publishedAreaReady(current(),areaId));
  const pixelsUnavailable = $derived(noPixels && (!app.remote || ro));
  const tiles = $derived(app.remote && app.remoteTiles && noPixels ? app.remoteTiles : core);
  const areaView = $derived(canvasArea(areaId, app.project?.areas ?? [], app.stitched));
  const area = $derived(areaView.area);
  const mosaic = $derived(areaView.mosaic);
  const umPerPx = $derived(areaView.umPerPx ?? NaN);
  /** Every detection of the area: grains and flagged artifacts. */
  const detections = $derived(areaId ? (app.grains[areaId] ?? []) : []);
  const grains = $derived(detections.filter((g) => !g.artifact));
  const outlinePoints = $derived(timed('drag.outline-points', () => new Map(detections.map(g =>
    [g.id, g.polygon_um.map(p => p.join(',')).join(' ')]))));
  const editableGrain = $derived(selGrains.length === 1 ? grains.find(g => g.id === selGrains[0]) ?? null : null);
  const vertexPoints = $derived(vertexDrag?.points ?? editableGrain?.polygon_um ?? []);
  const addedCount = $derived(detections.filter((g) => g.added).length);
  const addedGrainCount = $derived(grains.filter((g) => g.added).length);
  let showOnlyNew = $state(false);
  $effect(() => { if (!addedCount) showOnlyNew = false; });
  const artifacts = $derived(detections.filter((g) => !!g.artifact));
  const artifactCounts = $derived(Object.entries(artifacts.reduce((m, g) => ({ ...m, [g.artifact!]: (m[g.artifact!] ?? 0) + 1 }), {} as Record<string, number>)).map(([k, v]) => `${k} ${v}`).join(', '));
  const reviewVisible = $derived.by(() => {
    const project = app.project?.uuid;
    const ids = project && Object.hasOwn(reviewSpots.projects, project) ? reviewSpots.projects[project] : null;
    return ids ? new Set(ids) : null;
  });
  const reviewColour = $derived(reviewColourLookup(reviewSpots.colors, app.project?.uuid));
  const insetGroups = $derived.by(() => {
    const project = app.project;
    if (!hosted || !isViewer || !project || !Object.hasOwn(reviewSpots.groups, project.uuid)) return [];
    const layout = mountLayout(project.areas, Object.fromEntries(project.areas.map(a => [a.id, areaExtent(a, insetMosaics[a.id])])));
    return groupRegions(reviewSpots.groups[project.uuid], app.spots, project.areas, layout);
  });
  const grainSpotCounts = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const s of app.spots) if (s.grain_id) counts.set(s.grain_id, (counts.get(s.grain_id) ?? 0) + 1);
    return counts;
  });
  const grainSpotNames = $derived.by(() => {
    const names = new Map<string, string[]>();
    for (const s of app.spots) if (s.grain_id) {
      const group = names.get(s.grain_id);
      if (group) group.push(s.name); else names.set(s.grain_id, [s.name]);
    }
    return names;
  });
  const areaSpots = $derived(app.spots.filter((s) => s.area_id === areaId));
  const spots = $derived(reviewVisible ? areaSpots.filter(s => reviewVisible.has(s.id)) : areaSpots);
  const spotIndex = $derived(timed('drag.spot-index', () => new SpotIndex(spots)));
  const grainIndex = $derived(timed('drag.grain-index', () => new BoundsGrid(detections, g => g.bbox_um)));
  const snapIndex = $derived(timed('drag.snap-index', () => new SnapIndex(grains, app.diameter)));
  const spotById = $derived(new Map(areaSpots.map(s => [s.id, s])));
  const grainById = $derived(new Map(detections.map(g => [g.id, g])));
  const previousSpot = $derived(areaSpots.at(-1) ?? null);
  function indexedGrainAt(x: number, y: number, artifacts = false) {
    return grainAt(grainIndex.query([x, y, x, y]), x, y, artifacts);
  }
  $effect(() => {
    // Geometry edits, undo, diameter/previous-spot changes and zoom invalidate hover queries.
    spotIndex; grainIndex; snapIndex; previousSpot; k; app.settings.snap;
    if (!cameraMoving && lastHover) hoverFrame.push(lastHover);
  });
  let before=$state(false), showClipping=$state(false), gpu=$state(false);
  $effect(() => {
    const id = areaId; app.bundle; app.publishedAreas; app.loadingProject; app.storedCopy;
    const editable = !app.readOnly && app.screen === 'canvas';
    const defaultTone = app.toneState.default;
    if (id && editable && defaultTone) untrack(() => app.pinTone(id));
  });

  const imageLut = $derived(before?identityLut():levelsLut(lut, imageEdits));
  // Crop/mask counts describe committed geometry; a pointer preview never scans all grains.
  const committedImageEdits = $derived(areaImageEdits(app.project, areaId));
  const cropExcluded = $derived(new Set(grains.filter(g => !imagePointVisible(g.centroid_um, committedImageEdits)).map(g=>g.id)));
  const cropRegistered = $derived(new Set(areaSpots.filter(s=>s.grain_id && cropExcluded.has(s.grain_id)).map(s=>s.grain_id)).size);
  const spotNameOrder = new Intl.Collator(undefined, { numeric: true });
  const tableSpots = $derived(spotSort === 'name' ? [...spots].sort((a, b) => spotNameOrder.compare(a.name, b.name))
    : spotSort === 'diameter' ? [...spots].sort((a, b) => (spotDiameter(a) ?? Infinity) - (spotDiameter(b) ?? Infinity)) : spots);
  const tableArtifacts = $derived(artifacts.filter((g) => !showOnlyNew || g.added));
  const visibleGrains = $derived(grains.filter((g) => app.showNeighbourGrains || !owners.get(g.id)?.duplicate_of));
  const tableGrains = $derived(visibleGrains.filter((g) => !showOnlyNew || g.added));
  /** Clears the table filters: show only new, hidden neighbour grains and Review's spot subset. */
  function showAll() {
    showOnlyNew = false;
    app.showNeighbourGrains = true;
    const project = app.project?.uuid;
    if (project) {
      const { [project]: _hidden, ...rest } = reviewSpots.projects;
      reviewSpots.projects = rest;
      const { [project]: _groups, ...groups } = reviewSpots.groups;
      reviewSpots.groups = groups;
    }
  }
  // Outlines, numbers and scale bars all draw this one set (lib/grain-visibility).
  const outlinedGrains = $derived(reviewVisible
    ? shownGrains(grains, g => !!owners.get(g.id)?.duplicate_of, app.showNeighbourGrains, reviewVisible, areaSpots)
    : visibleGrains);
  // Hover owns only a small preview surface. The 1,400 static SVG rows never
  // subscribe to pointer state, including review-colour contrast halos.
  // Review can change under a stationary pointer; match the static spots set.
  const hoverSpot = $derived((isViewer || app.layers.spots) && (!reviewVisible || reviewVisible.has(hoverId ?? ''))
    ? spotById.get(hoverId ?? '') ?? null : null);
  const hoverGrain = $derived(!hoverSpot && (isViewer || app.layers.outlines)
    ? outlinedGrains.find(g => g.id === hoverId) ?? (app.layers.outlines && app.layers.artifacts ? artifacts.find(g => g.id === hoverId) : null) ?? null : null);
  const hoverBounds = $derived.by(() => {
    if (hoverGrain) return hoverGrain.bbox_um;
    if (!hoverSpot) return null;
    const s = hoverSpot, r = spotRadius(s, k);
    return [Math.min(s.x_um, s.x2_um ?? s.x_um) - r, Math.min(s.y_um, s.y2_um ?? s.y_um) - r,
      Math.max(s.x_um, s.x2_um ?? s.x_um) + r, Math.max(s.y_um, s.y2_um ?? s.y_um) + r];
  });
  const labels = $derived(app.labels.filter((l) => l.area_id === areaId));
  const segParams = $derived(areaId ? app.params[areaId]?.segment : null);
  const missingGrainAreas = $derived((app.project?.areas ?? []).filter((a) => app.grains[a.id] === undefined).length);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  // Re-running areas that already have grains replaces their outlines (hand edits that are not
  // drawn, kept or marked are lost and spots re-link), so that mode asks for a second click.
  let confirmAll = $state(false);
  const allGrainsLabel = $derived(missingGrainAreas
    ? `Find grains in ${plural(missingGrainAreas, 'area', 'areas')} without grains`
    : confirmAll ? 'Replace grains in all areas' : 'Find again in all areas');
  function findAll() {
    if (!missingGrainAreas && !confirmAll) {
      confirmAll = true;
      setTimeout(() => (confirmAll = false), 6000);
      return;
    }
    confirmAll = false;
    void withCanvasPixels(()=>findAllGrains(current()),true);
  }
  let metadataSignal = $state<{ id: string; signal: 'cl' | 'bse' } | null>(null);
  const resolvedSignal = $derived(metadataSignal?.id === areaId ? metadataSignal.signal : 'cl');
  const effectiveSignal = $derived(segParams?.signal ?? resolvedSignal);
  const autoSignal = $derived(autoSignalLabel(resolvedSignal, area?.area_meta ?? {}));
  $effect(() => {
    const id = areaId, c = core;
    // Re-read metadata after a project is loaded or its area record is refreshed.
    area?.area_meta;
    let active = true;
    if (id && c && !noPixels) void c.areaSignal(id).then((signal) => {
      if (active) metadataSignal = { id, signal };
    }).catch(() => { if (active) metadataSignal = null; });
    return () => { active = false; };
  });
  let segmentWarning = $state<string | null>(null);
  const segmentationStatus = $derived(grainStatus(areaId ? app.grains[areaId] : undefined, segmentWarning));
  $effect(() => {
    const id = areaId, c = core;
    const gs = id ? app.grains[id] : undefined;
    const params = segParams ? $state.snapshot(segParams) as SegmentParams : null;
    const status = grainStatus(gs);
    let active = true;
    segmentWarning = null;
    if (tab === 'grains' && !app.busy && !noPixels && id && c && params && gs && status.warning) {
      void c.segmentWarning(id, params, $state.snapshot(gs) as Grain[]).then((warning) => {
        if (active) segmentWarning = warning;
      }).catch(() => { /* The pure status still gives a useful hint if the core is unavailable. */ });
    }
    return () => { active = false; };
  });
  /** Ownership follows operator-drawn areas, with coverage as the fallback. */
  const owners = $derived.by(() => {
    const m = new Map<string, GrainOwner>();
    for (const o of app.ownership?.grains ?? []) if (o.area_id === areaId) m.set(o.grain_id, o);
    return m;
  });
  const ownerRows = $derived(ownerLegend(grains, owners, app.project?.areas ?? []));
  const dupCount = $derived(ownerRows.reduce((n, row) => n + row.count, 0));
  $effect(() => {
    void app.grains;
    app.refreshOwnership();
  });
  function areaLabel(id: string) {
    const a = app.project?.areas.find((a) => a.id === id);
    return a?.sample || a?.name || app.pkg?.areas.find((a) => a.id === id)?.name || id;
  }
  function areaOptionLabel(id: string) {
    if (isViewer) return areaLabel(id);
    const name = app.pkg?.areas.find(a => a.id === id)?.name ?? app.project?.areas.find(a => a.id === id)?.name ?? id;
    // Start with the name so native select type-ahead also finds unoutlined areas.
    return `${name}${app.grains[id] === undefined ? ' ○' : ''}`;
  }
  /** "duplicate of HH4 #12" for a grain owned by another area. */
  const ownerGrains = $derived(indexOwnerGrains(app.grains));
  function ownerNote(g: Grain): string {
    const o = owners.get(g.id);
    if (!o) return '';
    const og = o.duplicate_of ? ownerGrains.get(o.owner_area)?.get(o.duplicate_of) : undefined;
    const note = o.duplicate_of ? `duplicate of ${areaLabel(o.owner_area)} #${og ? grainNumber(og) : '?'}`
      : `owned by this area${o.cut ? ', cut by the area edge' : ''}`;
    return `${note}${o.outside_drawn ? '; outside every drawn area' : ''}`;
  }
  const sample = $derived(area?.sample || area?.name || '');
  let addMode = $state<AddMode>('click');
  let addPreview = $state.raw<AddPreview>(emptyAddPreview());
  let addSensitivity = $state(50);
  let sensitivityTimer: ReturnType<typeof setTimeout> | null = null;
  let addBox = $state<{ start: Point; end: Point } | null>(null);
  let spotAfterGrain = $state<{ area: string; id: string } | null>(null);
  let thenSpot = $state(appStorage.getItem('grainatlas.add-grain-spot') === 'true');
  const addNeedsPixels = $derived(noPixels || !!app.remote && !(app.bundle?.[areaId ?? ''] ?? app.publishedAreas[areaId ?? '']) || !mosaic || !Number.isFinite(umPerPx));
  const addPixelsUnavailable = $derived(addNeedsPixels && (!app.remote || ro || !publishedAreaLoadable(app,areaId)));
  const effectiveAddMode = $derived(addPixelsUnavailable ? 'draw' : addMode);
  const addModeOptions = $derived([
    { value: 'click', label: 'Click', testid: 'add-mode-click', disabled: addPixelsUnavailable, title: addPixelsUnavailable ? 'Click needs image pixels. Use Draw.' : 'Click' },
    { value: 'draw', label: 'Draw', testid: 'add-mode-draw' },
    { value: 'box', label: 'Box', testid: 'add-mode-box', disabled: addPixelsUnavailable, title: addPixelsUnavailable ? 'Box needs image pixels. Use Draw.' : 'Box' },
  ]);
  const addName = $derived(nextGrainName(detections, sample, patternFor(areaId ?? '')));
  const addOverlaps = $derived(addPreview.grain ? overlappingGrains(addPreview.grain, detections) : []);
  const addPoints = $derived(app.tool === 'grain-add' && vertexDrag ? vertexDrag.points : addPreview.grain?.polygon_um ?? []);
  const addHint = $derived(spotAfterGrain ? 'Click inside the new grain to place one spot; Esc returns to Add grain.'
    : addPreview.status === 'working' ? 'Finding an outline; Esc cancels.'
    : addPreview.grain ? 'Drag corners or click an edge to adjust. Enter accepts; Esc cancels.'
    : addBox ? 'Release to refine this box; Esc cancels.'
    : lasso?.clicks === 1 && lasso.dragged ? 'Release to preview this lasso; Esc cancels.'
    : lasso ? 'Click corners, then the first corner or Enter to preview; Esc cancels.'
    : effectiveAddMode === 'draw' ? `${addNeedsPixels ? 'No image pixels. ' : ''}Click corners or drag a lasso to preview; Esc cancels.`
    : effectiveAddMode === 'box' ? 'Drag a box around one grain to preview; Esc cancels.'
    : 'Click inside a grain to preview; adjust sensitivity if needed.');
  function cancelAddPreview() {
    if (sensitivityTimer) clearTimeout(sensitivityTimer);
    sensitivityTimer = null;
    addPreview = previewTransition(addPreview, { type: 'cancel' });
    addBox = null; lasso = null; lassoHover = null; vertexDrag = null; dragFrame.clear();
    clearOutlineProblem();
  }
  function changeAddMode(value: string) {
    if (addPixelsUnavailable && value !== 'draw') return;
    cancelAddPreview(); addMode = value as AddMode; if(value!=='draw' && areaId)void canvasPixels([areaId]).catch(error=>{app.error=String(error);});
  }
  function rememberThenSpot(value: boolean) { thenSpot = value; appStorage.setItem('grainatlas.add-grain-spot', String(value)); }
  $effect(() => {
    // Preview work never survives a tab/area/project/tool/permission change or Undo.
    areaId; app.id; app.project?.uuid; ro; isViewer;
    untrack(() => { cancelAddPreview(); spotAfterGrain = null; });
  });
  $effect(() => { app.tool; app.grains; untrack(() => { cancelAddPreview(); if (app.tool !== 'spot') spotAfterGrain = null; }); });
  $effect(() => { if (addPixelsUnavailable) untrack(cancelAddPreview); });
  $effect(() => {
    if (spotAfterGrain && !(app.grains[spotAfterGrain.area] ?? []).some(g => g.id === spotAfterGrain?.id)) {
      spotAfterGrain = null;
      if (app.tool === 'spot') app.tool = 'grain-add';
    }
  });
  async function makeAddPreview(source: AddSource) {
    if (ro || isViewer || !areaId || app.tool !== 'grain-add') return;
    clearOutlineProblem();
    const state = current(), id = areaId, project = app.project?.uuid;
    addPreview = previewTransition(addPreview, { type: 'begin', source });
    const revision = addPreview.revision;
    try {
      // Draw can produce exact detached geometry without a resident mosaic.
      // Keep that click-time choice across asynchronous image arrival.
      const pixels = !addNeedsPixels;
      if(app.remote && source.kind!=='draw') {await canvasPixels([id]);if(areaId!==id || app.tool!=='grain-add' || revision!==addPreview.revision)return;}
      const geometry = await detectGrainPreview(core, id, source, segParams ? $state.snapshot(segParams) as SegmentParams : null,
        addSensitivity, source.kind==='draw' ? pixels : !addNeedsPixels, { margin_um: app.settings.outline_margin_um, smooth: app.settings.outline_smooth }, Math.max(3, 10 * k));
      if (current() !== state || areaId !== id || app.project?.uuid !== project || ro || isViewer || app.tool !== 'grain-add') return;
      const grain = geometry ? namedNewGrain(geometry, detections, sample, patternFor(id)) : null;
      addPreview = previewTransition(addPreview, { type: 'result', revision, grain,
        error: grain ? '' : 'No grain found there. Try another point, adjust sensitivity or use Draw.' });
    } catch (e) {
      if (current() !== state || areaId !== id || app.project?.uuid !== project || ro || isViewer || app.tool !== 'grain-add' || addPreview.revision !== revision) return;
      addPreview = previewTransition(addPreview, { type: 'result', revision, grain: null, error: e instanceof Error ? e.message : String(e) });
      outlineProblem(e, source.kind === 'draw' ? 'Click three or more distinct corners without crossing edges, then Enter to preview. Esc cancels.' : source.kind === 'box' ? 'Drag a box around one grain again, or choose Draw. Esc cancels.' : 'Click another point, adjust sensitivity, or choose Draw. Esc cancels.');
    }
  }
  onDestroy(cancelAddPreview);
  function sensitivityChange(value: number) {
    addSensitivity = value;
    if (addPreview.source?.kind === 'click') {
      const source = addPreview.source;
      cancelAddPreview();
      addPreview = previewTransition(addPreview, { type: 'begin', source });
      sensitivityTimer = setTimeout(() => { sensitivityTimer = null; void makeAddPreview(source); }, 120);
    }
  }
  function acceptGrainPreview() {
    dragFrame.flush();
    if (vertexDrag && addPreview.grain) { saveVertices(vertexDrag.base, vertexDrag.points); vertexDrag = null; }
    if (app.tool !== 'grain-add' || addPreview.status !== 'ready' || !addPreview.grain || !areaId) return;
    // Re-read naming defaults at acceptance, in case another edit consumed the number.
    const grain = { ...addPreview.grain, ...addName }, id = areaId;
    try {
      if (!commitGrainPreview(current(), id, grain)) return;
      cancelAddPreview(); selGrains = [grain.id]; app.selection = [];
      app.notice = `Added ${grain.label}. ${modName}+Z undoes.`;
      if (thenSpot) { app.tool = 'spot'; spotAfterGrain = { area: id, id: grain.id }; }
    } catch (e) { outlineProblem(e, 'The preview is kept. Adjust its corners and Accept again, or Cancel.'); }
  }

  const automaticN = $derived(nextNumber(app.spots, sample, app.settings.n_per_sample));
  const nextRun = $derived(app.nextN ?? automaticN);
  const nextPosition = $derived(drawing ? [drawing.x, drawing.y] as [number, number] : snapHint ? [snapHint.x, snapHint.y] as [number, number] : cursorUm);
  const nextName = $derived(formatName(patternFor(areaId ?? ''), sample, nextPosition ? indexedGrainAt(...nextPosition)?.number ?? null : null, nextRun));
  const usedSpotNames = $derived(new Set(app.spots.map(s => s.name)));
  const nextNameClash = $derived(usedSpotNames.has(nextName));
  const refOverlay = $derived(areaId ? (app.overlays[areaId] ?? null) : null);
  /** screen px → um at the current zoom */
  const k = $derived(view ? umPerPx / view.zoom : 1);
  // Translation never changes a label's screen axes. Scalar dependencies keep
  // panning from invalidating every label, badge and scale-bar subscription.
  const overlayK = $derived(overlayView ? umPerPx / overlayView.zoom : k);
  const labelZoom = $derived((overlayView ?? view)?.zoom ?? 1);
  const labelRotation = $derived((overlayView ?? view)?.rot ?? 0);
  const labelA = $derived((overlayView ?? view)?.image?.[0] ?? 1);
  const labelB = $derived((overlayView ?? view)?.image?.[1] ?? 0);
  const labelC = $derived((overlayView ?? view)?.image?.[2] ?? 0);
  const labelD = $derived((overlayView ?? view)?.image?.[3] ?? 1);
  const labelAxes = $derived.by(() => {
    const m = inverseAffine(matrix({ cx: 0, cy: 0, w: 0, h: 0, zoom: labelZoom, rot: labelRotation, image: [labelA, labelB, labelC, labelD, 0, 0] }));
    return `matrix(${m[0]*umPerPx},${m[1]*umPerPx},${m[2]*umPerPx},${m[3]*umPerPx},0,0)`;
  });
  function screenLabel(x:number,y:number) {
    return `translate(${x}px,${y}px) var(--canvas-label-axes)`;
  }
  // Missing sizes use a 5 px marker, never a guessed micrometre diameter.
  function spotRadius(s: Spot, unit = k) {
    const diameter = spotDiameter(s);
    return diameter === null ? 5 * unit : diameter / 2;
  }
  const rotDeg = $derived(view ? (view.rot * 180) / Math.PI : 0);
  const selSpots = $derived(areaSpots.filter((s) => selectedSpotIds.has(s.id)));
  const selectedHere = $derived(selSpots.length);
  const sizeSummary = $derived(selectionSize(selSpots, app.diameter));
  const sizeCaption = $derived(selSpots.length ? `${sizeSummary.caption} · sets next spot` : sizeSummary.caption);
  const sizeValue = $derived(sizeSummary.value);
  const sizeTarget = $derived(JSON.stringify([app.id, app.project?.uuid, areaId, selSpots.length ? selSpots.map(s => s.id).sort() : 'next']));
  const diameterRange = $derived(sizeSummary.range);
  const missingSizes = $derived(app.spots.filter(s => spotDiameter(s) === null).length);
  let sizeRepairs = $state<{ project: string; rows: SizeRepair[] } | null>(null);
  function fixSizes() {
    if (ro || !app.project) return;
    sizeRepairs = { project: app.project.uuid, rows: planSizeRepairs(app.spots, app.settings.default_diameter_um) };
  }
  $effect(() => { if (sizeRepairs && sizeRepairs.project !== app.project?.uuid) sizeRepairs = null; });
  function applyRepairs() {
    if (ro || !sizeRepairs || app.project?.uuid !== sizeRepairs.project) { sizeRepairs = null; return; }
    const next = applySizeRepairs(app.spots, sizeRepairs.rows);
    if (next.some((s, i) => s !== app.spots[i])) { app.checkpoint(); app.spots = next; app.persist(); }
    sizeRepairs = null;
  }
  const selectedGrains = $derived(detections.filter((g) => selectedGrainIds.has(g.id)));
  const outlineHint = $derived(app.tool === 'grain-outline' ? 'Click three or more corners, then Enter to finish; or drag an outline. Shift extends, Alt cuts. Esc cancels the path.'
    : app.tool === 'grain-split' ? 'Draw all the way across one grain. Hold Shift for a straight cut. Esc cancels; Select leaves Split.'
    : app.tool === 'grain-brush' ? 'Paint along a grain edge; Alt erases. Esc cancels the stroke; Select leaves Brush.'
    : app.tool === 'select' ? 'Select one grain for Edit outline (E). Shift-click touching grains for Merge.' : '');

  async function scrollAnchor(kind: 'spot' | 'grain', id: string | null) {
    if (!id || (kind === 'spot' ? tab !== 'spots' : tab !== 'grains')) return;
    await tick();
    await (kind === 'spot' ? spotRows : grainRows)?.reveal(id);
    const row = side?.querySelector<HTMLElement>(`[data-${kind}-id="${CSS.escape(id)}"]`);
    if (!row) return;
    const details = row.closest('details');
    if (details && !details.open) { details.open = true; await tick(); }
    const r = row.getBoundingClientRect();
    for (let parent = row.parentElement; parent && parent !== side; parent = parent.parentElement) {
      if (!['auto', 'scroll', 'hidden'].includes(getComputedStyle(parent).overflowY)) continue;
      const clip = parent.getBoundingClientRect();
      if (r.top < clip.top || r.bottom > clip.bottom) { row.scrollIntoView({ block: 'nearest' }); return; }
    }
  }
  function setSpotSelection(sel: Sel, canvas = false) {
    app.flash = null;
    app.selection = sel.ids;
    spotAnchor = sel.anchor;
    selGrains = [];
    if (canvas) void scrollAnchor('spot', spotAnchor);
  }
  function setGrainSelection(sel: Sel, canvas = false) {
    app.flash = null;
    selGrains = sel.ids;
    grainAnchor = sel.anchor;
    app.selection = [];
    if (canvas) void scrollAnchor('grain', grainAnchor);
  }
  function pickSpot(id: string, how: PickHow, canvas = false) {
    setSpotSelection(pick(tableSpots.map((s) => s.id), { ids: app.selection.filter((id) => areaSpots.some((s) => s.id === id)), anchor: spotAnchor }, id, how), canvas);
  }
  function spotRow(s: Spot, e: MouseEvent) {
    const how = clickHow(e, true);
    panel.open = true;
    pickSpot(s.id, how);
    if (how === 'only') centerOnUm(s.x_um, s.y_um);
  }
  function grainRow(g: Grain, e: MouseEvent) {
    const how = clickHow(e, true);
    const order = g.artifact ? tableArtifacts : tableGrains;
    panel.open = true;
    setGrainSelection(pick(order.map((g) => g.id), { ids: selGrains, anchor: grainAnchor }, g.id, how));
    if (how === 'only') centerOnUm(g.centroid_um[0], g.centroid_um[1], Math.max(g.bbox_um[2] - g.bbox_um[0], g.bbox_um[3] - g.bbox_um[1], g.artifact ? 150 : 0));
  }
  function openBatch(numbering: boolean) {
    if (!ro && selSpots.length) batch = { numbering, ids: selSpots.map((s) => s.id) };
  }
  function applyBatch(replacements: Spot[]) {
    if (ro) return;
    const byId = new Map(replacements.map((s) => [s.id, s]));
    app.checkpoint();
    app.spots = app.spots.map((s) => byId.get(s.id) ?? s);
    app.persist();
    batch = null;
    app.notice = `Renamed ${replacements.length} spots (⌘Z undoes).`;
  }
  /** Grains of this area that another area holds: picked there, never twice. */
  const heldElsewhere = $derived(new Set([...owners.values()].filter((o) => o.duplicate_of).map((o) => o.grain_id)));
  /** Places the random picks as spots: one undo step, named in order from Next n, each comment recording the pick. */
  function placeRandom(picks: RandomPick[], options: RandomOptions, eligible: number) {
    if (ro || !areaId || !picks.length) return;
    const comment = pickComment(options, eligible);
    const made: Spot[] = [];
    for (const { grain: g, x, y } of picks) {
      const s = g.sample || sample;
      const n = !made.length && s === sample ? nextRun : nextNumber([...app.spots, ...made], s, app.settings.n_per_sample);
      made.push({
        id: newId(), area_id: areaId, name: formatName(patternFor(areaId), s, g.number, n), sample: s,
        grain_id: g.id, grain_number: g.number, n, x_um: x, y_um: y, x2_um: null, y2_um: null,
        diameter_um: app.diameter, kind: 'spot', comment, created: now(), created_by: app.settings.user,
      });
    }
    app.checkpoint();
    app.spots = [...app.spots, ...made];
    setSpotSelection({ ids: made.map((m) => m.id), anchor: made[0].id }, true);
    const last = made[made.length - 1];
    app.nextN = last.n + 1;
    app.lastPlaced = { id: last.id, n: last.n };
    app.persist();
    randomOpen = false;
    const names = new Set(made.map((m) => m.name));
    const clashes = app.spots.filter((q) => !made.includes(q) && names.has(q.name)).length;
    app.notice = `Placed ${made.length} random spots, ${made[0].name} to ${last.name} (seed ${options.seed}). ${clashes ? `${clashes} ${clashes === 1 ? 'name is' : 'names are'} already used; Renumber fixes that. ` : ''}${modName}+Z undoes.`;
  }
  /** Moves one spot to another grain drawn at random (keeps its number, renames from the pattern). */
  function redrawOne(id: string) {
    spotMenu = null;
    const s = app.spots.find((q) => q.id === id);
    if (ro || !s || s.kind !== 'spot' || s.area_id !== areaId) return;
    if (registeredSpot(s)) { app.notice = `${s.name} is already measured; it stays where it is.`; return; }
    const seed = newSeed();
    const pick = redrawSpot(detections, app.spots.filter((q) => q.area_id === areaId), s,
      { seed, diameter_um: spotDiameter(s) ?? app.diameter, margin_um: app.settings.outline_margin_um, placement: placementOf(s.comment), skipUnreviewed: true }, heldElsewhere);
    if (!pick) { app.notice = `No other grain without a spot fits ${s.name}.`; return; }
    const from = s.grain_number ?? '–', g = pick.grain;
    const note = `redrawn from grain ${from} to ${grainNumber(g)}, seed ${seed}`;
    updateSpot(s.id, {
      grain_id: g.id, grain_number: g.number, x_um: pick.x, y_um: pick.y,
      name: formatName(patternFor(s.area_id), s.sample, g.number, s.n),
      comment: s.comment ? `${s.comment}; ${note}` : note,
    });
    app.persist();
    app.selection = [s.id];
    app.focusSpot = s.id;
    app.flash = { kind: 'spot', id: s.id, area: s.area_id };
    app.notice = `Moved ${s.name} from grain ${from} to grain ${grainNumber(g)}. ${modName}+Z undoes.`;
  }
  const activeIds = $derived(new Set(gesture?.ids ?? []));
  const autoColour = $derived(app.settings.spot_cursor_colour === 'auto');
  let contrasts = $state.raw<Record<string, Contrast>>({});
  const ringContrasts = new RingContrasts();
  let contrastScene = 0;
  let contrastFrame = 0;
  let contrastTimer: ReturnType<typeof setTimeout> | null = null;
  let lastContrast = -Infinity;
  // Store the latest geometry; rapid pointer events collapse into one frame.
  const movingContrastRings = $derived((gesture?.spots ?? []).map((s) => ({ id: s.id, x: s.x_um + moveOffset[0], y: s.y_um + moveOffset[1], r: spotRadius(s) })));
  const contrastRings = $derived([
    ...(!gesture && !isViewer && app.tool === 'spot' && nextPosition ? [{ id: 'ghost', x: nextPosition[0], y: nextPosition[1], r: app.diameter / 2 }] : []),
    ...movingContrastRings,
  ]);
  function scheduleContrast(newPixels = false) {
    if (newPixels) contrastScene++;
    if (navigating || cameraMoving || !autoColour || !view || !viewer) return;
    if (contrastFrame || contrastTimer !== null) return;
    // Readbacks can synchronise the GPU. Only sample active pointer/move rings,
    // at most 20 times/s, and never while the camera is moving.
    const wait = 50 - (performance.now() - lastContrast);
    if (wait > 0) {
      contrastTimer = setTimeout(() => { contrastTimer = null; scheduleContrast(); }, wait);
      return;
    }
    contrastFrame = requestAnimationFrame(() => {
      contrastFrame = 0;
      if (navigating || cameraMoving || !autoColour || !view || !viewer) return;
      lastContrast = performance.now();
      const rings = contrastRings.map(ring => {
        const [x, y] = toScreen(view!, ring.x / umPerPx, ring.y / umPerPx);
        return { id: ring.id, x, y, r: ring.r / k };
      });
      const next = timed('pointer-contrast', () => ringContrasts.update(rings, contrastScene, (x, y, r) => viewer!.luminanceAt(x, y, r)));
      if (Object.keys(next).length !== Object.keys(contrasts).length || Object.keys(next).some(id => next[id] !== contrasts[id])) contrasts = next;
    });
  }
  $effect(() => {
    contrastRings; view; viewer; autoColour; cameraMoving; navigating;
    scheduleContrast();
  });
  onDestroy(() => { cancelAnimationFrame(contrastFrame); if (contrastTimer !== null) clearTimeout(contrastTimer); });
  function activeColour(id: string) {
    return autoColour ? (contrasts[id] === 'dark' ? '#111' : '#fff') : app.settings.spot_cursor_colour;
  }
  function activeHalo(id: string) {
    return activeColour(id) === '#111' ? '#fff' : '#111';
  }
  const focus = $derived(selSpots[0] ?? (selGrains.length ? null : spotById.get(infoId ?? '') ?? null));
  // ---- results overlay (GET /v1/mounts/{id}/results; memory only) ------------------------------
  const mountId = $derived(app.mountId);
  const resultsBy = $derived<Record<string, SpotResult>>(app.results?.data ? matchResults(app.spots, app.results.data) : {});
  const metrics = $derived(app.results?.data ? metricsOf(app.results.data.spots) : ['date']);
  const shown = $derived(spots.filter((s) => resultsBy[s.id]).map((s) => ({ s, r: resultsBy[s.id], v: valueOf(resultsBy[s.id], app.colourBy, app.dateChoice) })));
  const range = $derived.by(() => {
    const vs = shown.map((x) => x.v?.value).filter((v): v is number => v != null && Number.isFinite(v));
    if (!vs.length) return null;
    const lo = Math.min(...vs), hi = Math.max(...vs);
    return { lo, hi, unit: shown.find((x) => x.v?.unit)?.v?.unit ?? '' };
  });
  const tOf = (v: number | undefined) => (range && v != null ? (range.hi > range.lo ? (v - range.lo) / (range.hi - range.lo) : 0.5) : 0);
  // Fetch once per server and mount; Refresh fetches again.
  $effect(() => {
    const key = app.server && mountId ? `${app.server}|${mountId}` : null;
    if (!key) {
      if (app.results) app.results = null;
      return;
    }
    if (app.results?.key !== key) void refreshResults();
  });
  const laserOf = (s: Spot) => app.project?.laser?.areas?.[s.area_id]?.fit ?? null;
  async function openAcquisition(id: string) {
    if (await openLink(`upbdb://acquisition/${encodeURIComponent(id)}`)) return;
    // Not inside UPb Lab: UPbDB's own page, when the server is known.
    if (app.server) window.open(acquisitionPage(app.server, id), '_blank', 'noopener');
    else app.notice = `Acquisition ${id}: open it in UPbDB (no server set here).`;
  }

  const focusGrain = $derived(!focus ? grainById.get(selGrains[0] ?? infoId ?? '') ?? null : null);
  const passiveInfo = $derived(!selSpots.length && !selGrains.length);

  displayToneTable(() => ({ core, tone: areaId ? app.tone[areaId] ?? null : null, active: app.screen === 'canvas' }), l => { lut = l; }, e => { app.error = `Could not update tone: ${e instanceof Error ? e.message : String(e)}`; });
  $effect(() => {
    if (app.diameter <= 0) app.diameter = app.settings.default_diameter_um;
  });

  const scalebar = $derived.by(() => {
    if (!view) return null;
    const target = 140 * k;
    const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
    const len = steps.filter((s) => s <= target).pop() ?? 1;
    return { len, px: len / k };
  });

  // ---- grains -----------------------------------------------------------------
  async function findGrains() {
    if (areaId) {const id=areaId;await withCanvasPixels(()=>findGrainsInArea(current(),id));}
  }
  async function findMissedGrains() {
    if (areaId) {const id=areaId;await withCanvasPixels(()=>findGrainsInArea(current(),id,true));}
  }
  function acceptAdded(ids?: string[]) {
    if (!areaId || app.busy) return;
    app.checkpoint();
    app.grains = { ...app.grains, [areaId]: detections.map((g) => {
      if (!g.added || (ids && !ids.includes(g.id))) return g;
      const { added, ...accepted } = g;
      return accepted;
    }) };
  }
  /** Replaces the area's grains; flagged artifacts stay unless `all` is the whole list. */
  function setGrains(gs: Grain[], all = false) {
    if (!areaId || app.busy) return;
    app.checkpoint();
    app.grains = { ...app.grains, [areaId]: all ? gs : [...gs, ...artifacts.filter((a) => !gs.some((g) => g.id === a.id))] };
    app.spots = relinkSpots(app.spots, areaId, app.grains[areaId]);
    app.persist();
  }
  /** Keeps a flagged detection as a grain (the next number); re-runs keep it too. */
  function keepAsGrains(ids: string[]) {
    if (!detections.some((g) => g.artifact && ids.includes(g.id))) return;
    let n = Math.max(0, ...grains.map((g) => g.number));
    setGrains(detections.map((g) => {
      if (!g.artifact || !ids.includes(g.id)) return g;
      const number = g.split_from && g.number > 0 ? g.number : ++n;
      const suffix = grainNumber(g).match(/^\d+([a-z]+)$/)?.[1] ?? '';
      return { ...g, artifact: undefined, kept: true, number, label: g.label ? `${areaId}/${number}${suffix}` : undefined };
    }), true);
  }
  function keepAsGrain(id: string) { keepAsGrains(selectedGrainIds.has(id) ? selGrains : [id]); }
  /** Marks the selected grains as artifacts (unnumbered, left off sheets); re-runs keep the mark. */
  function markArtifact() {
    if (!selGrains.length) return;
    setGrains(detections.map((g) => (selectedGrainIds.has(g.id) ? { ...g, artifact: 'manual' as ArtifactReason, kept: false, number: 0 } : g)), true);
  }
  async function refine() {
    if (!core || !areaId) return;
    const id = areaId;
    const chosen=grains.filter(g=>selectedGrainIds.has(g.id)),before=grains;
    try {await canvasPixels([id]);}catch(error){app.error=String(error);return;}
    if(id!==areaId || before!==grains){app.error='The grains changed while loading. Select them again.';return;}
    const out: Grain[] = [];
    for (const g of chosen) {
      const r = await app.run('Refining grain', () => core!.refineGrain(id, $state.snapshot(g) as Grain));
      if (r) out.push({ ...g, ...r });
    }
    setGrains(grains.map((g) => out.find((o) => o.id === g.id) ?? g));
  }
  async function merge() {
    if (!core || !areaId || selGrains.length < 2) return;
    const id = areaId;
    const targets = grains.filter((g) => !g.artifact && selectedGrainIds.has(g.id)).map((g) => $state.snapshot(g) as Grain);
    if (targets.length < 2) return;
    try {
      // Check topology in either mode; pixel merge still supplies pixel measurements.
      const polygon = mergePolygons(targets.map(g => g.polygon_um));
      const before=detections;await canvasPixels([id]);if(id!==areaId || before!==detections)throw new Error('The grains changed while loading. Select them again.');
      const geometry = noPixels ? polygonGrain(polygon) : await app.run('Merging grains', () => core!.mergeGrains(id, targets));
      if (!geometry) { outlineProblem('No merged outline was produced.', 'Select touching grains, then Merge again. Select leaves this operation.'); return; }
      const child = mergedChild(targets, geometry, id);
      const spots = reassignLineage(app.spots, targets, [child]);
      app.checkpoint();
      app.grains = { ...app.grains, [id]: [...detections.filter(g => !targets.some(t => t.id === g.id)), child] };
      app.spots = spots; app.persist();
      selGrains = [child.id];
      clearOutlineProblem();
    } catch (e) { outlineProblem(e, 'The selected grains are kept. Shift-click to choose touching grains, then Merge again; Select changes the selection.'); }
  }

  function deleteGrains() {
    if (!selGrains.length) return;
    setGrains(detections.filter((g) => !selectedGrainIds.has(g.id)), true);
    selGrains = [];
  }
  async function renumber(fromHere = false) {
    if (!core || !areaId || !segParams) return;
    let from: { grainId: string; number: number } | undefined;
    if (fromHere) {
      const g = grains.find((x) => x.id === selGrains[0]);
      if (!g) return;
      const n = Number(prompt(`Renumber from grain ${grainNumber(g)}: new number`, String(g.number)));
      if (!n) return;
      from = { grainId: g.id, number: n };
    }
    const before = $state.snapshot(grains) as Grain[];
    setGrains(renumberLabels(before, await core.renumber(before, segParams.row_tolerance, from), areaId));
    app.persist();
  }
  async function exportGrains() {
    if (!core || !areaId) return;
    download(await core.exportGrains(areaId, $state.snapshot(grains) as Grain[]), `${areaId}_grains.csv`, 'text/csv');
  }
  function centerOnUm(x: number, y: number, wUm = 200) {
    if (view) viewer?.centerOn(x / umPerPx, y / umPerPx, Math.max(view.zoom, Math.min(view.w, view.h) / (wUm / umPerPx) / 3));
  }

  /** Shows a point of any area: switches (stitching if needed), then centres once the view is ready. */
  async function gotoPoint(area: string, x: number, y: number) {
    const state = current();
    if (area !== areaId) {
      if (!state.stitched[area] && !(await stitch(area, state))) return;
      state.areaId = area;
    }
    pendingCentre = { area, x, y };
  }
  $effect(() => {
    const c = pendingCentre;
    if (!c || c.area !== areaId || !view || !viewer) return;
    pendingCentre = null;
    centerOnUm(c.x, c.y, 300);
  });
  // A deep link asked for a spot: center on it once the viewer has a size.
  $effect(() => {
    const id = app.focusSpot;
    if (!id || !view || !viewer) return;
    const s = app.spots.find((x) => x.id === id);
    if (!s || s.area_id !== areaId) return;
    app.focusSpot = null;
    tab = 'spots';
    selGrains = [];
    panel.open = true;
    centerOnUm(s.x_um, s.y_um);
    void scrollAnchor('spot', id);
  });

  // Shell grain commands use the same selection and framing as a grain-table click.
  $effect(() => {
    const target = app.focusGrain;
    if (!target || target.area !== areaId || !view || !viewer) return;
    const g = detections.find((g) => g.id === target.id);
    if (!g) return;
    app.focusGrain = null;
    selGrains = [g.id];
    tab = 'grains';
    panel.open = true;
    const [x0, y0, x1, y1] = g.bbox_um;
    centerOnUm((x0 + x1) / 2, (y0 + y1) / 2, Math.max(x1 - x0, y1 - y0, 1));
    if (target.flash) app.flash = { kind: 'grain', id: g.id, area: areaId! };
    void scrollAnchor('grain', g.id);
  });
  const viewReady = $derived(!!view && !!viewer);
  $effect(() => {
    const flash = app.flash;
    if (!flash || flash.area !== areaId || !viewReady) return;
    const state = current();
    const timer = setTimeout(() => { if (state.flash === flash) state.flash = null; }, 1500);
    return () => clearTimeout(timer);
  });
  const flashingSpot = $derived(app.flash?.kind === 'spot' && app.flash.area === areaId ? spots.find((s) => s.id === app.flash?.id) : null);
  const flashingGrain = $derived(app.flash?.kind === 'grain' && app.flash.area === areaId ? detections.find((g) => g.id === app.flash?.id) : null);

  // ---- UPbDB (through UPb Lab) -------------------------------------------
  const hosted = isHosted();
  async function openInUpbdb(s: Spot) {
    const url = spotLink(s);
    const ok = await openLink(url);
    app.error = ok ? null : `UPb Lab did not open ${url}`;
  }
  // ---- spots --------------------------------------------------------------------
  function now() {
    return new Date().toISOString();
  }
  function makeSpot(x: number, y: number, kind: SpotKind = 'spot', x2: number | null = null, y2: number | null = null, target?: Grain): Spot {
    const g = target ?? grainAt(grains, x, y);
    const own = g && owners.get(g.id);
    const state = current();
    const ownerGrain = own?.duplicate_of ? state.grains[own.owner_area]?.find((q) => q.id === own.duplicate_of) : undefined;
    const choice = spotSample(g?.sample, sample, own, ownerGrain?.sample, own ? areaLabel(own.owner_area) : '');
    if (g && own?.duplicate_of && choice.conflict !== null) {
      const ownerId = own.owner_area, grainId = own.duplicate_of;
      const ownerSample = choice.conflict;
      state.notice = `Grain ${grainNumber(g)} here is held by ${ownerSample} (its grain ${ownerGrain ? grainNumber(ownerGrain) : '?'}). This spot is named for ${choice.sample}; if the grain belongs to ${ownerSample}, place the spot there.`;
      state.noticeAction = { label: `Go to ${ownerSample}`, run: async () => {
        if (!state.stitched[ownerId] && !(await stitch(ownerId, state))) return;
        state.focusSpot = null;
        state.selection = [];
        state.areaId = ownerId;
        state.focusGrain = { area: ownerId, id: grainId, flash: true };
      } };
    }
    const n = nextRun;
    return {
      id: newId(),
      area_id: areaId!,
      name: formatName(patternFor(areaId!), choice.sample, g?.number ?? null, n),
      sample: choice.sample,
      grain_id: g?.id ?? null,
      grain_number: g?.number ?? null,
      n,
      x_um: x,
      y_um: y,
      x2_um: x2,
      y2_um: y2,
      diameter_um: app.diameter,
      kind,
      comment: '',
      created: now(),
      created_by: app.settings.user,
    };
  }
  function addSpot(s: Spot) {
    app.checkpoint();
    app.spots = [...app.spots, s];
    setSpotSelection({ ids: [s.id], anchor: s.id }, true);
    app.nextN = s.n + 1;
    app.lastPlaced = { id: s.id, n: s.n };
    const clash = app.spots.find((q) => q.id !== s.id && q.name === s.name);
    if (clash) app.notice = `${s.name} is already used by another spot in this project (${clash.sample || areaLabel(clash.area_id)}). Set Next n to continue elsewhere; ⌘Z undoes.`;
  }
  function updateSpot(id: string, patch: Partial<Spot>, checkpoint = true) {
    if (checkpoint) app.checkpoint();
    app.spots = app.spots.map((s) => (s.id === id ? { ...s, ...patch } : s));
  }
  /** Overwrites a spot's number and renames it from the pattern; a clash in the sample is reported. */
  function setSpotN(id: string, n: number) {
    const s = app.spots.find((q) => q.id === id);
    if (!s || !n) return;
    const name = formatName(patternFor(s.area_id), s.sample || sample, s.grain_number ?? null, n);
    updateSpot(id, { n, name });
    const clash = app.spots.find((q) => q.id !== id && q.sample === s.sample && q.n === n);
    if (clash) app.notice = `${clash.name} has number ${n} too.`;
  }
  function deleteSelection() {
    if (!app.selection.length) return false;
    if (app.sync.refuseSpotDeletion(app.selection)) return true;
    app.checkpoint();
    app.spots = app.spots.filter((s) => !selectedSpotIds.has(s.id));
    app.labels = app.labels.filter((l) => !selectedSpotIds.has(l.id));
    app.selection = [];
    return true;
  }
  async function renameFromPattern(ids: string[]) {
    const state = current();
    if (state.renamePrompt || state.readOnly) return;
    const projectId = state.project?.uuid;
    const changed = app.spots.filter((s) => ids.includes(s.id) && s.sample !== currentSample(s.area_id));
    const useCurrent = new Set<string>();
    for (const old of [...new Set(changed.map((s) => `${s.area_id}\n${s.sample}`))]) {
      const s = changed.find((s) => `${s.area_id}\n${s.sample}` === old)!;
      const choice = await new Promise<'use' | 'keep' | 'cancel'>((resolve) => {
        state.renamePrompt = { oldSample: s.sample, newSample: currentSample(s.area_id), answer: (choice) => {
          state.renamePrompt = null;
          resolve(choice);
        } };
      });
      if (choice === 'cancel' || state.project?.uuid !== projectId || current() !== state) return;
      if (choice === 'use') useCurrent.add(old);
    }
    app.checkpoint();
    app.spots = app.spots.map((s) => {
      if (!ids.includes(s.id)) return s;
      const sample = useCurrent.has(`${s.area_id}\n${s.sample}`) ? currentSample(s.area_id) : s.sample;
      return { ...s, sample, name: formatName(patternFor(s.area_id), sample, s.grain_number, s.n) };
    });
    const clashes = app.spots.filter((s, i, ss) => ss.some((q, j) => i !== j && (q.name === s.name || (q.sample === s.sample && q.n === s.n))));
    if (clashes.length) app.notice = `Naming clashes: ${clashes.map((s) => s.name).join(', ')}`;
  }
  function currentSample(id: string) {
    const a = app.project?.areas.find((a) => a.id === id);
    return a?.sample || a?.name || '';
  }
  async function exportSpots(format: 'csv' | 'geojson') {
    if (!core) return;
    if (app.spots.some(s => spotDiameter(s) === null)) { app.notice = 'Some spots have no size. Use Fix sizes before exporting.'; return; }
    const text = await app.run(`Exporting ${format}`, () => core!.exportSpots(exportSpotLabels(($state.snapshot(app.spots) as Spot[]).map(s => ({ ...s, diameter_um: spotDiameter(s)! })), $state.snapshot(app.grains) as Record<string, Grain[]>), $state.snapshot(app.grains) as Record<string, Grain[]>, format));
    if (text) download(text, `${app.pkg?.name ?? 'grainatlas'}_spots.${format === 'csv' ? 'csv' : 'geojson'}`, format === 'csv' ? 'text/csv' : 'application/geo+json');
  }
  async function setSample(v: string) {
    if (!area || !core) return;
    area.sample = v;
    await core.setLink(app.project?.upbdb.mount_id ?? null, Object.fromEntries((app.project?.areas ?? []).map((a) => [a.id, a.sample])));
    app.persist();
  }
  async function setMount(v: string) {
    if (!core || !app.project) return;
    const id = v.trim() || null;
    try {
      await core.setLink(id, {});
      app.project.upbdb.mount_id = id;
      app.persist();
    } catch (e) {
      app.error = `Mount id must be a UUID: ${e instanceof Error ? e.message : e}`;
    }
  }

  // ---- reference refOverlay (printout photo, post-laser frame) -------------------------
  async function loadOverlay(file: File) {
    if (!areaId || !mosaic) return;
    const url = URL.createObjectURL(file);
    const im = new Image();
    try {
      await new Promise<void>((res, rej) => {
        im.onload = () => res();
        im.onerror = () => rej(new Error(`cannot read ${file.name} as an image`));
        im.src = url;
      });
    } catch (e) {
      app.error = e instanceof Error ? e.message : String(e);
      return;
    }
    const prev = app.overlays[areaId];
    const keep = prev && prev.name === file.name && prev.w === im.naturalWidth && prev.h === im.naturalHeight;
    // First placement: the whole image over the whole mosaic.
    const W = mosaic.w * umPerPx, H = mosaic.h * umPerPx;
    const k0 = Math.min(W / im.naturalWidth, H / im.naturalHeight);
    const o: Overlay = keep
      ? { ...prev, url }
      : { name: file.name, url, w: im.naturalWidth, h: im.naturalHeight, pairs: [], matrix: [k0, 0, 0, k0, 0, 0], rms_um: 0, opacity: 0.6, visible: true };
    app.overlays = { ...app.overlays, [areaId]: o };
    tab = 'refOverlay';
  }
  function invAffine(m: number[]): number[] | null {
    const det = m[0] * m[3] - m[2] * m[1];
    if (Math.abs(det) < 1e-15) return null;
    const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
    return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
  }
  async function pairClick(x: number, y: number) {
    if (!areaId || !refOverlay || !core) return;
    if (!pairPending) {
      const inv = invAffine(refOverlay.matrix);
      if (!inv) return;
      pairPending = [inv[0] * x + inv[2] * y + inv[4], inv[1] * x + inv[3] * y + inv[5]];
      return;
    }
    const pairs = $state.snapshot([...refOverlay.pairs, [pairPending, [x, y]]]) as [[number, number], [number, number]][];
    pairPending = null;
    await refit(pairs);
  }
  async function refit(pairs: [[number, number], [number, number]][]) {
    if (!areaId || !refOverlay || !core) return;
    const r = pairs.length ? await core.register(pairs) : null;
    const base = app.overlays[areaId];
    app.overlays = { ...app.overlays, [areaId]: { ...base, pairs, matrix: r ? r.matrix : base.matrix, rms_um: r?.rms_um ?? 0, residuals_um: r?.residuals_um ?? [] } };
    app.persist();
  }
  function setOverlay(patch: Partial<Overlay>) {
    if (!areaId || !refOverlay) return;
    app.overlays = { ...app.overlays, [areaId]: { ...refOverlay, ...patch } };
  }

  // ---- hit testing (screen pixels) -------------------------------------------------
  function hitSpot(xUm: number, yUm: number): Spot | null {
    return spotIndex.hit(xUm, yUm, k);
  }
  function hitLabel(xUm: number, yUm: number): Label | null {
    return labels.find((l) => Math.abs(xUm - l.x_um) < 60 * k && yUm < l.y_um + 4 * k && yUm > l.y_um - 16 * k) ?? null;
  }
  function snapped(x: number, y: number, ev: MouseEvent | PointerEvent): [number, number] {
    snapHint = null;
    if (!app.settings.snap || ev.altKey) return [x, y];
    const t = snapIndex.nearest(x, y, 12 * k, previousSpot);
    if (!t) return [x, y];
    snapHint = t;
    return [t.x, t.y];
  }

  // ---- pointer --------------------------------------------------------------------
  function press(p: CanvasPoint, allowBox = true): boolean {
    hoverFrame.flush();
    dragFrame.flush();
    lastHover = null;
    if (app.busy) return false;
    if (imagePress(p)) return true;
    const x = p.x * umPerPx, y = p.y * umPerPx;
    const ev = p.ev as PointerEvent;
    collapseSpot = null;
    dragCrossedSlop = false; livePrevious = null; pendingMoveSnap = null;
    pressScreen = [p.sx, p.sy];
    if (isViewer || (ro && app.tool !== 'measure')) {
      // Read-only: a press selects a spot, nothing moves.
      const s = hitSpot(x, y);
      if (!s) return false;
      pickSpot(s.id, clickHow(ev, false), true);
      return true;
    }
    if (app.tool === 'grain-edit' || app.tool === 'grain-add' && addPreview.grain) {
      const target = app.tool === 'grain-edit' ? editableGrain : addPreview.grain;
      if (!target) return true;
      const handle = outlineHandle(target.polygon_um, [x, y], 8 * k);
      if (!handle) return true;
      const points = target.polygon_um.map(p => [...p] as Point);
      if (ev.altKey && handle.kind === 'vertex') {
        if (points.length <= 3) outlineProblem('An outline needs at least three corners.', 'Drag a corner instead, or click an edge to add one. Esc cancels a drag.');
        else { points.splice(handle.index, 1); saveVertices(target, points); }
      } else {
        const index = handle.kind === 'edge' ? handle.index + 1 : handle.index;
        if (handle.kind === 'edge') points.splice(index, 0, handle.point);
        vertexDrag = { base: target, points, index, changed: handle.kind === 'edge' };
      }
      return true;
    }
    if (app.tool === 'spot' && spotAfterGrain) return false;
    if (app.tool === 'grain-add') {
      if (addPreview.status === 'working') return true;
      if (effectiveAddMode === 'box') { addBox = { start: [x, y], end: [x, y] }; return true; }
      if (effectiveAddMode === 'click') return false;
    }
    if (app.tool === 'pluck') return false;
    // Delay click actions until release: a modified drag must never move, place
    // or delete a spot, even when it starts on one. Stroke tools keep their modifiers.
    const boxTool = app.tool === 'select' || app.tool === 'spot' || app.tool === 'delete';
    const grainBoxTool = app.tool === 'select' || app.tool === 'delete';
    const mod = ev.metaKey || ev.ctrlKey;
    if (allowBox && boxTool && (ev.shiftKey || mod || (app.tool === 'select' && !hitSpot(x, y) && !hitLabel(x, y)))) {
      rectangle = { x: p.sx, y: p.sy, x2: p.sx, y2: p.sy, moved: false, start: p, how: mod ? 'toggle' : ev.shiftKey ? 'add' : 'only',
        grains: tab === 'grains' || (grainBoxTool && tab !== 'spots'),
        fallbackGrains: grainBoxTool };
      return true;
    }
    if (app.tool === 'grain-split') {
      splitStroke = { points: [[x, y]], end: [x, y], straight: ev.shiftKey };
      return true;
    }
    if (app.tool === 'grain-outline' || app.tool === 'grain-add' && effectiveAddMode === 'draw') {
      if (app.tool === 'grain-add') addMode = 'draw'; // Keep this drawn gesture when pixels arrive.
      if (!lasso) {
        lasso = { pts: [[x, y]], op: app.tool === 'grain-add' ? 'new' : ev.altKey ? 'cut' : ev.shiftKey ? 'add' : 'new', free: ev.metaKey || ev.ctrlKey, clicks: 1, dragged: false };
      } else {
        // Click by click: a click on the first point closes the outline.
        const [fx, fy] = lasso.pts[0];
        if (lasso.pts.length > 2 && Math.hypot(x - fx, y - fy) < 8 * k) {
          void finishLasso();
          return true;
        }
        lasso.pts.push([x, y]);
        lasso.clicks += 1;
      }
      // The pending hover used the mathematical camera. Anchor the trailing
      // preview to this accepted rendered corner, without adding a path sample.
      lassoHover = [x, y];
      return true;
    }
    if (app.tool === 'grain-brush') {
      stroke = { pts: [[x, y]], op: ev.altKey ? 'cut' : 'add' };
      return true;
    }
    if (app.tool === 'line' || app.tool === 'raster' || app.tool === 'measure') {
      const [sx, sy] = app.tool === 'measure' ? [x, y] : snapped(x, y, ev);
      drawing = { kind: app.tool === 'measure' ? 'measure' : (app.tool as SpotKind), x: sx, y: sy, x2: sx, y2: sy };
      return true;
    }
    const s = hitSpot(x, y);
    if (s) {
      if (app.tool === 'delete') {
        app.selection = [s.id];
        deleteSelection();
        return true;
      }
      const how = clickHow(ev, false);
      if (how === 'only' && selectedSpotIds.has(s.id)) {
        collapseSpot = s.id;
        spotAnchor = s.id;
        selGrains = [];
        void scrollAnchor('spot', s.id);
      } else pickSpot(s.id, how, true);
      if (!selectedSpotIds.has(s.id)) return true;
      const here = new Set(areaSpots.map(q => q.id));
      const ids = app.selection.filter(i => here.has(i));
      moveOffset = [0, 0];
      gesture = new SelectionMove(ids, x, y, app.spots, app.labels, app.historyRevision);
      return true;
    }
    const l = hitLabel(x, y);
    if (l) {
      if (app.tool === 'delete') {
        app.selection = [l.id];
        deleteSelection();
        return true;
      }
      app.selection = [l.id];
      moveOffset = [0, 0];
      gesture = new SelectionMove([l.id], x, y, app.spots, app.labels, app.historyRevision);
      return true;
    }
    return false;
  }

  function drag(p: CanvasPoint) {
    if (pressScreen && Math.hypot(p.sx - pressScreen[0], p.sy - pressScreen[1]) > CLICK_SLOP) dragCrossedSlop = true;
    if (gesture?.ids.length === 1 && previousSpot?.id === gesture.ids[0] && (gesture.dirty || dragCrossedSlop)) {
      const original = gesture.orig.get(gesture.ids[0])!;
      const x = original.x + (p.x * umPerPx - gesture.startX), y = original.y + (p.y * umPerPx - gesture.startY);
      const previous = livePrevious ?? previousSpot;
      const hint = app.settings.snap && !p.ev.altKey ? snapIndex.nearest(x, y, 12 * k, previous) : null;
      const point: Point = hint ? [hint.x, hint.y] : [x, y];
      pendingMoveSnap = { p, point, hint };
      livePrevious = { ...previous, x_um: original.x + (point[0] - original.x), y_um: original.y + (point[1] - original.y) };
    }
    // Freehand tools retain every path sample. Live point/selection updates need only the last.
    dragFrame.push(p);
  }
  function dragNow(p: CanvasPoint) {
    if (app.tool === 'grain-add' && addBox) { addBox = { ...addBox, end: [p.x * umPerPx, p.y * umPerPx] }; return; }
    if (vertexDrag) {
      const point: Point = [p.x * umPerPx, p.y * umPerPx];
      if (vertexDrag.points[vertexDrag.index][0] !== point[0] || vertexDrag.points[vertexDrag.index][1] !== point[1]) {
        vertexDrag = { ...vertexDrag, points: vertexDrag.points.map((p, i) => i === vertexDrag!.index ? point : p), changed: true };
      }
      return;
    }
    if (imageDrag) { imageMove(p); return; }
    if (isViewer) return;
    if (rectangle) {
      rectangle = { ...rectangle, x2: p.sx, y2: p.sy, moved: rectangle.moved || dragCrossedSlop || Math.hypot(p.sx - rectangle.x, p.sy - rectangle.y) > CLICK_SLOP };
      return;
    }
    const x = p.x * umPerPx, y = p.y * umPerPx;
    if (splitStroke) {
      for (const sample of [...(p.coalesced ?? []), p]) {
        appendPathPoint(splitStroke.points, [sample.x * umPerPx, sample.y * umPerPx], k);
      }
      splitStroke.end = [x, y];
      splitStroke.straight = p.ev.shiftKey;
      return;
    }
    if (lasso) {
      const [lx, ly] = lasso.pts[lasso.pts.length - 1];
      if (Math.hypot(x - lx, y - ly) >= 2 * k) {
        lasso.pts.push([x, y]);
        lasso.dragged = true;
      }
      return;
    }
    if (stroke) {
      const [lx, ly] = stroke.pts[stroke.pts.length - 1];
      if (Math.hypot(x - lx, y - ly) >= Math.max(2 * k, brushUm / 8)) stroke.pts.push([x, y]);
      return;
    }
    if (drawing) {
      const [sx, sy] = drawing.kind === 'measure' ? [x, y] : snapped(x, y, p.ev);
      drawing = { ...drawing, x2: sx, y2: sy };
      return;
    }
    if (!gesture) return;
    if (!gesture.dirty) {
      if (!dragCrossedSlop && pressScreen && Math.hypot(p.sx - pressScreen[0], p.sy - pressScreen[1]) <= CLICK_SLOP) return;
      gesture.dirty = true;
    }
    let dx = x - gesture.startX, dy = y - gesture.startY;
    if (gesture.ids.length === 1) {
      const o = gesture.orig.get(gesture.ids[0])!;
      const pending = pendingMoveSnap?.p === p ? pendingMoveSnap : null;
      const [sx, sy] = pending ? pending.point : snapped(o.x + dx, o.y + dy, p.ev);
      if (pending) { snapHint = pending.hint; pendingMoveSnap = null; }
      dx = sx - o.x;
      dy = sy - o.y;
    }
    moveOffset = [dx, dy];
  }

  async function release(p: CanvasPoint) {
    if (gesture) {
      // Source changes/Undo or permission changes invalidate an uncommitted move.
      if (ro || app.busy || gesture.sourceSpots !== app.spots || gesture.sourceLabels !== app.labels || gesture.revision !== app.historyRevision) { cancelGesture(); return; }
      // Release can precede the queued frame or carry coordinates with no final move.
      drag(p);
    }
    dragFrame.flush();
    if (vertexDrag) {
      const edit = vertexDrag;
      vertexDrag = null;
      if (edit.changed) saveVertices(edit.base, edit.points);
      return;
    }
    if (app.tool === 'grain-add' && addBox) {
      const { start } = addBox, end: Point = [p.x * umPerPx, p.y * umPerPx]; addBox = null;
      const [x0, x1] = [start[0], end[0]].sort((a,b) => a-b), [y0, y1] = [start[1], end[1]].sort((a,b) => a-b);
      if (x1-x0 > 3*k && y1-y0 > 3*k) await makeAddPreview({kind:'box', points:[[x0,y0],[x1,y0],[x1,y1],[x0,y1]]});
      return;
    }
    if (imageDrag) {
      const next=imageDraft; imageDrag=null;
      if(next) { const b=next.crop?pointBounds(next.crop.points_um):null; if(!b || b[2]-b[0]>0.01 && b[3]-b[1]>0.01) changeImage($state.snapshot(next)); else imageDraft=null; }
      return;
    }
    if (isViewer) return;
    snapHint = null;
    if (rectangle) {
      const r = rectangle;
      rectangle = null;
      if (!r.moved && Math.hypot(p.sx - r.x, p.sy - r.y) <= CLICK_SLOP) {
        // Replay the original press only for a click, preserving each tool's click behaviour.
        if (press(r.start, false)) await release(p); else await click(p);
        return;
      }
      if (!view) return;
      const box = canvasBox(view, umPerPx, [r.x, r.y], [p.sx, p.sy]);
      const select = (sel: Sel, ids: string[]) => r.how === 'only' ? selectAll(ids) : r.how === 'toggle' ? toggleMany(sel, ids) : addMany(sel, ids);
      const spotIds = r.grains ? [] : areaSpots.filter((s) => box.contains(s.x_um, s.y_um)).map((s) => s.id);
      if (r.grains || (r.fallbackGrains && !spotIds.length)) {
        const hits = grainGrid(detections).query(box).filter(g => (!showOnlyNew || g.added)
          && (g.artifact ? app.layers.artifacts : app.showNeighbourGrains || !owners.get(g.id)?.duplicate_of));
        if (r.grains || hits.length) {
          if (r.fallbackGrains) tab = 'grains';
          setGrainSelection(select({ ids: selGrains, anchor: grainAnchor }, hits.map(g => g.id)), true);
          return;
        }
      }
      setSpotSelection(select({ ids: selSpots.map((s) => s.id), anchor: spotAnchor }, spotIds), true);
      return;
    }
    if (lasso) {
      // A single freehand drag closes on release; click by click it stays open.
      if (lasso.clicks === 1 && lasso.dragged && lasso.pts.length > 4) await finishLasso();
      return;
    }
    if (stroke) {
      const st = stroke;
      stroke = null;
      await finishStroke(st);
      return;
    }
    if (splitStroke) {
      drag(p); // Include the release position even when no final move was dispatched.
      dragFrame.flush();
      const path = splitStroke.straight
        ? [splitStroke.points[0], splitStroke.end]
        : simplifyPath([...splitStroke.points, splitStroke.end], Math.max(.5 * umPerPx, .5 * k));
      splitStroke = null;
      await doSplit(path);
      return;
    }
    if (drawing) {
      const d = drawing;
      drawing = null;
      const len = Math.hypot(d.x2 - d.x, d.y2 - d.y);
      if (d.kind === 'measure') {
        measure = [d.x, d.y, d.x2, d.y2];
        return;
      }
      if (len < 2) return;
      if (d.kind === 'raster') addSpot(makeSpot(Math.min(d.x, d.x2), Math.min(d.y, d.y2), 'raster', Math.max(d.x, d.x2), Math.max(d.y, d.y2)));
      else addSpot(makeSpot(d.x, d.y, 'line', d.x2, d.y2));
      return;
    }
    if (gesture?.dirty) {
      const move = gesture;
      const next = timed('drag.commit', () => move.commit(...moveOffset, (area, x, y) => area === areaId
        ? indexedGrainAt(x, y) : grainAt(app.grains[area] ?? [], x, y)));
      app.checkpoint();
      app.spots = next.spots;
      app.labels = next.labels;
      app.persist();
    }
    if (gesture && !gesture.dirty && collapseSpot) pickSpot(collapseSpot, 'only', true);
    gesture = null;
    collapseSpot = null;
  }

  function cancelGesture() {
    dragFrame.clear(); hoverFrame.clear(); vertexDrag = null; livePrevious = null; pendingMoveSnap = null; dragCrossedSlop = false;
    imageDrag=null; imageDraft=null;
    if (app.tool === 'grain-add') addBox = null;
    // Transient moves have nothing to restore, persist or remove from history.
    moveOffset = [0, 0];
    rectangle = null; gesture = null; collapseSpot = null; pressScreen = null;
    drawing = null; splitStroke = null; stroke = null; lasso = null; snapHint = null;
  }

  async function doSplit(path: Point[]) {
    if (!core || !areaId) return;
    const id = areaId;
    try {
      const g = grainForCut(grains, path, selGrains);
      if (!g) { outlineProblem('Draw the cut all the way across the grain.', 'Start outside one edge and finish outside the opposite edge. Hold Shift for a straight cut; Esc cancels.'); return; }
      const geometryOnly=noPixels || path.length===2;
      const before=detections;if(!geometryOnly)await canvasPixels([id]);if(id!==areaId || before!==detections)throw new Error('The grains changed while loading. Draw the cut again.');
      const parts = geometryOnly
        ? splitPolygon(g.polygon_um, path).map(p => polygonGrain(p, $state.snapshot(g) as Grain))
        : await app.run('Splitting grain', () => core!.splitGrain(id, $state.snapshot(g) as Grain, path));
      if (!parts || parts.length < 2) { outlineProblem('Draw the cut all the way across the grain.', 'Start outside one edge and finish outside the opposite edge. Hold Shift for a straight cut; Esc cancels.'); return; }
      const children = splitChildren(g, parts, id);
      const spots = reassignLineage(app.spots, [g], children);
      app.checkpoint();
      app.grains = { ...app.grains, [id]: [...detections.filter(q => q.id !== g.id), ...children] };
      app.spots = spots; app.persist();
      selGrains = children.map(g => g.id);
      clearOutlineProblem();
      if (children.some(g => g.artifact)) app.notice = 'Split off a bubble: flagged as not a grain. Undo restores the parent and its spots.';
    } catch (e) { outlineProblem(e, 'The original grain is kept. Draw a new cut without crossing itself, from outside one edge to outside the other. Esc cancels.'); }
  }

  async function click(p: CanvasPoint) {
    if (editImage && imageTool) return;
    if (isViewer) return;
    if (app.busy) return;
    const ev = p.ev as MouseEvent;
    const x = p.x * umPerPx, y = p.y * umPerPx;
    if (ro && app.tool !== 'select' && app.tool !== 'measure') return;
    if (app.tool === 'grain-add') {
      if (effectiveAddMode === 'click' && !addPreview.grain && addPreview.status !== 'working') await makeAddPreview({kind:'click', point:[x,y]});
      return;
    }
    if (app.tool === 'grain-outline' || app.tool === 'grain-brush') return;
    if (app.tool === 'pluck') {
      const spot = hitSpot(x, y);
      const grain = spot?.grain_id ?? indexedGrainAt(x, y, app.layers.artifacts)?.id;
      if (grain) openPluck(grain, spot ?? undefined, ev.shiftKey);
      return;
    }
    if (app.tool === 'pair') {
      await pairClick(x, y).catch((e) => (app.error = e instanceof Error ? e.message : String(e)));
      return;
    }
    if (app.tool === 'spot') {
      timed('pointer-place', () => {
        const target = spotAfterGrain ? grains.find(g => g.id === spotAfterGrain?.id) : undefined;
        if (spotAfterGrain && (!target || !inside(target.polygon_um, x, y))) { app.notice = 'Click inside the new grain to place its spot.'; return; }
        let [sx, sy] = snapped(x, y, ev);
        if (target && !inside(target.polygon_um, sx, sy)) [sx, sy] = [x, y];
        snapHint = null;
        addSpot(makeSpot(sx, sy, 'spot', null, null, target));
        if (spotAfterGrain) { spotAfterGrain = null; app.tool = 'grain-add'; }
      });
      return;
    }
    if (app.tool === 'label') {
      const l: Label = { id: newId(), area_id: areaId!, x_um: x, y_um: y, text: 'label' };
      app.checkpoint();
      app.labels = [...app.labels, l];
      app.selection = [l.id];
      startEdit(l.id);
      return;
    }
    if (app.tool === 'delete') {
      // Spots and labels went in press(); here the click is on a grain (or nothing).
      const g = indexedGrainAt(x, y, app.layers.artifacts);
      if (g) {
        if (!selectedGrainIds.has(g.id)) selGrains = [g.id];
        const count = selGrains.length;
        deleteGrains();
        app.notice = `Deleted ${count > 1 ? `${count} grains` : g.artifact ? 'a flagged detection' : 'the grain'} (${modName}+Z brings it back).`;
      }
      return;
    }
    // Select / other tools on empty space: select a grain or clear.
    measure = null;
    const g = indexedGrainAt(x, y, app.layers.artifacts);
    const how = clickHow(ev, false);
    if (!g) {
      if (how === 'only') { app.selection = []; selGrains = []; spotAnchor = null; grainAnchor = null; }
      return;
    }
    setGrainSelection(pick([...tableGrains, ...tableArtifacts].map((g) => g.id), { ids: selGrains, anchor: grainAnchor }, g.id, how), true);
  }

  // ---- hand-edited outlines -------------------------------------------------------------
  async function finishLasso() {
    const l = lasso;
    if (l && l.pts.length < 3) {
      outlineProblem('An outline needs at least three corners.', 'Click another corner, then Enter to finish. Esc cancels the path.');
      return;
    }
    lasso = null;
    lassoHover = null;
    if (!l || !areaId || l.pts.length < 3) return;
    if (app.tool === 'grain-add') { await makeAddPreview({ kind:'draw', points:$state.snapshot(l.pts) as Point[], free:l.free || !snapEdges }); return; }
    if (!core) return;
    const id = areaId;
    let poly = $state.snapshot(l.pts) as [number, number][];
    const snap=snapEdges && !l.free, tolerance=Math.max(3,10*k);
    const options={margin_um:app.settings.outline_margin_um,smooth:app.settings.outline_smooth};
    // Capture the target in applyEdit before waiting, just as a brush stroke does.
    await applyEdit(l.op,poly[0],async(base,op)=>{
      await canvasPixels([id]);
      if(!noPixels && snap) {
        const snapped=await core!.snapOutline(id,poly,tolerance,0.08);
        if(snapped && snapped.length>=3)poly=snapped;
      }
      return noPixels ? polygonGrain(base && op!=='new' ? polygonBoolean([base.polygon_um,poly],op==='cut'?'difference':'union') : poly,base)
        : core!.outlineGrain(id,poly,base,op,snap && op!=='cut' ? options : {margin_um:0,smooth:false});
    },'Outlining grain');
  }
  async function finishStroke(st: { pts: [number, number][]; op: EditOp }) {
    if (!core || !areaId) return;
    const id = areaId;
    const pts = $state.snapshot(st.pts) as [number, number][];
    const size = brushUm;
    await applyEdit(st.op, pts[0], async (base, op) => { await canvasPixels([id]); return core!.brushGrain(id, pts, size, base, op); }, st.op === 'cut' ? 'Erasing' : 'Painting grain');
  }
  /**
   * Applies a drawn outline or brush stroke. The grain edited is the one under the start of the
   * stroke, else the selected one; with neither, Add makes a new grain. A new or grown outline
   * takes in the grains whose centres it covers (fragments of one grain), keeping the id and
   * number of the first of them so its spots stay linked.
   */
  async function applyEdit(op: EditOp, at: [number, number], run: (base: Grain | null, op: EditOp) => Promise<Grain | null>, label: string) {
    const id=areaId,before=detections;
    const sel = selGrains.length === 1 ? (detections.find((g) => g.id === selGrains[0]) ?? null) : null;
    const base = op === 'new' ? null : (grainAt(detections, at[0], at[1], true) ?? sel ?? null);
    if (op === 'cut' && !base) {
      outlineProblem('Select the grain to cut from, or start the cut on it.', 'Choose Select and click one grain, then Outline and Alt-draw the cut. Esc cancels the path.');
      return;
    }
    const eff: EditOp = op === 'add' && !base ? 'new' : op;
    const r = await app.run(label, () => run(base ? ($state.snapshot(base) as Grain) : null, eff));
    if(id!==areaId || before!==detections) {outlineProblem('The grains changed while preparing the edit.','The stroke was not applied. Draw it again.');return;}
    if (r === undefined) { outlineProblem(app.error || 'The outline could not be applied.', 'The previous outline is kept. Draw a simple outline without crossing edges and try again. Esc cancels the path.'); return; }
    if (!r) {
      outlineProblem(eff === 'cut' ? 'That cut would remove the whole grain: use Delete for that.' : 'Nothing to outline there.', 'Draw a smaller cut or a new outline with an area, then Enter. Esc cancels the path.');
      return;
    }
    const g: Grain = { ...base, ...r };
    const covered = eff === 'cut' ? [] : detections.filter((q) => q.id !== g.id && q.id !== base?.id && inside(g.polygon_um, q.centroid_um[0], q.centroid_um[1]));
    if (eff === 'new') {
      const keep = covered.filter((q) => !q.artifact).sort((a, b) => a.number - b.number)[0];
      if (keep) {
        g.id = keep.id;
        g.number = keep.number; g.label = keep.label;
      } else g.number = Math.max(0, ...grains.map((q) => q.number)) + 1;
    }
    const gone = new Set(covered.map((q) => q.id));
    setGrains([...detections.filter((q) => q.id !== g.id && !gone.has(q.id)), g].sort((a, b) => a.number - b.number), true);
    selGrains = [g.id];
    const what = eff === 'new' ? (covered.length ? 'Redrew the grain' : 'New grain') : eff === 'add' ? 'Grew the grain' : 'Cut the grain';
    clearOutlineProblem();
    app.notice = `${what}${covered.length > 1 ? ` (took in ${covered.length} pieces)` : ''}. ⌘Z undoes.`;
  }

  function inside(poly: [number, number][], px: number, py: number) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = poly[i], [bx, by] = poly[j];
      if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) c = !c;
    }
    return c;
  }

  /** Double-click a spot or label to rename it; elsewhere the view fits (gestures.ts). */
  function dblclick(p: CanvasPoint): boolean {
    if (editImage && imageTool==='polygon') { finishImagePolygon(); return true; }
    if (app.tool === 'grain-add' && !lasso) return true;
    if (lasso) {
      void finishLasso();
      return true;
    }
    const x = p.x * umPerPx, y = p.y * umPerPx;
    const s = hitSpot(x, y) ?? null;
    if (s && ro) {
      pickSpot(s.id, 'only', true);
      return true;
    }
    if (ro) return false;
    if (s) {
      pickSpot(s.id, 'only', true);
      startEdit(s.id);
      return true;
    }
    const l = hitLabel(x, y);
    if (l) {
      startEdit(l.id);
      return true;
    }
    return false;
  }

  function hover(p: CanvasPoint | null) {
    lastHover = p;
    if (!p) { hoverFrame.clear(); updateHover(null); }
    else hoverFrame.push(p);
  }
  function updateHover(p: CanvasPoint | null) {
    timed('pointer-hover', () => applyHover(p));
  }
  function applyHover(p: CanvasPoint | null) {
    cursorScreen = p ? [p.sx, p.sy] : null;
    if (!p) {
      snapHint = null;
      hoverId = null;
      updateInfo(null);
      return;
    }
    const point = view ? toMosaic(view, p.sx, p.sy) : [p.x, p.y];
    const x = point[0] * umPerPx, y = point[1] * umPerPx;
    lassoHover = lasso ? [x, y] : null;
    hoverId = hitSpot(x, y)?.id ?? indexedGrainAt(x, y, app.layers.artifacts)?.id ?? null;
    updateInfo(hoverId);
    if (!isViewer && app.tool === 'spot' && app.settings.snap && !(p.ev as MouseEvent).altKey) {
      snapHint = snapIndex.nearest(x, y, 12 * k, previousSpot);
    } else snapHint = null;
  }

  // ---- inline rename ------------------------------------------------------------------
  function startEdit(id: string) {
    if (!view) return;
    const s = app.spots.find((q) => q.id === id);
    const l = app.labels.find((q) => q.id === id);
    const xUm = s ? s.x_um + spotRadius(s) : l!.x_um;
    const yUm = s ? s.y_um : l!.y_um;
    const [sx, sy] = toScreen(view, xUm / umPerPx, yUm / umPerPx);
    editing = { id, text: s?.name ?? l?.text ?? '', sx: sx + 6, sy: sy - 12 };
  }
  function commitEdit() {
    if (ro) { editing = null; return; }
    if (!editing) return;
    const { id, text } = editing;
    editing = null;
    if (app.spots.some((s) => s.id === id)) {
      if (app.spots.find((s) => s.id === id)?.name !== text) updateSpot(id, { name: text });
    } else {
      app.checkpoint();
      app.labels = app.labels.map((l) => (l.id === id ? { ...l, text } : l));
    }
  }
  function focusInput(el: HTMLInputElement) {
    el.focus();
    el.select();
  }

  // ---- keyboard --------------------------------------------------------------------------
  function splitModifier(e: KeyboardEvent) {
    if (e.key === 'Alt' && lastHover) {
      lastHover = { ...lastHover, ev: e as unknown as MouseEvent };
      hoverFrame.push(lastHover);
    }
    if (splitStroke && e.key === 'Shift') { dragFrame.flush(); splitStroke.straight = e.type === 'keydown'; }
  }
  function toolShortcut(key: string): boolean {
    const tools: Record<string, Tool> = { v: 'select', s: 'spot', l: 'line', r: 'raster', m: 'measure', t: 'label', d: 'delete', g: 'grain-add', k: 'grain-split', o: 'grain-outline', b: 'grain-brush' };
    if (key === 'e') { editOutline(); return true; }
    if (key === 'p' && canPluck) { activateTool('pluck'); return true; }
    if (!tools[key] || pixelsUnavailable && key === 'b') return false;
    activateTool(tools[key]); return true;
  }
  function key(e: KeyboardEvent) {
    // Reviewing or activating recovery controls must not also accept a canvas
    // preview, change tools, or move a selected registered spot.
    if (typeof Element !== 'undefined' && e.target instanceof Element
      && (e.target.closest('#sync-details, [data-review-issues]') || e.key === 'Enter' && e.target.closest('.header-region, .notices'))) return;
    splitModifier(e);
    if ((splitStroke || vertexDrag) && e.key === 'Escape') {
      e.preventDefault();
      cancelGesture();
      if (app.tool === 'grain-add') cancelAddPreview();
      return;
    }
    if (isViewer) {
      const target = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key === 'Escape') spotMenu = null;
      else if (e.key.toLowerCase() === 'e' || e.key.toLowerCase() === 's') {
        e.preventDefault(); actionSpot(e.key.toLowerCase() === 'e' ? 'edit' : 'studio');
      }
      return;
    }
    if (e.key === 'Escape' && (pluck || spotMenu)) { e.preventDefault(); pluck = null; spotMenu = null; return; }
    if (app.busy || app.mosaicExportPrompt || app.grainExportPrompt || app.checkPrompt || app.renamePrompt || batch || sizeRepairs || e.defaultPrevented) return;
    if (e.key.startsWith('Arrow')) app.flash = null;
    const t = e.target as HTMLElement;
    const addControlKey = (app.tool === 'grain-add' || spotAfterGrain) && ['Enter','Escape'].includes(e.key) && t.tagName === 'INPUT' && ['range','checkbox'].includes((t as HTMLInputElement).type);
    if (!addControlKey && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (ro) {
      // Read-only: view keys only (the viewer handles zoom and pan), Escape, measure and select.
      if (mod || e.altKey) return;
      if (e.key === 'Escape') {
        app.selection = [];
        measure = null;
        app.tool = 'select';
      } else if (e.key.toLowerCase() === 'm') app.tool = 'measure';
      else if (e.key.toLowerCase() === 'v') app.tool = 'select';
      return;
    }
    if (app.tool === 'grain-add' && (e.key === 'Escape' || e.key === 'Enter' && !mod && !e.altKey)) {
      e.preventDefault();
      if (e.key === 'Escape') { cancelGesture(); cancelAddPreview(); }
      else if (lasso) void finishLasso();
      else acceptGrainPreview();
      return;
    }
    if (spotAfterGrain && e.key === 'Escape') { e.preventDefault(); spotAfterGrain = null; app.tool = 'grain-add'; return; }
    if (gesture && e.key !== 'Alt' && e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Meta') {
      cancelGesture();
      if (e.key === 'Escape') { e.preventDefault(); return; }
    }
    if (mod && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      if (tab === 'grains') setGrainSelection(selectAll([...tableGrains, ...(app.layers.artifacts ? tableArtifacts : [])].map((g) => g.id)), true);
      else setSpotSelection(selectAll(areaSpots.map((s) => s.id)), true);
      return;
    }
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) app.redo();
      else app.undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      app.redo();
      return;
    }
    if (editImage) {
      if(e.key==='Escape') { imageDraft=null; imageDrag=null; polygonPoints=[]; imageTool=null; return; }
      if(e.key==='Enter' && imageTool==='polygon') { e.preventDefault(); finishImagePolygon(); return; }
      if (!mod && !e.altKey) toolShortcut(e.key.toLowerCase());
      return;
    }
    if (lasso && (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Backspace' || e.key === 'Delete')) {
      e.preventDefault();
      if (e.key === 'Enter') void finishLasso();
      else if (e.key === 'Escape') lasso = null;
      else if (lasso.pts.length > 1) lasso.pts.pop();
      else lasso = null;
      return;
    }
    if (mod || e.altKey) return;
    if (toolShortcut(e.key.toLowerCase())) return;
    // Creation gestures never edit an old selection through movement/deletion shortcuts.
    if (app.tool === 'grain-add' || spotAfterGrain) {
      if (e.key === 'Delete' || e.key === 'Backspace') e.preventDefault();
      return;
    }
    if (/^[1-9]$/.test(e.key) && app.settings.spot_presets_um[Number(e.key) - 1]) setDiameter(app.settings.spot_presets_um[Number(e.key) - 1]);
    else if (e.key === '[') viewer?.rotateBy(-Math.PI / 12);
    else if (e.key === ']') viewer?.rotateBy(Math.PI / 12);
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (!deleteSelection() && selGrains.length) deleteGrains();
    } else if (e.key.startsWith('Arrow') && selSpots.length) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key] as [number, number];
      app.checkpoint();
      app.spots = app.spots.map((s) => (selectedSpotIds.has(s.id) ? { ...s, x_um: s.x_um + dx, y_um: s.y_um + dy, x2_um: s.x2_um == null ? null : s.x2_um + dx, y2_um: s.y2_um == null ? null : s.y2_um + dy } : s));
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (!app.selection.length && !selGrains.length) app.tool = 'select';
      app.selection = [];
      selGrains = [];
      spotAnchor = null;
      grainAnchor = null;
      rectangle = null;
      measure = null;
      editing = null;
    }
  }

  function selectionDiameterChange(target: string) {
    return (d: number) => { if (target === sizeTarget) setDiameter(d); };
  }
  function singleDiameterChange(id: string) {
    const state = current(), project = state.project?.uuid, area = state.areaId;
    return (d: number) => {
      if (current() !== state || state.project?.uuid !== project || state.areaId !== area || state.readOnly || focus?.id !== id) return;
      diameterEdit.change(state, JSON.stringify([state.id, project, area]), area, [id], d);
    };
  }

  /** A run of size steps on the same spots (arrow keys, −/+) is one undo step. */
  const diameterEdit = new SpotSizeEdit<Spot>();
  function setDiameter(d: number) {
    diameterEdit.change(app, JSON.stringify([app.id, app.project?.uuid, areaId]), areaId, selSpots.map(s => s.id), d);
  }

  const cursor = $derived(isViewer ? 'default' : app.tool === 'select' ? 'default' : app.tool === 'delete' ? 'not-allowed' : 'crosshair');
  const fmt = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? '–' : v.toFixed(d));
  const toolList: { id: Tool; label: string; key: string; title: string }[] = [
    { id: 'select', label: 'Select', key: 'V', title: `Drag empty space or a grain to replace selection with a box; Shift-drag adds; ${modName}-drag toggles; drag a selected spot to move selection; Space-drag or middle drag pans; ${modName}-click toggles; Shift-click adds (table: range); Spots tab selects enclosed spots, otherwise grains; ${modName}+A selects all; Escape clears; Delete/Backspace removes selection` },
    { id: 'spot', label: 'Spot', key: 'S', title: `Click to place a spot; ${modName}-click toggles; Shift-click adds; Shift-drag adds a box; ${modName}-drag toggles a box; Grains tab selects grains, otherwise spots` },
    { id: 'line', label: 'Line', key: 'L', title: 'Drag to draw a line scan' },
    { id: 'raster', label: 'Raster', key: 'R', title: 'Drag to draw a raster area' },
    { id: 'measure', label: 'Measure', key: 'M', title: 'Drag to measure a distance' },
    { id: 'label', label: 'Label', key: 'T', title: 'Click to place a text label' },
    { id: 'delete', label: 'Delete', key: 'D', title: `Click a spot, label or grain to delete it; Shift-drag adds a box; ${modName}-drag toggles a box; Spots tab selects enclosed spots, otherwise grains` },
  ];
</script>

{#snippet spotResult(s: Spot, r: SpotResult, v: ReturnType<typeof valueOf>, unit = overlayK)}
  {#if v && spotDiameter(s) !== null}
    {#if app.colourBy === 'date'}
      <circle class="result-ring outer" cx={s.x_um} cy={s.y_um} r={spotRadius(s, unit) + 1.875 * unit} />
      <circle class="result-ring inner" cx={s.x_um} cy={s.y_um} r={spotRadius(s, unit) + 0.75 * unit} />
    {/if}
    <circle class="rfill" cx={s.x_um} cy={s.y_um} r={spotRadius(s, unit)} fill={(app.colourBy === 'date' ? ageColor : rampColor)(tOf(v.value))} data-testid="result-dot" data-spot-id={s.id} />
  {/if}
  {#if r.flags.length && spotDiameter(s) !== null}
    <circle class="rflag" cx={s.x_um} cy={s.y_um} r={spotRadius(s, unit) + 4 * unit} data-testid="result-flag"><title>{r.flags.join(', ')}</title></circle>
  {/if}
{/snippet}

{#snippet spotShape(s: Spot, active: boolean, unit = active ? k : overlayK)}
  {@const sel = selectedSpotIds.has(s.id)}
  {@const colour = reviewColour(s.id)}
  {@const colourHalo = colour && (sel || active)}
  <g class="spot {s.kind}" class:sel class:active
    visibility={!active && activeIds.has(s.id) ? 'hidden' : undefined} data-testid={active ? "moving-spot" : "spot"} data-spot-id={s.id}
    class:review-coloured={!!colour} data-review-colour={colour ?? undefined} style:--review-spot-colour={colour ?? undefined}
    data-contrast={active ? (autoColour ? (contrasts[s.id] ?? 'light') : 'fixed') : undefined}
    style:--active-spot-colour={active ? activeColour(s.id) : undefined} style:--active-spot-halo={active ? activeHalo(s.id) : undefined}>
    {#if spotDiameter(s) === null}
      <circle cx={s.x_um} cy={s.y_um} r={5 * unit} stroke-dasharray="3 3" data-testid="spot-no-size"><title>Size not set</title></circle>
    {:else if s.kind === 'line' && s.x2_um != null && s.y2_um != null}
      <line class="swath" x1={s.x_um} y1={s.y_um} x2={s.x2_um} y2={s.y2_um} style:stroke-width="{spotDiameter(s)}px" />
      {#if colourHalo}<line class="contrast-halo" x1={s.x_um} y1={s.y_um} x2={s.x2_um} y2={s.y2_um} />{/if}
      <line class="axis" x1={s.x_um} y1={s.y_um} x2={s.x2_um} y2={s.y2_um} />
    {:else if s.kind === 'raster' && s.x2_um != null && s.y2_um != null}
      {#if colourHalo}<rect class="contrast-halo" x={s.x_um} y={s.y_um} width={s.x2_um - s.x_um} height={s.y2_um - s.y_um} />{/if}
      <rect x={s.x_um} y={s.y_um} width={s.x2_um - s.x_um} height={s.y2_um - s.y_um} />
    {:else}
      {#if active || colourHalo}<circle class="contrast-halo" cx={s.x_um} cy={s.y_um} r={spotRadius(s, unit)} />{/if}
      <circle cx={s.x_um} cy={s.y_um} r={spotRadius(s, unit)} />
      <circle class="dot" cx={s.x_um} cy={s.y_um} r={1.2 * unit} />
    {/if}
    {#if app.layers.labels && editing?.id !== s.id}
      <text style:transform={screenLabel(s.x_um + spotRadius(s, unit) + 3 * unit, s.y_um)} dy="4">{s.name}</text>
    {/if}
  </g>
{/snippet}

{#snippet dateOptions()}
  {#each DATE_CHOICES as kind (kind)}<option value={kind} title={kind === 'preferred' ? 'Preferred (207Pb/206Pb above 1000 Ma)' : kind}>{dateLabel(kind)}</option>{/each}
{/snippet}

{#if app.mosaicExportPrompt}
  <MosaicExportDialog {areaId} oncancel={() => app.mosaicExportPrompt = false} />
{/if}
{#if app.grainExportPrompt}
  <GrainExportDialog selectedCount={selGrains.length} hasArea={!!areaId} oncancel={() => app.grainExportPrompt = false} onexport={(choice) => { app.grainExportPrompt = false; void saveGrainExport(choice, areaId, [...selGrains]).catch(e => { app.error = e instanceof Error ? e.message : String(e); }); }} />
{/if}
<svelte:window onkeydown={key} onkeyup={splitModifier} oncontextmenu={contextSpot} onpointerdown={closeSpotMenu} />

{#snippet areaSelect()}
  <span class="area-select">
    <!-- Only the selected label sizes the native control, including in WebKit. -->
    <span class="area-measure" aria-hidden="true">{areaOptionLabel(app.areaId ?? '')}</span>
    <select value={app.areaId} onchange={(e) => changeArea(e.currentTarget.value)} aria-label="Area" title={areaOptionLabel(app.areaId ?? '')}>
      {#each (app.project?.areas.map(a => a.id) ?? Object.keys(app.stitched)) as id (id)}
        <option value={id} title={!isViewer && app.grains[id] === undefined ? 'no grains yet' : undefined}>{areaOptionLabel(id)}</option>
      {/each}
    </select>
  </span>
{/snippet}

{#if spotMenu}
  <div class="panel opaque-popover spot-menu" role="menu" data-ui data-testid="spot-action-menu" style:left="{spotMenu.x}px" style:top="{spotMenu.y}px">
    {#if isViewer}
    <button role="menuitem" onclick={() => actionSpot('edit')}>Edit in grainatlas</button>
    <button role="menuitem" onclick={() => actionSpot('studio')}>Open in Studio</button>
    {:else}
      {#if !ro && spotMenu.spot}<button role="menuitem" onclick={() => redrawOne(spotMenu!.spot!)} data-testid="redraw-spot">Move to another random grain</button>{/if}
      {#if canPluck && spotMenu.grain}<button role="menuitem" onclick={pluckContext}>Pluck for TIMS…</button>{/if}
    {/if}
  </div>
{/if}

{#snippet spotBatchButtons(testids = false)}
  <div class="row">
    <button onclick={() => openBatch(true)} disabled={ro} data-testid={testids ? 'batch-renumber' : undefined}>Renumber…</button>
    <button onclick={() => openBatch(false)} disabled={ro} data-testid={testids ? 'batch-rename' : undefined}>Sample or pattern…</button>
    <button class="danger" onclick={deleteSelection} disabled={ro} data-testid={testids ? 'batch-delete' : undefined}>Delete</button>
  </div>
{/snippet}
{#snippet grainBatchButtons()}
  <div class="row">
    <button onclick={markArtifact} disabled={ro || !!app.busy || !selectedGrains.some((g) => !g.artifact)}>Not a grain</button>
    <button onclick={() => keepAsGrains(selGrains)} disabled={ro || !!app.busy || !selectedGrains.some((g) => g.artifact)}>Keep as grain</button>
    <button onclick={merge} disabled={ro || !!app.busy || selectedGrains.filter((g) => !g.artifact).length < 2}>Merge</button>
    <button onclick={() => acceptAdded(selGrains)} disabled={ro || !!app.busy || !selectedGrains.some((g) => g.added)}>Accept</button>
    <button class="danger" onclick={deleteGrains} disabled={ro || !!app.busy}>Delete</button>
  </div>
{/snippet}
{#if !isViewer && batch}
  <SpotBatchDialog spots={areaSpots.filter((s) => batch!.ids.includes(s.id))} project={app.spots} {grains} tableIds={tableSpots.map((s) => s.id)} pattern={patternFor(areaId ?? '')} numbering={batch.numbering} onapply={applyBatch} oncancel={() => batch = null} />
{/if}

{#if !isViewer && randomOpen && areaId}
  <RandomSpotsDialog grains={detections} spots={app.spots.filter((s) => s.area_id === areaId)} duplicates={heldElsewhere} selected={selGrains} diameter={app.diameter} margin={app.settings.outline_margin_um} onapply={placeRandom} oncancel={() => randomOpen = false} />
{/if}

{#if sizeRepairs && sizeRepairs.project === app.project?.uuid}
  <FixSizesDialog rows={sizeRepairs.rows} spots={app.spots} areas={app.project?.areas ?? []} onapply={applyRepairs} oncancel={() => sizeRepairs = null} />
{/if}

{#if core && tiles && areaId && mosaic && Number.isFinite(umPerPx)}
  <div class="canvas" class:folded={app.layout.sideCollapsed} class:viewer-mode={isViewer} use:publishNoticeBounds>
    {#if rectangle?.moved}
      <div class="selection-rectangle" style:left="{Math.min(rectangle.x, rectangle.x2)}px" style:top="{Math.min(rectangle.y, rectangle.y2)}px" style:width="{Math.abs(rectangle.x2 - rectangle.x)}px" style:height="{Math.abs(rectangle.y2 - rectangle.y)}px"></div>
    {/if}
      <Viewer bind:this={viewer} bind:overlayView bind:cameraMoving bind:navigating bind:view={() => view, (next) => setAreaView(areaId!, next)} core={tiles!} {areaId} {mosaic} lut={imageLut} {showClipping} onrenderer={v=>gpu=v} {imageEdits} {umPerPx} version={app.pixelsVersion} cursor={editImage && imageTool ? 'crosshair' : cursor}
        preview={app.preview[areaId] ?? null} onlevel={(l) => (app.drawLevel = l)} ondraw={() => scheduleContrast(true)} canNudge={() => isViewer || !selSpots.length}
        onpress={press} ondrag={drag} onrelease={release} oncancel={cancelGesture} onclick={click} ondblclick={dblclick} onhover={hover}>
        {#snippet pointerOverlay(pointerView)}
          {#if !gesture && hoverBounds && (hoverGrain || hoverSpot)}
            <HoverPreview view={pointerView} bounds={hoverBounds} {umPerPx}>
              {#if hoverGrain}
                {@const g = hoverGrain}
                {@const own = g.artifact ? undefined : owners.get(g.id)}
                <polygon class="hover-grain hov" class:artifact={!!g.artifact} class:cropped={cropExcluded.has(g.id)}
                  class:added={!!g.added} class:sel={selectedGrainIds.has(g.id)} class:dup={!!own?.duplicate_of}
                  class:cut={!!own?.cut && !own?.duplicate_of} style:--grain-owner={own?.duplicate_of ? ownerColourToken(own.owner_area, app.project?.areas ?? []) : undefined}
                  style:fill="none" points={outlinePoints.get(g.id)} data-testid="grain-hover" />
              {:else if hoverSpot}
                {@const s = hoverSpot}
                {@const colour = reviewColour(s.id)}
                {@const active = activeIds.has(s.id)}
                <g class="hover-spot hov {s.kind}" class:sel={selectedSpotIds.has(s.id)} class:active
                  class:review-coloured={!!colour} style:--review-spot-colour={colour ?? undefined}
                  style:--active-spot-colour={active ? activeColour(s.id) : undefined}
                  style:--active-spot-halo={active ? activeHalo(s.id) : undefined} data-testid="spot-hover">
                  {#if spotDiameter(s) === null}
                    <circle cx={s.x_um} cy={s.y_um} r={5 * k} stroke-dasharray="3 3" style:fill="none" />
                  {:else if s.kind === 'line' && s.x2_um != null && s.y2_um != null}
                    {#if colour}<line class="contrast-halo" x1={s.x_um} y1={s.y_um} x2={s.x2_um} y2={s.y2_um} />{/if}
                    <line class="axis" x1={s.x_um} y1={s.y_um} x2={s.x2_um} y2={s.y2_um} />
                  {:else if s.kind === 'raster' && s.x2_um != null && s.y2_um != null}
                    {#if colour}<rect class="contrast-halo" x={s.x_um} y={s.y_um} width={s.x2_um-s.x_um} height={s.y2_um-s.y_um} />{/if}
                    <rect x={s.x_um} y={s.y_um} width={s.x2_um-s.x_um} height={s.y2_um-s.y_um} style:fill="none" />
                  {:else}
                    {#if colour || active}<circle class="contrast-halo" cx={s.x_um} cy={s.y_um} r={spotRadius(s, k)} />{/if}
                    <circle cx={s.x_um} cy={s.y_um} r={spotRadius(s, k)} style:fill="none" />
                  {/if}
                </g>
              {/if}
            </HoverPreview>
          {/if}
          {#if !gesture && !isViewer && app.tool === 'spot'}
            <PointerPreview position={cursorUm} snap={snapHint} diameter={app.diameter} {k} colour={activeColour('ghost')} halo={activeHalo('ghost')} contrast={autoColour ? (contrasts.ghost ?? 'light') : 'fixed'} view={pointerView} {umPerPx} />
          {/if}
        {/snippet}
        {#snippet imageControls()}
          <g transform="scale({1 / umPerPx})">
            {#if editImage && !ro}<ImageEditOverlay edits={imageEdits} width={(mosaic?.w??1)*umPerPx} height={(mosaic?.h??1)*umPerPx} handles {k} />
            {#if cursorUm && !cameraMoving && (imageTool==='mask' || imageTool==='erase')}<circle cx={cursorUm[0]} cy={cursorUm[1]} r={brushRadius} fill="none" stroke="var(--accent)" pointer-events="none" />{/if}
            {#if polygonPoints.length}<polyline points={polygonPoints.map(p=>p.join(',')).join(' ')} fill="none" stroke="var(--accent)" />{/if}{/if}
          </g>
        {/snippet}
        {#snippet movingOverlay()}
          <g transform="scale({1 / umPerPx})" style:--canvas-label-axes={labelAxes}>
            {#if snapHint && app.tool !== 'spot' && !gesture}
              <g class="snap"><circle cx={snapHint.x} cy={snapHint.y} r={7 * k} /><line x1={snapHint.x - 10 * k} x2={snapHint.x + 10 * k} y1={snapHint.y} y2={snapHint.y} /><line y1={snapHint.y - 10 * k} y2={snapHint.y + 10 * k} x1={snapHint.x} x2={snapHint.x} /></g>
            {/if}
            {#if !ro && app.tool === 'grain-add' && addPreview.grain}
              <polygon class="add-preview" points={addPoints.map(p => p.join(',')).join(' ')} stroke-width="2" data-testid="add-grain-preview" data-revision={addPreview.revision} />
              {#each addPoints as point, i (i)}
                <circle cx={point[0]} cy={point[1]} r={4*k} fill="var(--bg)" stroke="var(--accent)" stroke-width="1.5" data-testid="add-grain-vertex" />
              {/each}
            {/if}
            {#if addBox}
              <rect class="add-preview" x={Math.min(addBox.start[0],addBox.end[0])} y={Math.min(addBox.start[1],addBox.end[1])} width={Math.abs(addBox.end[0]-addBox.start[0])} height={Math.abs(addBox.end[1]-addBox.start[1])} stroke-width="2" />
            {/if}
            {#if !ro && app.tool === 'grain-edit' && editableGrain}
              <polygon points={vertexPoints.map(p => p.join(',')).join(' ')} fill="none" stroke="var(--accent)" stroke-width="2" data-testid="outline-edit-preview" />
              {#each vertexPoints as point, i (i)}
                <circle cx={point[0]} cy={point[1]} r={4 * k} fill="var(--bg)" stroke="var(--accent)" stroke-width="1.5" data-testid="outline-vertex" />
              {/each}
            {/if}
            {#if drawing}
              {#if drawing.kind === 'raster'}
                <rect class="drawing" x={Math.min(drawing.x, drawing.x2)} y={Math.min(drawing.y, drawing.y2)} width={Math.abs(drawing.x2 - drawing.x)} height={Math.abs(drawing.y2 - drawing.y)} />
              {:else}
                <line class="drawing" x1={drawing.x} y1={drawing.y} x2={drawing.x2} y2={drawing.y2} />
              {/if}
              {#if drawing.kind === 'measure'}
                <text class="mlabel" style:transform={screenLabel(drawing.x2, drawing.y2)} dx="8" dy="-6">{Math.hypot(drawing.x2 - drawing.x, drawing.y2 - drawing.y).toFixed(1)} µm</text>
              {/if}
            {/if}
            {#if measure}
              <line class="measure" x1={measure[0]} y1={measure[1]} x2={measure[2]} y2={measure[3]} />
              <text class="mlabel" style:transform={screenLabel(measure[2], measure[3])} dx="8" dy="-6">{Math.hypot(measure[2] - measure[0], measure[3] - measure[1]).toFixed(1)} µm</text>
            {/if}
            {#if splitStroke}
              <polyline class="splitline" points={splitPreview.map(p => p.join(',')).join(' ')} />
            {/if}
            {#if lasso}
              <polyline class="lasso" class:cut={lasso.op === 'cut'} points={[...lasso.pts, ...(lassoHover && !(lasso.clicks === 1 && lasso.dragged) ? [lassoHover] : [])].map((q) => q.join(',')).join(' ')} data-testid="lasso" />
              {#if lasso.pts.length > 2}<circle class="lasso-start" cx={lasso.pts[0][0]} cy={lasso.pts[0][1]} r={5 * k} />{/if}
            {/if}
            {#if stroke}
              <polyline class="brushstroke" class:cut={stroke.op === 'cut'} points={stroke.pts.map((q) => q.join(',')).join(' ')} stroke-width={brushUm} />
            {/if}
            {#if app.tool === 'grain-brush' && cursorUm && !stroke && !cameraMoving}
              <circle class="brushcursor" cx={cursorUm[0]} cy={cursorUm[1]} r={brushUm / 2} />
            {/if}
          </g>
          {#if gesture}
            <g transform="scale({1 / umPerPx})" style:--canvas-label-axes={labelAxes}>
              <g transform="translate({moveOffset[0]} {moveOffset[1]})" data-testid="move-preview">
                {#each gesture.spots as s (s.id)}
                  {#if app.layers.results && range && resultsBy[s.id]}<g class="results">{@render spotResult(s, resultsBy[s.id], valueOf(resultsBy[s.id], app.colourBy, app.dateChoice), k)}</g>{/if}
                  {#if app.layers.spots}{@render spotShape(s, true)}{/if}
                {/each}
                {#if app.layers.labels}
                  {#each gesture.labels as l (l.id)}<text class="flabel sel" style:transform={screenLabel(l.x_um, l.y_um)}>{l.text}</text>{/each}
                {/if}
              </g>
              {#if snapHint}<g class="snap"><circle cx={snapHint.x} cy={snapHint.y} r={7*k} /><path d={`M ${snapHint.x-10*k} ${snapHint.y} h ${20*k} M ${snapHint.x} ${snapHint.y-10*k} v ${20*k}`} /></g>{/if}
            </g>
          {/if}
        {/snippet}
        {#snippet grainOverlay()}
          <g transform="scale({1 / umPerPx})" style:--canvas-label-axes={labelAxes} data-testid="canvas-um-space">
            {#if refOverlay?.url && refOverlay.visible}
              <image class="refimg" href={refOverlay.url} width={refOverlay.w} height={refOverlay.h} transform="matrix({refOverlay.matrix.join(' ')})"
                opacity={app.tool === 'pair' && pairPending ? 0.12 : app.tool === 'pair' ? 0.95 : refOverlay.opacity} preserveAspectRatio="none" />
            {/if}
            {#if refOverlay && app.tool === 'pair'}
              {#each refOverlay.pairs as pr, i (i)}
                {@const m = refOverlay.matrix}
                {@const ix = m[0] * pr[0][0] + m[2] * pr[0][1] + m[4]}
                {@const iy = m[1] * pr[0][0] + m[3] * pr[0][1] + m[5]}
                <g class="pairmark"><line x1={ix} y1={iy} x2={pr[1][0]} y2={pr[1][1]} /><circle cx={pr[1][0]} cy={pr[1][1]} r={5 * overlayK} /><text style:transform={screenLabel(pr[1][0], pr[1][1])} dx="7" dy="-5">{i + 1}</text></g>
              {/each}
            {/if}
            {#if app.layers.outlines && app.layers.artifacts}
              {#each artifacts as g (g.id)}
                <polygon class="grain artifact" class:added={!!g.added} class:sel={selectedGrainIds.has(g.id)} points={outlinePoints.get(g.id)} data-testid="grain-artifact" />
              {/each}
            {/if}
            {#if isViewer || app.layers.outlines}
              {#each outlinedGrains as g (g.id)}
                {@const own = owners.get(g.id)}
                <polygon class="grain" class:cropped={cropExcluded.has(g.id)} class:added={!!g.added} class:sel={selectedGrainIds.has(g.id)} class:dup={!!own?.duplicate_of} style:--grain-owner={own?.duplicate_of ? ownerColourToken(own.owner_area, app.project?.areas ?? []) : undefined} class:cut={!!own?.cut && !own?.duplicate_of} points={outlinePoints.get(g.id)} data-testid={own?.duplicate_of ? 'grain-dup' : undefined} />
              {/each}
            {/if}
            {#if tab === 'laser'}
              {#each chromiumMarks.filter((m) => m.area_id === areaId) as m (m.label)}
                <g class="refmark" data-testid="chromium-mark">
                  <circle cx={m.x} cy={m.y} r={9 * overlayK} />
                  <line x1={m.x - 16 * overlayK} x2={m.x - 4 * overlayK} y1={m.y} y2={m.y} /><line x1={m.x + 4 * overlayK} x2={m.x + 16 * overlayK} y1={m.y} y2={m.y} />
                  <line x1={m.x} x2={m.x} y1={m.y - 16 * overlayK} y2={m.y - 4 * overlayK} /><line x1={m.x} x2={m.x} y1={m.y + 4 * overlayK} y2={m.y + 16 * overlayK} />
                  <text style:transform={screenLabel(m.x, m.y)} dx="12" dy="-12">{m.label}</text>
                </g>
              {/each}
            {/if}
            {#if flashingSpot}
              <circle class="shell-flash spot-flash" cx={flashingSpot.x_um} cy={flashingSpot.y_um} r={spotRadius(flashingSpot, overlayK) + 7 * overlayK} stroke-dasharray={spotDiameter(flashingSpot) === null ? '3 3' : undefined} data-testid="shell-spot-flash" />
            {/if}
            {#if flashingGrain}
              <polygon class="shell-flash grain-flash" points={flashingGrain.polygon_um.map((p) => p.join(',')).join(' ')} data-testid="shell-grain-flash" />
            {/if}
            {#if app.layers.scalebars}
              {#each outlinedGrains as g (g.id)}
                {@const y = g.bbox_um[3] + 6 * overlayK}
                <g class="gbar" class:cropped={cropExcluded.has(g.id)}>
                  <line x1={g.bbox_um[0]} x2={g.bbox_um[0] + g.scale_bar_um} y1={y} y2={y} />
                  <text style:transform={screenLabel(g.bbox_um[0], y + 12 * overlayK)}>{g.scale_bar_um} µm</text>
                </g>
              {/each}
            {/if}
            {#if app.layers.numbers}
              {#each outlinedGrains as g (g.id)}
                <text class="gnum" class:cropped={cropExcluded.has(g.id)} class:sel={selectedGrainIds.has(g.id)} style:transform={screenLabel(g.bbox_um[0], g.bbox_um[1])} dy="-3">{grainNumber(g)}</text>
              {/each}
            {/if}
            {#each outlinedGrains as g (g.id)}
              {@const badge = app.tims.badges.get(g.id)}
              {#if badge}
                <g class="tims-badge" class:pending={badge.state === 'pending' || badge.state === 'waiting'} class:failed={badge.state === 'failed'} style:transform={screenLabel(g.bbox_um[0], g.bbox_um[1])} data-testid="tims-badge" data-grain-id={g.id}>
                  <rect x="22" y="-21" rx="3" width={badge.text.length * 6.5 + 10} height="18" />
                  <text x="27" y="-8">{badge.text}</text>
                </g>
              {/if}
            {/each}
          </g>
        {/snippet}
        {#snippet overlay()}
          <g transform="scale({1 / umPerPx})" style:--canvas-label-axes={labelAxes} data-testid="canvas-spot-space">
            {#if (isViewer || app.layers.results) && range}
              <g class="results" data-testid="results-layer">
                {#each shown as { s, r, v } (s.id)}
                  <g visibility={activeIds.has(s.id) ? 'hidden' : undefined}>
                    {@render spotResult(s, r, v)}
                  </g>
                {/each}
              </g>
            {/if}
            {#if isViewer || app.layers.spots}
              {#each spots as s (s.id)}
                {@render spotShape(s, false)}
              {/each}
            {/if}
            {#if app.layers.labels}
              {#each labels as l (l.id)}
                {#if editing?.id !== l.id}
                  <text visibility={activeIds.has(l.id) ? 'hidden' : undefined} class="flabel" class:sel={selectedSpotIds.has(l.id)} style:transform={screenLabel(l.x_um, l.y_um)}>{l.text}</text>
                {/if}
              {/each}
            {/if}

          </g>
        {/snippet}
      </Viewer>

    {#if !isViewer && editing}
      <input class="inline-edit" data-ui style:left="{editing.sx}px" style:top="{editing.sy}px" bind:value={editing.text} use:focusInput
        onkeydown={(e) => { if (e.key === 'Enter') commitEdit(); else if (e.key === 'Escape') editing = null; e.stopPropagation(); }} onblur={commitEdit} data-testid="rename" />
    {/if}

    {#if isViewer}
      <div class="glass toolbar viewer-controls" data-ui data-testid="viewer-controls">
        <button onclick={() => viewer?.fitAll()}>Fit</button>
        {#if Object.keys(app.stitched).length > 1}
          {@render areaSelect()}
        {/if}
        <select bind:value={app.colourBy} aria-label="Colour by">
          {#each metrics as metric (metric)}<option value={metric}>{metric === 'date' ? 'Date' : metric}</option>{/each}
        </select>
        {#if app.colourBy === 'date'}<select bind:value={app.dateChoice} aria-label="Date">{@render dateOptions()}</select>{/if}
      </div>
      <ViewerMountInset areas={app.project?.areas ?? []} current={areaId} mosaics={insetMosaics} tiles={tiles!} {lut} {view} {viewer} selected={insetSpots} groups={insetGroups} onarea={changeArea} />
    {:else}
    <EditorMountInset current={areaId} tiles={tiles!} lut={imageLut} {view} currentPictureOnly={!!(app.remote && app.remoteTiles)} onarea={changeArea} />
    <div class="glass toolbar" data-ui data-mount-inset-top role="toolbar" aria-label="Canvas tools" data-testid="canvas-toolbar" title={!app.project?.upbdb.mount_id ? 'Link the mount to the database first to pluck grains for TIMS' : undefined}>
      <SegmentedControl label="Canvas mode" size="small" value={editImage ? 'image' : 'view'} onchange={imageMode} disabled={ro}
        options={[{ value: 'image', label: 'Edit image', testid: 'edit-image' }, { value: 'view', label: 'View', testid: 'canvas-view' }]} />
      <span class="sep"></span>
      <SegmentedControl label="Tool" size="small" value={app.tool} onchange={value => activateTool(value as Tool)}
        options={(ro ? toolList.filter(t => t.id === 'select' || t.id === 'measure') : toolList.filter(t => t.id !== 'delete')).map(t => ({ value: t.id, label: t.label, title: `${t.title} (${t.key})`, testid: `tool-${t.id}` }))}>
        {#snippet content(option)}{option.label} <kbd>{toolList.find(t => t.id === option.value)?.key}</kbd>{/snippet}
      </SegmentedControl>
      {#if !ro}
        <span class="sep"></span>
        <button class="icon" aria-label="Add grain" data-testid="tool-add-grain" title="Add grain (G): preview with Click, Draw or Box; Enter accepts; Esc cancels" aria-pressed={app.tool === 'grain-add'} onclick={() => activateTool('grain-add')}>Add grain <kbd>G</kbd></button>
        <button class="icon" data-testid="tool-edit-outline" aria-label="Edit outline" title="Edit selected grain outline (E): drag corners; click an edge to add; Alt-click a corner to remove" disabled={(!editableGrain && !(app.tool === 'grain-add' && addPreview.grain)) || !!app.busy} aria-pressed={app.tool === 'grain-edit'} onclick={editOutline}>Edit outline</button>
        <button class="icon" aria-label="Split" data-testid="tool-split" title="Split grain: draw across it freehand; hold Shift for a straight cut (K)" aria-pressed={app.tool === 'grain-split'} onclick={() => activateTool('grain-split')}>Split</button>
        <IconButton icon="trash" label="Delete" title={`${toolList[6].title} (D); Delete/Backspace removes selection`} aria-pressed={app.tool === 'delete'} data-testid="tool-delete" onclick={() => activateTool('delete')} />
        <span class="toolbar-space"></span>
        <IconButton icon="undo" label="Undo" title={`Undo (${modName}+Z)`} disabled={!!app.busy || !app.canUndo} onclick={() => app.undo()} />
        <IconButton icon="redo" label="Redo" title={`Redo (Shift+${modName}+Z)`} disabled={!!app.busy || !app.canRedo} onclick={() => app.redo()} />
        {#snippet extraTools()}
        <button class="icon" role={editImage ? undefined : 'menuitemradio'} tabindex={editImage ? undefined : -1} aria-checked={editImage ? undefined : app.tool === 'grain-outline'} aria-label="Outline" title={(pixelsUnavailable ? "Outline a grain (O): uses your drawn path without edge snapping. Shift extends; Alt cuts." : `Outline a grain (O): drag or click corners; Shift extends, Alt cuts, ${modName} draws without snapping.`) + ' Switch to Select (V) to box-select.'} aria-pressed={editImage ? app.tool === 'grain-outline' : undefined} onclick={() => activateTool('grain-outline')} data-testid="tool-outline">Outline</button>
        <button class="icon" role={editImage ? undefined : 'menuitemradio'} tabindex={editImage ? undefined : -1} aria-checked={editImage ? undefined : app.tool === 'grain-brush'} aria-label="Brush" disabled={pixelsUnavailable} title={(pixelsUnavailable ? "Brush needs raw image pixels. Open the raw package to paint grain edges." : "Grain brush (B): paint to add, Alt to erase.") + ' Switch to Select (V) to box-select.'} aria-pressed={editImage ? app.tool === 'grain-brush' : undefined} onclick={() => activateTool('grain-brush')} data-testid="tool-brush">Brush</button>
        {#if canPluck}<button class="icon" role={editImage ? undefined : 'menuitemradio'} tabindex={editImage ? undefined : -1} aria-checked={editImage ? undefined : app.tool === 'pluck'} aria-label="Pluck" aria-pressed={editImage ? app.tool === 'pluck' : undefined} title="Pluck grains for TIMS; Shift-click adds grains (P)" data-testid="tool-pluck" onclick={() => activateTool('pluck')}>Pluck</button>{/if}
        {/snippet}
        {#if editImage}{@render extraTools()}{:else}<MoreMenu label="More tools" title={canPluck ? 'More: Outline, Brush, Pluck' : 'More: Outline, Brush'}>{@render extraTools()}</MoreMenu>{/if}
      {/if}
    </div>
    <div class="glass canvas-entry" data-ui data-mount-inset-top data-testid="canvas-entry">
      <label class="area-picker">Area
        {@render areaSelect()}
      </label>
      {#if !ro}
        <div class="next-spot">
          <span class="faint small">Next spot</span>
          <span class="mono" class:clash={nextNameClash} data-testid="next-name" title={nextName}>{nextName}</span>
          {#if nextNameClash}<span class="clash" data-testid="next-name-clash">already used</span>{/if}
        </div>
        <div class="spot-size">
          <div class="diam">⌀ <SizeBox value={sizeValue} target={sizeTarget} placeholder={sizeSummary.placeholder} onchange={selectionDiameterChange(sizeTarget)} label={`Spot diameter µm: ${sizeCaption}; keys 1–6 pick a preset`} testid="size-toolbar" /></div>
          <span class="faint small">{sizeCaption}{sizeSummary.placeholder === 'mixed' ? ` · ${diameterRange}` : ''}</span>
        </div>
      {/if}
      <button class:primary={ro} aria-pressed={!ro} data-testid="edit-copy" title={app.remote?.offlineAt && app.sync.reachable !== true ? 'Offline copy: read-only until the database is reachable' : undefined} disabled={!!app.busy || app.sync.busy || !!app.remote?.offlineAt && app.sync.reachable !== true} onclick={() => setMode(current(), ro ? 'edit' : 'view', true).catch(e => { app.error = e instanceof Error ? e.message : String(e); })}>{ro ? 'Edit' : 'View'}</button>
      {#if app.discardUndo}<button onclick={() => undoDiscard(current())}>Undo discard</button>{/if}
    {#if !ro && (app.tool === 'grain-add' || spotAfterGrain)}
      <div class="tool-options add-options" data-testid="add-grain-options">
        {#if app.tool === 'grain-add'}
          <SegmentedControl label="Ways to add" size="small" value={effectiveAddMode} onchange={changeAddMode}
            options={addModeOptions} />
          <StatusChip text={`#${addName.number} ${addName.label}`} />
          <span class="faint small" data-testid="add-grain-name">{addName.sample || 'No sample'} · {addName.label}</span>
          {#if effectiveAddMode === 'click'}
            <label class="check">Sensitivity <input type="range" min="1" max="99" step="1" value={addSensitivity} aria-label="Grain sensitivity" oninput={e => sensitivityChange(Number(e.currentTarget.value))} /> {addSensitivity}</label>
          {/if}
          <label class="check"><input type="checkbox" checked={thenSpot} onchange={e => rememberThenSpot(e.currentTarget.checked)} data-testid="add-then-spot" /> then place a spot</label>
          <button class="primary" disabled={addPreview.status !== 'ready'} onclick={acceptGrainPreview} data-testid="add-grain-accept">Accept</button>
          <button onclick={cancelAddPreview} data-testid="add-grain-cancel">Cancel</button>
          {#if addNeedsPixels}<span class="faint small" data-testid="add-grain-pixels-hint">{addPixelsUnavailable ? 'Image pixels are unavailable. Use Draw; Click and Box need pixels.' : 'Click and Box load this area’s full-resolution images when needed.'}</span>{/if}
          {#if addPreview.error}<span class="clash" role="status">{addPreview.error}</span>{/if}
          {#if addOverlaps.length}<span class="clash" role="status" data-testid="add-grain-overlap">Overlaps {addOverlaps.map(g => g.label || `Grain ${g.number}`).join(', ')}. Existing grains stay unchanged.</span>{/if}
        {/if}
        <span class="faint small add-hint" role="status" data-testid="add-grain-hint">{addHint}</span>
      </div>
    {/if}
    {#if !ro && app.tool === 'grain-edit'}
      <div class="tool-options" data-testid="outline-edit-options">
        <span>Drag corners. Click an edge to add. Alt-click a corner to remove.</span>
        <button onclick={() => activateTool('grain-outline')} title="Redraw (O); Shift adds a region, Alt removes a region">Redraw</button>
        <button onclick={() => activateTool('grain-brush')} disabled={pixelsUnavailable} title="Brush (B); Alt erases">Brush</button>
        <button onclick={cancelOutlineTool}>Done</button>
      </div>
    {/if}
    {#if !ro && (app.tool === 'grain-outline' && !pixelsUnavailable || app.tool === 'grain-brush')}
      <div class="tool-options">
        {#if app.tool === 'grain-outline'}<label class="check" title="Pull the outline onto the grain edges near the path"><input type="checkbox" bind:checked={snapEdges} data-testid="snap-edges" /> snap to edges</label>
        {:else}<label class="diam" title="Brush diameter (µm)">⌀ <input type="number" min="2" step="2" bind:value={brushUm} aria-label="Brush µm" />µm</label>{/if}
      </div>
    {/if}
    {#if !ro && !editImage && outlineHint}
      <div class="tool-options" data-testid="outline-tool-guidance">
        <span class="faint small" role="status">{outlineHint}</span>
        {#if app.tool !== 'select'}<button onclick={cancelOutlineTool}>Cancel tool</button>{/if}
      </div>
    {/if}
    </div>
    <div class="glass zoom-controls" data-ui data-mount-inset-bottom role="group" aria-label="Zoom">
      <IconButton icon="minus" label="Zoom out" title="Zoom out (−)" onclick={() => viewer?.zoomBy(1 / 1.5)} />
      <span class="num" data-testid="zoom-percentage">{view ? (view.zoom * 100).toFixed(view.zoom < 0.1 ? 1 : 0) : '—'}%</span>
      <IconButton icon="plus" label="Zoom in" title="Zoom in (+)" onclick={() => viewer?.zoomBy(1.5)} />
      <IconButton icon="fit" label="Fit" title="Fit (0)" onclick={() => viewer?.fitAll()} />
      <button class="icon" title="Pixels 1:1" aria-label="1:1" onclick={() => viewer?.oneToOne()}>1:1</button>
      <IconButton icon="rotate-left" label="Rotate left 15°" title="Rotate left 15° ([)" onclick={() => viewer?.rotateBy(-Math.PI / 12)} />
      <IconButton icon="rotate-right" label="Rotate right 15°" title="Rotate right 15° (])" onclick={() => viewer?.rotateBy(Math.PI / 12)} />
    </div>

    {/if}

    {#if pluck}
      {#key pluck.serial}<PluckPanel bind:grains={pluck.grains} fraction={pluck.fraction} failed={pluck.failed} onclose={() => pluck = null} />{/key}
    {/if}

    {#if !isViewer && app.tool !== 'grain-add' && !spotAfterGrain && panel.open && (focus || focusGrain)}
      <FloatingPanel title={selSpots.length > 1 ? `${selSpots.length} spots` : selGrains.length > 1 ? `${selGrains.length} grains` : focus ? `Spot ${focus.name}` : focusGrain?.artifact ? 'Not a grain' : 'Grain'} bind:x={app.layout.panel.x} bind:y={app.layout.panel.y} onmoved={() => app.saveLayout()} onclose={() => (panel.open = false)}
        passive={passiveInfo}
        minimized={app.layout.infoCollapsed} onminimize={() => { app.layout.infoCollapsed = !app.layout.infoCollapsed; app.saveLayout(); }}>
          {#snippet headerActions()}
            {#if !ro && editableGrain}
              <button class="icon" onclick={editOutline} disabled={!!app.busy} title="Edit selected grain outline (E)" data-testid="card-edit-outline-header">Edit outline</button>
            {/if}
          {/snippet}
          {#if selSpots.length < 2 && focus && resultsBy[focus.id]}
          {@const r = resultsBy[focus.id]}
          {@const d = dateOf(r, app.dateChoice)}
          <div class="resbox" data-testid="spot-results">
            <div class="resdate" data-testid="result-date"><span class="num">{d ? fmtValue(d) : `no ${dateLabel(app.dateChoice)} date`}</span> {#if d}<span class="faint">{`${d.method ?? d.metric} · ${d.utype ?? '2σ'}${d.passes === false ? ' · fails filters' : ''}`}</span>{/if}</div>
            {#if r.flags.length}<div class="flags">{#each r.flags as f (f)}<StatusChip tone="warning" text={f} />{/each}</div>{/if}
            <table class="data kv">
              <tbody>
                {#each otherDates(r, app.dateChoice) as { kind, value } (kind)}<tr><td>{dateLabel(kind)} date</td><td class="num">{fmtValue(value)} <span class="faint">{kind === 'preferred' ? `${value.method ?? value.metric} · ` : ''}{value.utype ?? '2σ'}{value.passes === false ? ' · fails filters' : ''}</span></td></tr>{/each}
                {#each r.ratios as v (v.metric)}<tr><td>{v.metric}</td><td class="num">{fmtValue(v)}{v.utype ? ` (${v.utype})` : ''}</td></tr>{/each}
                {#each r.concentrations as v (v.metric)}<tr><td>{v.metric}</td><td class="num">{fmtValue(v, Math.abs(v.value) >= 100 ? 0 : 1)}</td></tr>{/each}
                {#if r.session_key}<tr><td>session</td><td>{r.session_key}</td></tr>{/if}
              </tbody>
            </table>
            {#if r.acquisition_id}
              <button class="linkout" onclick={() => openAcquisition(r.acquisition_id!)} disabled={false} data-testid="open-acquisition">Open acquisition</button>
            {/if}
          </div>
        {/if}
        <fieldset class="plain" disabled={ro || !!app.busy}>
        {#if selSpots.length > 1}
          <p>{selSpots[0].name} → {selSpots[selSpots.length - 1].name}</p>
          <p class="faint small">Samples: {[...new Set(selSpots.map((s) => s.sample))].join(', ') || '–'}</p>
          <p>{diameterRange}</p>
          <div class="field">Diameter µm <SizeBox value={sizeValue} target={sizeTarget} placeholder={sizeSummary.placeholder} onchange={selectionDiameterChange(sizeTarget)} label="Selected spots diameter µm" testid="size-panel" disabled={ro} /></div>
          <p class="faint small">{sizeCaption}</p>
          {@render spotBatchButtons()}
        {:else if selGrains.length > 1}
          <p>{selectedGrains.length} grains selected</p>
          {@render grainBatchButtons()}
        {:else if focus}
          {@const st = stageOf(app.project?.areas.find((a) => a.id === focus.area_id) ?? null, focus.x_um, focus.y_um)}
          <div class="two">
            <label class="field">Name <input type="text" value={focus.name} onchange={(e) => updateSpot(focus.id, { name: e.currentTarget.value })} data-testid="panel-name" /></label>
            <label class="field" title="The spot's number; the name follows the pattern">n <input type="number" min="1" value={focus.n} onchange={(e) => setSpotN(focus.id, Math.max(1, Math.round(+e.currentTarget.value)))} data-testid="panel-n" /></label>
          </div>
          <div class="field">Diameter µm <SizeBox value={spotDiameter(focus)} target={JSON.stringify([app.id, app.project?.uuid, areaId, focus.id])} placeholder="not set" onchange={singleDiameterChange(focus.id)} label="Diameter µm" testid="size-panel" disabled={ro} /></div>
          <p class="faint small">This spot · sets next spot</p>
          <div class="two">
            <label class="field">Kind
              <select value={focus.kind} onchange={(e) => updateSpot(focus.id, { kind: e.currentTarget.value as SpotKind })}><option value="spot">spot</option><option value="line" disabled={focus.x2_um == null}>line</option><option value="raster" disabled={focus.x2_um == null}>raster</option></select>
            </label>
            <label class="field">x µm <input type="number" step="0.5" value={fmt(focus.x_um, 1)} onchange={(e) => updateSpot(focus.id, { x_um: +e.currentTarget.value })} /></label>
            <label class="field">y µm <input type="number" step="0.5" value={fmt(focus.y_um, 1)} onchange={(e) => updateSpot(focus.id, { y_um: +e.currentTarget.value })} /></label>
          </div>
          <label class="field">Comment <textarea rows="2" value={focus.comment} onchange={(e) => updateSpot(focus.id, { comment: e.currentTarget.value })}></textarea></label>
          <table class="data kv">
            <tbody>
              <tr><td>grain</td><td>{focus.grain_id ? 'on a grain' : 'not on a grain'}</td></tr>
              <tr><td>sample</td><td>{focus.sample}</td></tr>
              {#if laserOf(focus)}
                {@const lf = laserOf(focus)!}
                {@const lu = app.project?.laser?.areas?.[focus.area_id]?.units === 'um' ? 'µm' : 'mm'}
                <tr><td>laser</td><td class="num" data-testid="panel-laser">{(lf.matrix[0] * focus.x_um + lf.matrix[2] * focus.y_um + lf.matrix[4]).toFixed(lu === 'mm' ? 4 : 1)}, {(lf.matrix[1] * focus.x_um + lf.matrix[3] * focus.y_um + lf.matrix[5]).toFixed(lu === 'mm' ? 4 : 1)} {lu}</td></tr>
              {/if}
              <tr><td>stage</td><td class="num">{st ? `${(st[0] / 1e6).toFixed(4)}, ${(st[1] / 1e6).toFixed(4)} mm` : '–'}</td></tr>
              <tr><td>created</td><td>{(focus.created ?? '').replace('T', ' ').slice(0, 19)} {focus.created_by ?? ''}</td></tr>
              <tr><td>id</td><td class="mono small">{focus.id}</td></tr>
            </tbody>
          </table>
          <label class="field">UPbDB acquisition <input type="text" placeholder="id (optional)" value={focus.acquisition_id ?? ''} onchange={(e) => updateSpot(focus.id, { acquisition_id: e.currentTarget.value.trim() || null })} data-testid="panel-acquisition" /></label>
          <button class="linkout" onclick={() => openInUpbdb(focus)} disabled={!hosted} data-testid="open-upbdb"
            title={hosted ? (focus.acquisition_id ? 'Open this acquisition in the Sessions tab' : `Search UPbDB for the label ${focus.name}`) : 'Available when grainatlas runs inside UPb Lab'}>Open in UPbDB</button>
          <div class="two">
            <button onclick={() => renameFromPattern([focus.id])}>Rename from pattern</button>
            {#if focus.kind === 'spot' && focus.area_id === areaId}<button onclick={() => redrawOne(focus.id)} title="Move this spot to another grain without spots, drawn at random" data-testid="panel-redraw">Another random grain</button>{/if}
            <button class="danger" onclick={() => { app.selection = [focus.id]; deleteSelection(); }}>Delete</button>
          </div>
        {:else if focusGrain}
          <table class="data kv">
            <tbody>
              <tr><td>⌀ equivalent</td><td class="num">{fmt(focusGrain.eq_diameter_um, 1)} µm</td></tr>
              <tr><td>length × width</td><td class="num">{fmt(focusGrain.major_um, 1)} × {fmt(focusGrain.minor_um, 1)} µm</td></tr>
              <tr><td>orientation</td><td class="num">{fmt(focusGrain.orientation_deg, 0)}°</td></tr>
              <tr><td>area</td><td class="num">{fmt(focusGrain.area_um2, 0)} µm²</td></tr>
              <tr><td>centroid</td><td class="num">{fmt(focusGrain.centroid_um[0], 1)}, {fmt(focusGrain.centroid_um[1], 1)} µm</td></tr>
              <tr><td>spots</td><td>{grainSpotNames.get(focusGrain.id)?.join(', ') || '–'}</td></tr>
              {#if focusGrain.artifact}
                <tr><td>not a grain</td><td data-testid="artifact-reason">{ARTIFACT_LABELS[focusGrain.artifact]} <button class="link" onclick={() => keepAsGrain(focusGrain!.id)} data-testid="keep-grain">Keep as grain</button></td></tr>
              {:else if focusGrain.kept}
                <tr><td>kept</td><td>flagged, kept by you as a grain</td></tr>
              {/if}
              {#if focusGrain.drawn}
                <tr><td>outline</td><td>drawn by hand (Find again keeps it)</td></tr>
              {/if}
              {#if owners.get(focusGrain.id)}
                <tr><td>owner area</td><td data-testid="owner-area">{ownerNote(focusGrain)}</td></tr>
              {/if}
              <tr><td>id</td><td class="mono small">{focusGrain.id}</td></tr>
            </tbody>
          </table>
          {#if selectedGrainIds.has(focusGrain.id)}
            <div class="row">
              {#if !focusGrain.artifact}
                <button onclick={editOutline} disabled={!editableGrain || !!app.busy} title="Edit outline (E)" data-testid="card-edit-outline">Edit outline</button>
                <button onclick={() => activateTool('grain-outline')} title="Redraw (O); Shift adds a region, Alt removes a region">Redraw</button>
              {/if}
              {#if focusGrain.added}
                <button onclick={() => acceptAdded([focusGrain!.id])} data-testid="accept-grain">Accept</button>
              {/if}
              {#if !focusGrain.artifact}
                <button onclick={markArtifact} title="Unnumbered, left off print sheets and spots; Find again keeps the mark" data-testid="card-not-grain">Not a grain</button>
              {/if}
              <button class="danger" onclick={deleteGrains} title={`Remove it from the project (${modName}+Z undoes)`} data-testid="card-delete-grain">Delete grain</button>
            </div>
          {/if}
        {/if}
        </fieldset>
        {#if focus?.grain_id || focusGrain?.id}<TimsSection grain={(focus?.grain_id ?? focusGrain?.id)!} onedit={(f, failed) => editPluck(f, failed)} />{/if}
      </FloatingPanel>
    {/if}

    {#if !isViewer}
    {#if editImage}
      <aside class="glass side image-editor" data-ui data-mount-inset-right aria-label="Edit image controls">
        {#if noPixels}
          <p class="faint small">Loading this area’s full-resolution images.</p>
        {:else}
        <ImageEditPanel edits={imageEdits} bind:tool={imageTool} bind:radius={brushRadius} hist={rawImageHist} tone={app.tone[areaId]??app.params[areaId].tone} lut={imageLut} bind:more={app.layout.toneMore} bind:before bind:showClipping {gpu} autoDisabled={!!app.busy||!mosaic} autoTone={()=>void autoTone(areaId)} toneStart={()=>app.checkpoint()} toneEnd={(carry=true)=>app.rememberTone(areaId,carry)} leftOff={cropExcluded.size} registered={cropRegistered} canUndo={app.canUndo} canRedo={app.canRedo} change={changeImage} undo={()=>app.undo()} redo={()=>app.redo()} close={()=>{editImage=false;imageTool=null;polygonPoints=[];}} finishPolygon={finishImagePolygon} polygonCount={polygonPoints.length} readOnly={ro} />
        {/if}
      </aside>
    {:else if app.layout.sideCollapsed}
      <aside class="glass side-mini" data-ui data-mount-inset-top>
        <button class="icon" onclick={() => { app.layout.sideCollapsed = false; app.saveLayout(); }} title="Show the side panel" aria-label="Show the side panel" aria-expanded={false} data-testid="side-expand">‹ Panel</button>
      </aside>
    {:else}
    <aside bind:this={side} class="glass side" data-ui data-mount-inset-right>
      <div class="panel-heading">
        <span>Image panels</span>
        <button class="icon fold" onclick={() => { app.layout.sideCollapsed = true; app.saveLayout(); }} title="Fold the side panel away" aria-label="Fold the side panel" aria-expanded={true} data-testid="side-collapse">›</button>
      </div>
      <div class="tabs" tabindex="-1" role="tablist" aria-label="Canvas panel" onkeydown={tabKeydown}>
        <button role="tab" id="canvas-tab-spots" aria-controls="canvas-panel" aria-selected={tab === 'spots'} tabindex={tab === 'spots' ? 0 : -1} onclick={() => (tab = 'spots')}>Spots <span class="faint">{spots.length}</span></button>
        <button role="tab" id="canvas-tab-checks" aria-controls="canvas-panel" aria-selected={tab === 'checks'} tabindex={tab === 'checks' ? 0 : -1} onclick={() => (tab = 'checks')} data-testid="tab-checks">Checks <span class="faint">{app.findings.length}</span></button>
        <button role="tab" id="canvas-tab-grains" aria-controls="canvas-panel" aria-selected={tab === 'grains'} tabindex={tab === 'grains' ? 0 : -1} onclick={() => (tab = 'grains')}>Grains <span class="faint">{grains.length}</span></button>
        <button role="tab" id="canvas-tab-refOverlay" aria-controls="canvas-panel" aria-selected={tab === 'refOverlay'} tabindex={tab === 'refOverlay' ? 0 : -1} onclick={() => (tab = 'refOverlay')} title="Reference image (printout photo, post-laser frame)">Overlay</button>
        <button role="tab" id="canvas-tab-laser" aria-controls="canvas-panel" aria-selected={tab === 'laser'} tabindex={tab === 'laser' ? 0 : -1} onclick={() => (tab = 'laser')} title="Laser stage registration and spot list" data-testid="tab-laser">Laser</button>
        <button role="tab" id="canvas-tab-link" aria-controls="canvas-panel" aria-selected={tab === 'link'} tabindex={tab === 'link' ? 0 : -1} onclick={() => (tab = 'link')} title="Mount, atlas bundle, publishing to UPbDB" data-testid="tab-link">UPbDB</button>
      </div>
      <input type="file" accept="image/*" hidden bind:this={overlayInput} onchange={(e) => { const f = e.currentTarget.files?.[0]; if (f) loadOverlay(f); e.currentTarget.value = ''; }} />
      {#if !ro && app.tool === 'select'}
        <p class="faint small-text" data-testid="box-select-hint">Drag a box for grains. Shift adds, {modName} toggles. Delete removes. Spots take priority in the Spots tab.</p>
      {/if}
      {#if ro}<p class="faint small-text ro-note" data-testid="read-only">Published atlas · read-only</p>{/if}
      <div id="canvas-panel" role="tabpanel" tabindex="0" aria-labelledby={`canvas-tab-${tab}`} class="tabbody"><fieldset class="plain" disabled={(ro && tab !== 'link' && tab !== 'checks') || (tab === 'grains' && !!app.busy)}>
      {#if tab === 'spots'}
        {#if !ro}
          <div class="presets"><SegmentedControl label="Spot diameter" size="small" wrap value={String(sizeValue)} onchange={value => setDiameter(Number(value))}
            options={app.settings.spot_presets_um.map((d, i) => ({ value: String(d), label: `${d} µm`, title: `Preset ${i + 1}` }))} /></div>
          {#if grains.length}<div class="row"><button onclick={() => (randomOpen = true)} disabled={!!app.busy} title="Place spots on grains drawn at random" data-testid="random-spots">Random spots…</button></div>{/if}
        {/if}
        {#if missingSizes}<p class="faint small" data-testid="spots-no-size">{missingSizes} {missingSizes === 1 ? 'spot has' : 'spots have'} no size{#if !ro} <button onclick={fixSizes}>Fix sizes…</button>{/if}</p>{/if}
        {#if !ro && !pixelsUnavailable && areaId && !grains.length}
          <p class="faint small-text" role="status" data-testid="spots-grain-status">{detections.length ? 'No grains found; only flagged outlines. Open Grains to review them.' : segmentationStatus.message}</p>
          <div class="row">
            <button class="primary" onclick={findGrains} disabled={!!app.busy} data-testid="spots-find-grains">{app.grains[areaId] !== undefined ? 'Find again' : 'Find grains'}</button>
          </div>
        {/if}
        {#if selectedHere > 1}
          <div class="panel">
            <span data-testid="spot-sel-count">{selectedHere} selected</span>
            <p class="faint small">{diameterRange}</p>
            {@render spotBatchButtons(true)}
          </div>
        {/if}
        {#if !ro}
        <div class="sample-fields">
          <label class="field">Sample <input type="text" value={sample} title={sample} aria-label="Sample" aria-describedby="sample-full-value" onchange={(e) => setSample(e.currentTarget.value)} data-testid="sample" />
            <span id="sample-full-value" class="faint small sample-full-value" data-testid="sample-full-value">{sample}</span>
          </label>
          <label class="field">Pattern <input type="text" bind:value={app.settings.naming_pattern} onchange={() => app.saveSettings()} /></label>
        </div>
        <label class="field">Name pattern for this area
          <input type="text" value={app.settings.area_patterns?.[areaId!] ?? ''} placeholder={app.settings.naming_pattern} onchange={(e) => setAreaPattern(e.currentTarget.value)} data-testid="area-pattern" />
        </label>

        {/if}
        <div class="list">
          <table class="data" aria-rowcount={Math.max(2, tableSpots.length + 1)}>
            <thead><tr><th aria-sort={spotSort === 'name' ? 'ascending' : 'none'}><button class="link" onclick={() => spotSort = spotSort === 'name' ? null : 'name'}>Name</button></th><th aria-sort={spotSort === 'diameter' ? 'ascending' : 'none'}><button class="link" onclick={() => spotSort = spotSort === 'diameter' ? null : 'diameter'}>⌀ (µm)</button></th></tr></thead>
            <VirtualRows bind:this={spotRows} items={tableSpots} columns={2}>
              {#snippet row(s, index)}
                <tr aria-rowindex={index + 2} data-spot-id={s.id} class:selected={selectedSpotIds.has(s.id)} onclick={(e) => spotRow(s, e)}>
                  <td class="spot-name">{s.name}</td><td class="num">{spotDiameter(s) ?? 'not set'}</td>
                </tr>
              {/snippet}
              {#snippet empty()}
                <tr><td colspan="2" class="muted">{areaSpots.length ? 'No spots match the current filter' : ro ? 'No registered spots in this area.' : 'Pick the Spot tool (S) and click on a grain.'}</td></tr>
              {/snippet}
            </VirtualRows>
          </table>
        </div>
      {:else if tab === 'checks'}
        <h3>Project checks</h3>
        <p class="faint small-text">Warnings for all areas. Running checks changes nothing. Results describe the last run.</p>
        <div class="row wrap">
          <button onclick={() => checkNow()} disabled={checksBusy} data-testid="run-checks">{checksBusy ? 'Checking…' : 'Run checks'}</button>
          <button onclick={() => labelInput?.click()}>Load labels…</button>
          {#if app.server && app.mountId}
            <button onclick={() => { app.checkLabels = null; void checkNow(true); }} disabled={checksBusy} data-testid="refresh-labels">Refresh labels</button>
          {/if}
          {#if app.checkLabels !== null}<button onclick={() => { app.checkLabels = null; void checkNow(); }}>Use mount labels</button>{/if}
        </div>
        <input type="file" accept=".txt,.csv,text/plain,text/csv" hidden bind:this={labelInput} data-testid="labels-input" onchange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void loadLabels(f); e.currentTarget.value = ''; }} />
        <p class="faint small-text">{app.checkLabels !== null ? `${app.checkLabels.length} labels loaded from file` : app.mountLabelsCount !== null ? `${app.mountLabelsCount} acquisition labels from the linked mount` : 'Load a label list or link a mount to compare names.'}</p>
        {#if app.checkLabelsError}<p class="faint small-text" role="status" data-testid="labels-error">{app.checkLabelsError}</p>{/if}
        {#if app.findings.some((f) => f.code === 'near_miss')}
          <button onclick={() => applySuggestions(app.findings)} disabled={ro} data-testid="apply-suggestions">Apply all suggestions</button>
        {/if}
        {#if app.checksRan && !app.findings.length}<p>No warnings.</p>{/if}
        {#each checkGroups as group (group.code)}
          <section class="check-group" data-testid={`check-${group.code}`}>
            <h4>{CHECK_TITLES[group.code] ?? group.code} ({group.rows.length})</h4>
            {#each group.rows as f}
              <div class="check-row">
                <button class="finding" onclick={() => selectFinding(f)}>{f.message}</button>
                {#if f.code === 'never_segmented'}<button onclick={() => (tab = 'grains')} title="Find grains in all areas from the Grains tab">Open Grains</button>{/if}
                {#if f.code === 'near_miss'}<button onclick={() => applySuggestions([f])} disabled={ro}>Rename to label</button>{/if}
              </div>
            {/each}
          </section>
        {/each}
      {:else if tab === 'laser'}
        <h3 class="sub">Chromium laser</h3>
        <ChromiumPanel areaId={areaId ?? ''} selectedSpots={app.selection} selectedGrains={selGrains} bind:marks={chromiumMarks} ongoto={(a, x, y) => void gotoPoint(a, x, y)} />
        <details class="other-laser">
          <summary>Other laser software (one area at a time)</summary>
          <LaserPanel {core} {areaId} {spots} selected={app.selection} />
        </details>
      {:else if tab === 'link'}
        <MountPicker value={app.project?.upbdb.mount_id ?? null} onchange={setMount} disabled={ro} />
        <p class="faint small-text">Server: {app.server ?? 'none — set it in Settings'}</p>
        <h3 class="sub">Atlas bundle</h3>
        <p class="faint small-text">The corrected mosaic as 256 px WebP tiles ({app.link.quality >= 100 ? 'lossless' : `near-lossless ${app.link.quality}`}), grains, spots, scale bars and this project, with a hash of every file. The raw SEM package is not included.</p>
        <div class="row">
          <button onclick={() => withCanvasPixels(()=>saveAtlas(false),true)} disabled={pixelsUnavailable || (core?.kind !== 'tauri' && !canSaveFolder())} title={core?.kind === 'tauri' || canSaveFolder() ? 'Write a <project id>.atlas folder' : 'This browser cannot write folders: save the zip'} data-testid="save-atlas-folder">Save folder</button>
          <button onclick={() => withCanvasPixels(()=>saveAtlas(true),true)} disabled={pixelsUnavailable} title={pixelsUnavailable ? 'Needs the stitched mosaic: open the raw package' : ''} data-testid="save-atlas-zip">Save zip</button>

        </div>
        <Stepper label="Publishing steps" steps={[
          { label: 'Check', fullName: 'Project checks', detail: app.checksRan ? `${app.findings.length} warnings` : 'Not checked', state: app.checksRan ? 'done' : publishStage === 0 ? 'current' : 'pending' },
          { label: 'Names', fullName: 'Spot names', detail: `${namedSpotCount} of ${app.spots.length}`, state: app.spots.length && namedSpotCount === app.spots.length ? 'done' : publishStage === 1 ? 'current' : 'pending' },
          { label: 'Upload', fullName: 'Publish to UPbDB', detail: app.sync.imageBusy ? app.sync.imageProgress ? `${app.sync.imageProgress.done} of ${app.sync.imageProgress.total}` : 'Working…' : `${app.project?.upbdb.published?.length ?? 0} versions`, state: publishStage === 2 ? 'current' : 'pending' },
        ]} onselect={index => { if (index === 0) tab = 'checks'; else if (index === 1) tab = 'spots'; else publicationOpen = true; }} />
        {#if app.sync.imageBusy}<ProgressBar value={app.sync.imageProgress?.done} total={app.sync.imageProgress?.total ?? 0} noun="Image files synced" />{/if}
        <details bind:open={publicationOpen}><summary>Advanced</summary><div class="row">
          <button onclick={() => withCanvasPixels(()=>publish(),true)} disabled={oversightSession.readOnly || pixelsUnavailable || !app.server || !app.project?.upbdb.mount_id} data-testid="publish"
            title={pixelsUnavailable ? 'New pixels need the raw package: open it to re-stitch and publish' : !app.server ? 'Set the UPbDB server in Settings' : !app.project?.upbdb.mount_id ? 'Link the project to a mount first' : 'POST the bundle to /v1/mounts/{mount}/atlas'}>Publish to UPbDB</button>
        </div></details>
        {#if app.project?.upbdb.published?.length}
          <table class="data" data-testid="published">
            <thead><tr><th>Published</th><th>Version</th><th>atlas.json</th></tr></thead>
            <tbody>
              {#each [...app.project.upbdb.published].reverse() as pb (pb.at)}
                <tr title="{pb.server} · mount {pb.mount_id}"><td>{pb.at.replace('T', ' ').slice(0, 16)}</td><td class="num">{pb.version ?? '–'}</td><td class="mono small">{pb.atlas_sha256.slice(0, 12)}</td></tr>
              {/each}
            </tbody>
          </table>
        {/if}
        <h3 class="sub">Results</h3>
        {#if !mountId || !app.server}
          <p class="faint small-text">With a server and a linked mount, the dates, ratios, concentrations and flags UPbDB holds for these spots show here and on the canvas.</p>
        {:else}
          <p class="faint small-text" data-testid="results-status">
            {#if app.results?.loading}Loading results…{:else if app.results?.error}{app.results.error}{:else if app.results?.data}{Object.keys(resultsBy).length} of {app.spots.length} spots have results ({app.results.data.run ?? 'preferred'} run){app.results.at ? `, fetched ${app.results.at.slice(11, 16)}` : ''}.{/if}
          </p>
          <div class="row">
            <button onclick={() => refreshResults()} disabled={app.results?.loading} data-testid="refresh-results">Refresh results</button>
            <label class="check"><input type="checkbox" bind:checked={app.layers.results} /> show on the canvas</label>
          </div>
          <div class="two">
            <label class="field">Colour by
              <select bind:value={app.colourBy} data-testid="colour-by">
                {#each metrics as m (m)}<option value={m}>{m}</option>{/each}
              </select>
            </label>
            {#if app.colourBy === 'date'}
              <label class="field">Date
                <select bind:value={app.dateChoice} data-testid="date-choice">{@render dateOptions()}</select>
              </label>
            {/if}
          </div>
          <p class="faint small-text">Read from UPbDB each time; nothing is stored in the project.</p>
        {/if}
      {:else if tab === 'refOverlay'}
        <p class="muted small-text">Lay a reference image over the mosaic (a photo of an annotated printout, a post-laser frame) and register it by clicking pairs of the same feature: first on the image, then on the mosaic. One pair moves it, two scale and rotate it, three or more fit an affine transform.</p>
        <div class="row">
          <button class="primary" onclick={() => overlayInput?.click()}>{refOverlay ? 'Load again / replace' : 'Load image'}</button>
          {#if refOverlay}<button class="danger" onclick={() => { const { [areaId!]: _, ...rest } = app.overlays; app.overlays = rest; if (app.tool === 'pair') app.tool = 'select'; }}>Remove</button>{/if}
        </div>
        {#if refOverlay}
          <p class="faint">{refOverlay.name} · {refOverlay.w}×{refOverlay.h} px{refOverlay.url ? '' : ' (choose the file again to show it)'}</p>
          <label class="check"><input type="checkbox" checked={refOverlay.visible} onchange={(e) => setOverlay({ visible: e.currentTarget.checked })} /> show</label>
          <label class="field">Opacity {Math.round(refOverlay.opacity * 100)}%
            <input type="range" min="0" max="1" step="0.05" value={refOverlay.opacity} oninput={(e) => setOverlay({ opacity: +e.currentTarget.value })} />
          </label>
          <div class="row">
            <button aria-pressed={app.tool === 'pair'} onclick={() => { app.tool = app.tool === 'pair' ? 'select' : 'pair'; pairPending = null; }} data-testid="pair-tool">{app.tool === 'pair' ? 'Done pairing' : 'Add point pairs'}</button>
            <button onclick={() => refit(refOverlay.pairs.slice(0, -1))} disabled={!refOverlay.pairs.length}>Undo last pair</button>
          </div>
          {#if app.tool === 'pair'}
            <p class="accent">{pairPending ? '2 · now click the same feature on the mosaic (image faded)' : '1 · click a feature on the image'}</p>
          {/if}
          <table class="data">
            <thead><tr><th>Pair</th><th>Residual µm</th></tr></thead>
            <tbody>
              {#each refOverlay.pairs as _, i (i)}<tr><td>{i + 1}</td><td class="num">{refOverlay.pairs.length > 3 && refOverlay.residuals_um?.[i] != null ? refOverlay.residuals_um[i].toFixed(1) : '–'}</td></tr>{/each}
            </tbody>
          </table>
          {#if refOverlay.pairs.length > 3}<p class="muted">Fit RMS <b class="num">{refOverlay.rms_um.toFixed(1)} µm</b> over {refOverlay.pairs.length} pairs.</p>{/if}
          <p class="faint small-text">Use the Spot tool with a pattern such as <code>{'{sample}_{n}'}</code> and set Next n to the instrument run number; it counts up across samples unless restart is on.</p>
        {/if}
      {:else if segParams}
        <details class="params" onchange={() => app.persist()}>
          <summary>Segmentation</summary>
          <label class="field">Signal
            <select bind:value={segParams.signal} data-testid="signal">
              <option value={null}>{autoSignal}</option>
              <option value="cl">CL (cathodoluminescence)</option>
              <option value="bse">BSE (backscattered electrons)</option>
            </select>
          </label>
          <label class="field">Grains are
            <select bind:value={segParams.polarity} data-testid="polarity"><option value="bright">brighter than the epoxy</option><option value="both">brighter or darker (CL: also CL-dark grains)</option><option value="dark">darker (transmitted light)</option></select>
          </label>
          {#if segParams.polarity === 'both'}
            <label class="field">Dark below the local epoxy level by (fraction) <input type="number" step="0.05" min="0.05" max="0.95" bind:value={segParams.dark_rel} /></label>
          {/if}
          <p class="faint small-text">Artifacts are flagged, not deleted: they show dimmed with their reason and can be kept as grains.</p>
          <label class="check"><input type="checkbox" bind:checked={segParams.flag_bubbles} disabled={effectiveSignal === 'bse'} /> flag epoxy bubbles and their halos</label>
          {#if effectiveSignal === 'bse'}<p class="faint small-text">not used on BSE images</p>{/if}
          <label class="check"><input type="checkbox" bind:checked={segParams.flag_slivers} /> flag tile-seam slivers (and cut seam lines)</label>
          <label class="check"><input type="checkbox" bind:checked={segParams.flag_blocks} /> flag exposure-step tile blocks</label>
          <label class="check"><input type="checkbox" bind:checked={segParams.flag_specks} /> flag specks</label>
          <label class="field">Reference grain size (µm, 0 = the area's median) <input type="number" min="0" bind:value={segParams.reference_size_um} /></label>
          <label class="field">Maximum size (µm, 0 = none) <input type="number" min="0" bind:value={segParams.max_size_um} /></label>
          <label class="field">Threshold
            <select bind:value={segParams.method}><option value="background">background + margin</option><option value="otsu">Otsu</option></select>
          </label>
          <label class="field">Fixed threshold (0–1, empty = automatic)
            <input type="number" step="0.01" min="0" max="1" value={segParams.threshold ?? ''} oninput={(e) => (segParams.threshold = e.currentTarget.value === '' ? null : +e.currentTarget.value)} />
          </label>
          <label class="field">Minimum size (µm) <input type="number" min="1" bind:value={segParams.min_size_um} /></label>
          <label class="check"><input type="checkbox" bind:checked={segParams.split} /> split touching grains</label>
          <label class="check"><input type="checkbox" bind:checked={segParams.grabcut} /> GrabCut refinement (slower)</label>
        </details>
        {#if segmentationStatus.message}
          <p class="faint small-text" style:color={segmentationStatus.warning ? 'var(--warning)' : undefined} data-testid="grain-status" role="status">{segmentationStatus.message}</p>
        {/if}
        <div class="row" data-testid="grain-actions">
          <button class="primary" onclick={findGrains} disabled={pixelsUnavailable || !!app.busy} title={pixelsUnavailable ? 'Needs the stitched mosaic: open the raw package' : ''} data-testid="find-grains">{app.grains[areaId] !== undefined ? 'Find again' : 'Find grains'}</button>
          {#if app.grains[areaId] !== undefined}
            <button onclick={findMissedGrains} disabled={pixelsUnavailable || !!app.busy} title="Adds grains that no outline covers; existing grains, numbers and spots stay as they are" data-testid="find-missed-grains">Find missed grains</button>
          {/if}
          <button class:danger={confirmAll} onclick={findAll} disabled={pixelsUnavailable || !!app.busy} title={missingGrainAreas ? 'Areas that already have grains are left as they are' : 'Finds grains again in every area; hand edits to outlines are replaced'} data-testid="find-all-grains">{allGrainsLabel}</button>
          <button onclick={() => app.grainExportPrompt = true} disabled={!Object.values(app.grains).some(gs => gs.some(g => !g.artifact)) || !!app.busy}>Export grains...</button>
          <button onclick={() => app.mosaicExportPrompt = true} disabled={!app.project?.areas.length || !!app.busy}>Export mosaic...</button>
          <button onclick={exportGrains} disabled={!grains.length}>Grain CSV</button>
        </div>
        <div class="row">
          {#if selGrains.length}<span data-testid="grain-sel-count">{selGrains.length} selected</span>{/if}
          <button onclick={refine} disabled={!selGrains.length || pixelsUnavailable} title="GrabCut on the selected grains">Refine</button>
          <button onclick={merge} disabled={selectedGrains.filter((g) => !g.artifact).length < 2} title="Shift-click grains to select several">Merge</button>
          <button onclick={markArtifact} disabled={!selGrains.some((id) => grains.some((g) => g.id === id))} title="Not a grain: unnumbered, left off print sheets and spots" data-testid="mark-artifact">Not a grain</button>
          <button onclick={() => keepAsGrains(selGrains)} disabled={!selectedGrains.some((g) => g.artifact)}>Keep as grain</button>
          <button onclick={() => acceptAdded(selGrains)} disabled={!selectedGrains.some((g) => g.added)}>Accept</button>
          <button class="danger" onclick={deleteGrains} disabled={!selGrains.length}>Delete</button>
        </div>
        {#if addedCount}
          <div class="row" data-testid="added-review">
            <span class="faint small">{addedGrainCount ? plural(addedGrainCount, 'new grain', 'new grains') : 'New flagged detections'} to review</span>
            <label class="check"><input type="checkbox" bind:checked={showOnlyNew} /> show only new</label>
            <button onclick={() => acceptAdded()} data-testid="accept-all-grains">Accept all</button>
          </div>
        {/if}
        {#if dupCount}
          <p class="muted small-text" data-testid="dup-note">{dupCount} of {grains.length} are duplicates of grains another area owns (dashed outlines; left off print sheets).</p>
        {/if}
        <div class="list">
          <table class="data" aria-rowcount={Math.max(2, tableGrains.length + 1)}>
            <thead><tr><th>Grain</th><th>⌀ µm</th><th>L × W µm</th><th>spots</th><th>owner</th></tr></thead>
            <VirtualRows bind:this={grainRows} items={tableGrains} columns={5}>
              {#snippet row(g, index)}
                <tr aria-rowindex={index + 2} class:cropped={cropExcluded.has(g.id)} title={cropExcluded.has(g.id)?'Left off print sheets by image crop or mask':undefined} data-grain-id={g.id} class:selected={selectedGrainIds.has(g.id)} onclick={(e) => grainRow(g, e)}>
                  <td>{grainNumber(g)}</td><td class="num">{fmt(g.eq_diameter_um)}</td><td class="num">{fmt(g.major_um)} × {fmt(g.minor_um)}</td><td class="num">{grainSpotCounts.get(g.id) || ''}</td>
                  <td class="owner" title={ownerNote(g)}>{#if owners.get(g.id)?.duplicate_of}{@const o = owners.get(g.id)!}→ {areaLabel(o.owner_area)}{:else if owners.get(g.id)?.cut}cut{/if}</td>
                </tr>
              {/snippet}
              {#snippet empty()}
                <tr><td colspan="5" class="muted">{showOnlyNew || !app.showNeighbourGrains ? 'No grains match the current filter' : 'No grains in this area.'}</td></tr>
              {/snippet}
            </VirtualRows>
          </table>
        </div>
        {#if artifacts.length}
          <details class="artifacts" data-testid="artifact-list">
            <summary>Not grains <span class="faint">{artifacts.length}: {artifactCounts}</span></summary>
            <table class="data">
              <thead><tr><th>why</th><th>⌀ µm</th><th></th></tr></thead>
              <tbody>
                {#each tableArtifacts as g (g.id)}
                  <tr class:cropped={cropExcluded.has(g.id)} title={cropExcluded.has(g.id)?'Left off print sheets by image crop or mask':undefined} data-grain-id={g.id} class:selected={selectedGrainIds.has(g.id)} onclick={(e) => grainRow(g, e)}>
                    <td title={ARTIFACT_LABELS[g.artifact!]}>{g.artifact}</td><td class="num">{fmt(g.eq_diameter_um)}</td>
                    <td><button class="link" onclick={(e) => { e.stopPropagation(); keepAsGrain(g.id); }} data-testid="keep-artifact">Keep as grain</button></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </details>
        {/if}
      {/if}
      </fieldset></div>
      <!-- Outside the fieldset: clearing a filter changes no data, so it works read-only too. -->
      {#if (tab === 'spots' && !tableSpots.length && areaSpots.length) || (tab === 'grains' && !tableGrains.length && (showOnlyNew || !app.showNeighbourGrains))}
        <div class="row"><button onclick={showAll} data-testid="show-all">Show all</button></div>
      {/if}
      {#if !ro}
      <details class="spot-entry" open={app.layout.spotEntryOpen} ontoggle={(e) => { if (app.layout.spotEntryOpen === e.currentTarget.open) return; app.layout.spotEntryOpen = e.currentTarget.open; app.saveLayout(); }}>
        <summary>Spot entry</summary>
        <div class="entry-body">
          <div class="diam">⌀ <SizeBox value={sizeValue} target={sizeTarget} placeholder={sizeSummary.placeholder} onchange={selectionDiameterChange(sizeTarget)} label={`Spot diameter µm: ${sizeCaption}`} testid="size-side" /></div>
          <span class="faint small">{sizeCaption}{sizeSummary.placeholder === 'mixed' ? ` · ${diameterRange}` : ''}</span>
          <div class="next-entry">
            <label class="field" title="Next n counts up across samples unless restart is on; clear it to continue above the highest existing number.">Next n
              <input type="number" min="1" placeholder="auto ({automaticN})" data-testid="next-n" value={app.nextN ?? ''} oninput={(e) => { const n = e.currentTarget.valueAsNumber; app.nextN = Number.isFinite(n) ? Math.max(1, Math.round(n)) : null; }} />
            </label>
            <div class:clash={nextNameClash}><span class="mono" title={nextName}>{nextName}</span>{#if nextNameClash} <span>already used</span>{/if}</div>
          </div>
          <label class="check"><input type="checkbox" bind:checked={app.settings.snap} onchange={() => app.saveSettings()} /> snap (⌥ = free)</label>
          <label class="check"><input type="checkbox" bind:checked={app.settings.n_per_sample} onchange={() => { app.nextN = null; app.saveSettings(); app.persist(); }} /> restart at 1 for each sample</label>
        </div>
      </details>
      {/if}
      <details class="layers" open={app.layout.layersOpen} ontoggle={(e) => { app.layout.layersOpen = e.currentTarget.open; app.saveLayout(); }}>
        <summary>Layers</summary>
        <div class="two">
          <label class="check"><input type="checkbox" bind:checked={app.layers.outlines} /> outlines</label>
          <label class="check"><input type="checkbox" bind:checked={app.layers.artifacts} /> not grains</label>
          <label class="check"><input type="checkbox" bind:checked={app.layers.numbers} /> numbers</label>
          <label class="check"><input type="checkbox" bind:checked={app.layers.spots} /> spots</label>
          <label class="check"><input type="checkbox" bind:checked={app.layers.labels} /> names and labels</label>
          <label class="check"><input type="checkbox" bind:checked={app.layers.scalebars} /> scale bars</label>
          <label class="check"><input type="checkbox" bind:checked={app.layers.results} /> results</label>
          <label class="check"><input type="checkbox" bind:checked={panel.open} /> info panel</label>
        </div>
      </details>
      {#if !ro}
        <div class="row panel-footer">
          <button onclick={() => exportSpots('csv')} disabled={!app.spots.length} data-testid="export-csv">Spots CSV</button>
          <button onclick={() => exportSpots('geojson')} disabled={!app.spots.length && !grains.length}>GeoJSON</button>
          <button onclick={() => renameFromPattern(app.selection.length ? app.selection : spots.map((s) => s.id))} disabled={!spots.length} title="Rename the selected spots (or all in this area) from the pattern">Rename</button>
        </div>
      {/if}
    </aside>
    {/if}

    {/if}

    {#if !isViewer && dupCount}
      <div class="glass owner-legend" data-ui data-mount-inset-bottom data-testid="owner-legend">
        {#if app.showNeighbourGrains}
          {#each ownerRows as row (row.area)}
            <div class="owner-row"><span class="owner-swatch" style:color={row.colour}></span><span>{plural(row.count, 'grain', 'grains')} held by {areaLabel(row.area)} (dashed)</span></div>
          {/each}
        {:else}
          <span>{plural(dupCount, 'grain', 'grains')} of neighbouring areas hidden</span>
        {/if}
        <label class="check"><input type="checkbox" bind:checked={app.showNeighbourGrains} /> Show grains of neighbouring areas</label>
      </div>
    {/if}
    {#if (isViewer || app.layers.results) && range}
      <div class="glass legend" data-ui data-testid="results-legend">
        <div class="lt">
          <span>{app.colourBy === 'date' ? `${dateLabel(app.dateChoice)} date` : app.colourBy}{range.unit ? ` (${range.unit})` : ''}</span>
          {#if !isViewer && app.colourBy === 'date'}<label class="field">Date <select bind:value={app.dateChoice} data-testid="legend-date-choice">{@render dateOptions()}</select></label>{/if}
        </div>
        <div class="ramp" style:background={app.colourBy === 'date' ? AGE_RAMP_CSS : RAMP_CSS}></div>
        <div class="ends num"><span>{range.lo.toPrecision(4)}</span><span>{range.hi.toPrecision(4)}</span></div>
        <div class="faint">{shown.length} of {spots.length} spots · <span class="flagkey"></span> flagged</div>
      </div>
    {/if}
    <div class="glass status" data-ui>
      {#if !isViewer && cursorUm}<span class="num">x {cursorUm[0].toFixed(1)} µm, y {cursorUm[1].toFixed(1)} µm</span>{/if}
      {#if snapHint}<span class="accent">snap: {snapHint.what}</span>{/if}
      {#if !isViewer && view}<span class="num muted">{(view.zoom * 100).toFixed(view.zoom < 0.1 ? 1 : 0)}% · {rotDeg.toFixed(0)}°</span>{/if}
      {#if scalebar}
        <span class="bar"><span style:width="{scalebar.px}px"></span>{scalebar.len >= 1000 ? `${scalebar.len / 1000} mm` : `${scalebar.len} µm`}</span>
      {/if}
    </div>
  </div>
{:else}
  <div class="panel" role="status">
    <p>{Number.isFinite(umPerPx) ? 'Waiting for the stitched mosaic.' : 'Area calibration is not available.'}</p>
    <button onclick={() => app.screen = 'area'}>Open area</button>
  </div>
{/if}

<style>
  .tims-badge {pointer-events:none;}
  .tims-badge rect {fill:#18252d;stroke:#fff;stroke-width:1;}
  .tims-badge text {fill:#fff;stroke:none;font:11px var(--font-mono, monospace);}
  .tims-badge.pending rect {stroke-dasharray:3 2;}
  .tims-badge.failed rect {stroke:var(--danger);stroke-width:2;}
  .tims-badge.failed text {fill:var(--danger);}

  .spot-menu { position:fixed; z-index:60; display:grid; padding:var(--space-1); }
  .spot-menu button { text-align:left; }
  .viewer-mode .viewer-controls { right:var(--space-2); max-width:none; flex-wrap:wrap; height:auto; min-height:52px; gap:var(--space-1); padding:var(--space-1); }
  .viewer-controls > select { min-width:0; max-width:100%; font-size:0.75rem; padding:2px; }
  .viewer-controls .area-select { font-size:0.75rem; }
  .viewer-controls button { flex-shrink:0; padding:2px var(--space-2); }
  .viewer-mode .legend { right:var(--space-2); bottom:var(--space-2); width:150px; max-width:45%; padding:var(--space-1); font-size:0.65rem; }
  .viewer-mode .status { max-width:48%; padding:var(--space-1); }

  .selection-rectangle { position: absolute; pointer-events: none; z-index: 6; border: 1px dashed var(--accent); background: color-mix(in srgb, var(--accent) 10%, transparent); }
  tr[data-spot-id], tr[data-grain-id] { user-select: none; -webkit-user-select: none; }

  .check-group { min-width: 0; }
  .check-group h4 { margin: var(--space-2) 0; }
  .check-row { display: grid; gap: var(--space-1); margin-bottom: var(--space-2); }
  .finding { text-align: left; white-space: normal; overflow-wrap: anywhere; }

  tr.cropped {opacity:0.4}
  .side.image-editor {overflow:hidden;font-size:0.8rem}
  .canvas {
    --side-width:clamp(24rem, 32%, 26rem);
    position: absolute;
    inset: 0;
  }
  .toolbar {
    position: absolute; top: 0; left: 0; right: 0; min-width: 0;
    display: flex; flex-wrap: nowrap; gap: var(--space-1); padding: var(--space-2);
    height: 52px; align-items: center; border-radius: 0; z-index: 25;
  }
  .toolbar :global(.segments button) { border: 0; border-radius: 0; }
  .toolbar :global(.segments button + button) { border-left: 1px solid var(--hairline); }
  .toolbar :global(.segments button:first-child) { border-radius: calc(var(--radius-sm) - 1px) 0 0 calc(var(--radius-sm) - 1px); }
  .toolbar :global(.segments button:last-child) { border-radius: 0 calc(var(--radius-sm) - 1px) calc(var(--radius-sm) - 1px) 0; }
  .toolbar-space { flex: 1; }
  .toolbar > .icon { padding: 3px 6px; white-space: nowrap; }
  @media (max-width: 1300px) {
    .toolbar { gap: 2px; padding-inline: var(--space-1); }
    .toolbar > .icon { padding-inline: 4px; font-size: .75rem; }
    .toolbar :global(.segments button) { padding-inline: 5px; font-size: .75rem; }
    .toolbar kbd { font-size: 10px; margin-left: 0; }
    .toolbar .sep { margin-inline: 2px; }
  }
  kbd { color: var(--text-faint); font: 11px var(--font-mono); margin-left: 2px; }
  .canvas-entry { position: absolute; top: 60px; left: var(--space-2); max-width: calc(100% - var(--side-width) - 24px); display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-1); padding: var(--space-1) var(--space-2); font-size: .75rem; }
  .canvas-entry .mono { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; max-width: 100%; }
  .area-picker { display: flex; align-items: center; gap: var(--space-1); min-width: 0; max-width: 100%; }
  .area-select { position: relative; display: inline-grid; min-width: 0; max-width: 100%; font-size: .9rem; }
  .area-measure { visibility: hidden; white-space: pre; overflow: hidden; min-width: 0; padding: .3rem 2.5rem .3rem .5rem; border: 1px solid transparent; }
  .area-select select { position: absolute; inset: 0; width: 100%; height: 100%; min-width: 0; font: inherit; }
  .next-spot, .spot-size { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-1); min-width: 0; max-width: 100%; }
  .next-spot { flex-wrap: nowrap; }
  .next-spot > .faint, .spot-size .diam, .canvas-entry > button { flex-shrink: 0; }
  .canvas-entry .diam { font-size: .75rem; }
  .add-options { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-1); min-width: 0; }
  .add-options input[type=range] { width: 90px; padding: 0; }
  .add-options > span { max-width: 100%; overflow-wrap: anywhere; }
  .add-hint { flex-basis: 100%; }
  .add-preview { fill: color-mix(in srgb, var(--accent) 18%, transparent); stroke: var(--accent); stroke-dasharray: 6 4; }
  .tool-options { flex-basis: 100%; padding-block: var(--space-1); font-size: .8rem; }
  .zoom-controls { position: absolute; right: calc(var(--side-width) + 24px); bottom: var(--space-2); display: flex; align-items: center; padding: var(--space-1); gap: 2px; }
  .zoom-controls .num { min-width: 42px; text-align: center; font-size: .8rem; }
  .zoom-controls .icon { padding: 2px 4px; }
  .folded .zoom-controls { right: var(--space-2); }
  .folded .canvas-entry { max-width: calc(100% - 6rem); }
  .panel-footer { flex: none; border-top: 1px solid var(--hairline); padding-top: var(--space-2); }
  .panel-footer button { font-size: .75rem; }
  .panel-footer button:last-child { margin-left: auto; }
  .folded .legend {
    right: calc(3rem + 2 * var(--space-2));
  }
  .side-mini {
    position: absolute;
    top: 60px;
    right: var(--space-2);
    padding: var(--space-1);
  }
  .panel-heading {display:flex;align-items:center;gap:var(--space-2);font-size:0.75rem;color:var(--text-muted);}
  .fold {
    margin-left: auto;
  }
  .sep {
    width: 1px;
    height: 1.4rem;
    background: var(--hairline);
    margin: 0 var(--space-1);
  }
  .diam {
    display: inline-flex;
    gap: var(--space-1);
    align-items: center;
    font-size: 0.85rem;
    color: var(--text-muted);
  }
  .diam input {
    width: 4.2rem;
  }
  .side {
    position: absolute;
    top: 60px;
    right: var(--space-2);
    bottom: var(--space-2);
    width: var(--side-width);
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    overflow: hidden;
  }
  .spot-entry, .layers, .tabs, .panel-heading { flex: none; }
  .sample-fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr)); gap: var(--space-2); min-width: 0; }
  .sample-fields .field { min-width: 0; }
  .sample-fields input { width: 100%; min-width: 0; }
  .sample-full-value { overflow-wrap: anywhere; user-select: text; }
  .spot-entry { font-size: 0.82rem; }
  .entry-body { display: grid; gap: var(--space-1); padding-block: var(--space-1); }
  .next-entry { display: grid; grid-template-columns: 7.5rem minmax(0, 1fr); gap: var(--space-2); align-items: end; }
  .next-entry > div { padding-bottom: 0.45rem; }
  .next-entry .field { min-width: 0; }
  .next-entry .mono { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .clash { color: var(--warning); }
  .row,
  .presets {
    display: flex;
    gap: var(--space-1);
    flex-wrap: wrap;
  }
  .tabs { display: flex; flex-wrap: nowrap; gap: 0; background: transparent; outline: 0; border-radius: 0; border-bottom: 1px solid var(--hairline); }
  .tabs button { flex: 1; min-width: 0; padding: 5px 3px; font-size: 12px; background: transparent; border: 0; border-radius: 0; border-bottom: 2px solid transparent; }
  .tabs button[aria-selected=true] { color: var(--accent); border-bottom-color: var(--accent); }
  .tabs .faint { display: inline; font-size: 11px; }
  .tabs button:focus-visible { outline-offset: -2px; }

  .two {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--space-2);
  }
  .two > .field {
    min-width: 0;
  }
  .params,
  .layers {
    display: grid;
    gap: var(--space-1);
    font-size: 0.88rem;
  }
  .list {
    flex: 1;
    overflow: auto;
    min-height: 6rem;
  }
  .list tr {
    cursor: pointer;
  }
  .kv td:first-child {
    color: var(--text-muted);
    white-space: nowrap;
  }
  .small {
    font-size: 0.72rem;
    word-break: break-all;
  }
  .status {
    position: absolute;
    bottom: var(--space-2);
    left: var(--space-2);
    display: flex;
    gap: var(--space-4);
    padding: var(--space-1) var(--space-3);
    align-items: center;
    font-size: 0.85rem;
  }
  .accent {
    color: var(--accent);
  }
  .small-text {
    font-size: 0.8rem;
    margin: 0;
  }
  .hidden {
    display: none;
  }
  fieldset.plain {
    border: none;
    margin: 0;
    padding: 0;
    min-width: 0;
    display: contents;
  }
  /* The side panel's tab body scrolls on its own, so the tabs and Layers stay in reach on a
     laptop screen; lists inside keep at least a few rows. */
  .tabbody {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    /* 2px outline + 2px offset; keep the fields in their existing position. */
    padding: var(--space-1);
    margin: calc(-1 * var(--space-1));
  }
  .tabbody .list {
    flex: 1 0 auto;
    max-height: 60vh;
  }
  /* Keep the neighbouring-area legend above the scale and zoom clusters. */
  .owner-legend {
    position: absolute;
    left: var(--space-2);
    bottom: 3.5rem;
    max-width: calc(100% - var(--side-width) - 2rem);
    max-height: 30%;
    overflow: auto;
    overflow-wrap: anywhere;
    padding: var(--space-2) var(--space-3);
    font-size: 0.8rem;
    display: grid;
    gap: var(--space-1);
    z-index: 21;
  }
  .owner-row { display: flex; align-items: center; gap: var(--space-2); }
  .owner-swatch { width: 1.4rem; flex: none; border-top: 2px dashed currentColor; }
  .folded .owner-legend { max-width: calc(100% - 2rem); }
  .legend {
    position: absolute;
    right: calc(var(--side-width) + 2 * var(--space-2));
    bottom: 6rem;
    padding: var(--space-2) var(--space-3);
    font-size: 0.8rem;
    display: grid;
    gap: 2px;
    min-width: 12rem;
  }
  .legend .ramp {
    height: 10px;
    border-radius: 3px;
  }
  .legend .lt { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); white-space: nowrap; }
  .legend .field { display: flex; align-items: center; gap: var(--space-2); }
  .legend select { font-size: inherit; padding: 2px var(--space-1); }
  .legend .ends {
    display: flex;
    justify-content: space-between;
  }
  .flagkey {
    display: inline-block;
    width: 0.8em;
    height: 0.8em;
    border-radius: 50%;
    border: 2px dashed #ff6b6b;
    vertical-align: middle;
  }
  .resbox {
    display: grid;
    gap: var(--space-1);
    padding: var(--space-2);
    border-radius: var(--radius-sm, 6px);
    background: var(--surface-2, transparent);
    border: 1px solid var(--hairline);
  }
  .resdate {
    font-size: 1.05rem;
    font-weight: 600;
  }
  .resdate .faint {
    font-size: 0.75rem;
    font-weight: 400;
  }
  .flags {
    display: flex;
    gap: var(--space-1);
    flex-wrap: wrap;
  }
  :global(.ga-root) .results .rfill {
    stroke: none;
    opacity: 0.85;
  }
  .result-ring { fill: none; vector-effect: non-scaling-stroke; pointer-events: none; }
  .result-ring.inner { stroke: #fff; stroke-width: 1.5px; }
  .result-ring.outer { stroke: #171923; stroke-width: 0.75px; }
  :global(.ga-root) .results .rflag {
    fill: none;
    stroke: #ff6b6b;
    stroke-width: 2px;
    stroke-dasharray: 3 2;
    vector-effect: non-scaling-stroke;
  }
  .sub {
    font-size: 0.85rem;
    margin: var(--space-2) 0 0;
  }
  :global(.ga-root) .refimg {
    vector-effect: none;
  }
  :global(.ga-root) .refmark circle, :global(.ga-root) .refmark line {
    fill: none;
    stroke: var(--ov-measure);
    stroke-width: 2;
  }
  :global(.ga-root) .refmark text {
    fill: var(--ov-measure);
    font: 700 13px var(--font-sans);
    paint-order: stroke;
    stroke: var(--bg);
    stroke-width: 3px;
  }
  :global(.ga-root) .pairmark line {
    stroke: var(--ov-measure);
    stroke-width: 1;
    stroke-dasharray: 3 3;
  }
  :global(.ga-root) .pairmark circle {
    fill: none;
    stroke: var(--ov-measure);
    stroke-width: 1.5;
  }
  :global(.ga-root) .pairmark text {
    fill: var(--ov-measure);
    font: 600 12px var(--font-sans);
  }
  .bar {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }
  .bar span {
    display: inline-block;
    height: 6px;
    border: 2px solid var(--text);
    border-top: 0;
  }
  .inline-edit {
    position: absolute;
    z-index: 30;
    width: 12rem;
    font-family: var(--font-mono);
  }
  .spot-name { overflow-wrap: anywhere; }
  :global(.ga-root) .shell-flash {
    fill: none;
    stroke: var(--ov-number);
    stroke-width: 4;
    opacity: 1;
    pointer-events: none;
  }
  :global(.ga-root) .spot-flash {
    stroke: var(--ov-spot);
    animation: shell-pulse 500ms ease-in-out infinite alternate;
  }
  @keyframes shell-pulse { from { opacity: 0.4; } to { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) {
    :global(.ga-root) .spot-flash { animation: none; }
  }
  :global(.ga-root) :is(.grain, .hover-grain) {
    fill: none;
    stroke: var(--ov-outline);
    stroke-width: 1.6;
    opacity: 0.85;
  }
  :global(.ga-root) :is(.grain, .hover-grain).artifact {
    stroke: var(--ov-artifact, #9a9a9a);
    stroke-dasharray: 2 3;
    opacity: 0.55;
  }
  button.link {
    background: none;
    border: none;
    padding: 0;
    color: var(--accent, inherit);
    text-decoration: underline;
    cursor: pointer;
    font: inherit;
  }
  .artifacts summary {
    cursor: pointer;
    margin: var(--space-1) 0;
  }
  /* A grain another area owns is still a detected grain: dashed, as visible as the others
     (at 0.5 opacity the dashes vanished on BSE epoxy and whole rows looked unsegmented). */
  :global(.ga-root) :is(.grain, .hover-grain).dup {
    stroke-dasharray: 6 3;
    opacity: 0.85;
  }
  :global(.ga-root) :is(.grain, .hover-grain).cut {
    stroke-dasharray: 2 3;
  }
  .owner {
    font-size: 0.8em;
    white-space: nowrap;
    color: var(--text-muted, inherit);
  }
  :global(.ga-root) :is(.grain, .hover-grain).hov {
    opacity: 1;
    stroke-width: 2;
  }
  :global(.ga-root) :is(.grain, .hover-grain).sel {
    stroke: var(--ov-number);
    stroke-width: 2.4;
    fill: color-mix(in srgb, var(--ov-number) 12%, transparent);
  }
  :global(.ga-root) :is(.grain, .hover-grain).added {
    stroke: var(--accent);
    stroke-dasharray: 10 3 2 3;
    opacity: 1;
  }
  :global(.ga-root) :is(.grain, .hover-grain).dup { stroke: var(--grain-owner); }
  :global(.ga-root) .gnum {
    fill: var(--ov-number);
    font: 600 13px var(--font-sans);
    paint-order: stroke;
    stroke: rgba(0, 0, 0, 0.75);
    stroke-width: 3px;
  }
  :global(.ga-root) .gbar line {
    stroke: var(--ov-label);
    stroke-width: 2;
  }
  :global(.ga-root) .gbar text,
  :global(.ga-root) :is(.spot, .hover-spot) text,
  :global(.ga-root) .flabel,
  :global(.ga-root) .mlabel {
    fill: var(--ov-label);
    font: 12px var(--font-sans);
    paint-order: stroke;
    stroke: rgba(0, 0, 0, 0.8);
    stroke-width: 3px;
  }
  :global(.ga-root) :is(.spot, .hover-spot) circle,
  :global(.ga-root) :is(.spot, .hover-spot) rect {
    fill: color-mix(in srgb, var(--ov-spot) 14%, transparent);
    stroke: var(--ov-spot);
    stroke-width: 1.6;
  }
  :global(.ga-root) :is(.spot, .hover-spot) .dot {
    fill: var(--ov-spot);
    stroke: none;
  }
  :global(.ga-root) :is(.spot, .hover-spot).raster rect {
    stroke: var(--ov-raster);
    fill: color-mix(in srgb, var(--ov-raster) 14%, transparent);
  }
  :global(.ga-root) :is(.spot, .hover-spot) .swath {
    stroke: color-mix(in srgb, var(--ov-line) 35%, transparent);
    vector-effect: none;
    stroke-linecap: round;
  }
  :global(.ga-root) :is(.spot, .hover-spot) .axis {
    stroke: var(--ov-line);
    stroke-width: 1.4;
  }
  :global(.ga-root) :is(.spot, .hover-spot).hov circle,
  :global(.ga-root) :is(.spot, .hover-spot).hov rect {
    stroke-width: 2.4;
  }
  :global(.ga-root) :is(.spot, .hover-spot).sel circle,
  :global(.ga-root) :is(.spot, .hover-spot).sel rect,
  :global(.ga-root) :is(.spot, .hover-spot).sel .axis {
    stroke: var(--ov-spot-selected);
    stroke-width: 2.4;
  }
  :global(.ga-root) :is(.spot, .hover-spot).sel text {
    font-weight: 700;
  }
  :global(.ga-root) :is(.spot, .hover-spot).active circle,
  :global(.ga-root) :is(.spot, .hover-spot).active rect,
  :global(.ga-root) :is(.spot, .hover-spot).active .axis {
    stroke: var(--active-spot-colour);
  }
  :global(.ga-root) :is(.spot, .hover-spot).active circle.contrast-halo {
    fill: none;
    stroke: var(--active-spot-halo);
    stroke-width: 4.8;
    pointer-events: none;
  }
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured circle,
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured rect {
    fill: color-mix(in srgb, var(--review-spot-colour) 14%, transparent);
    stroke: var(--review-spot-colour);
  }
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured .axis { stroke: var(--review-spot-colour); }
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured .swath { stroke: color-mix(in srgb, var(--review-spot-colour) 35%, transparent); }
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured .dot { fill: var(--review-spot-colour); stroke: none; }
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured.hov .axis { stroke-width: 2.4; }
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured.sel circle,
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured.sel rect,
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured.sel .axis,
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured.active circle,
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured.active rect,
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured.active .axis { stroke-width: 3.2; }
  /* Image overlays share tokens in both themes; white with a dark edge also covers pale samples. */
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured circle.contrast-halo,
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured rect.contrast-halo,
  :global(.ga-root) :is(.spot, .hover-spot).review-coloured line.contrast-halo {
    fill: none;
    stroke: var(--ov-spot-selected);
    stroke-width: 6.4;
    stroke-linecap: round;
    filter: drop-shadow(0 0 1px #111);
    pointer-events: none;
  }
  :global(.ga-root) .flabel.sel {
    fill: var(--accent);
  }
  :global(.ga-root) .snap circle,
  :global(.ga-root) .snap line,
  :global(.ga-root) .snap path {
    fill: none;
    stroke: var(--accent);
    stroke-width: 1.5;
  }
  :global(.ga-root) .drawing,
  :global(.ga-root) .measure {
    fill: color-mix(in srgb, var(--ov-measure) 12%, transparent);
    stroke: var(--ov-measure);
    stroke-width: 1.6;
    stroke-dasharray: 6 4;
  }
  :global(.ga-root) .lasso {
    fill: color-mix(in srgb, var(--ov-number) 10%, transparent);
    stroke: var(--ov-number);
    stroke-width: 1.6;
    stroke-dasharray: 5 3;
  }
  :global(.ga-root) .lasso.cut,
  :global(.ga-root) .brushstroke.cut {
    stroke: var(--danger);
  }
  :global(.ga-root) .lasso-start {
    fill: var(--ov-number);
  }
  :global(.ga-root) .brushstroke {
    fill: none;
    stroke: color-mix(in srgb, var(--ov-number) 45%, transparent);
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: none;
  }
  :global(.ga-root) .brushcursor {
    fill: none;
    stroke: var(--ov-number);
    stroke-width: 1;
  }
  :global(.ga-root) .splitline {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    stroke: var(--danger);
    stroke-width: 2;
    stroke-dasharray: 6 4;
  }
</style>

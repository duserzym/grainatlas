<script lang="ts">
  import {printPlanningKey} from '../lib/print-planning';
  import {printFileParams} from '../lib/print-defaults';
  import {presentedPrintEdits,presentedPrintPlan,printPresentationParams,printPresentationReason,printCutMatches} from '../lib/print-presentation';
  import {idlePrintNotices} from '../lib/print-notices';
  import {idlePrintNeighbours} from '../lib/print-neighbours';
  import {PrintPageFrame} from '../lib/print-page-frame';
  import { printPreview, focusPrintPreview } from '../lib/print-preview';
  import { printExport } from '../lib/print-export';
  import { defaultPrintSheet } from '../lib/print-defaults';
  import { printAhead, preparationKey, takeWarmOpening, cancelWarmOpening, type PreparedOpening } from '../lib/print-ahead';
  import {publishedPrintTones,preparePublishedPrintTones,printScreenIdentities} from '../lib/published-print';
  import { printScreenSource } from '../lib/print-crops';
  import { printProject, printProjectJson } from '../lib/print-project';
  import {PrintTiming,printUiWork} from '../lib/print-timings';
  import type { Core } from '../lib/core/core';
  import PrintPage from '../components/PrintPage.svelte';
  import {openingPages,EMPTY_PRINT_THUMBNAIL} from '../lib/print-opening-pages';
  import { PrintThumbnails } from '../lib/print-thumbnails';
  import { printThumbnail } from '../lib/print-thumbnail';
  import { PrintOpening } from '../lib/print-opening';
  import { PrintScreen } from '../lib/print-screen';
  import { createScreenPage, revokeScreenPage, screenPage } from '../lib/print-page-urls';
  import { itemPages } from '../lib/page-items/adapter';
  import QuickLayouts from '../components/page-items/QuickLayouts.svelte';
  import { emptyItems, readItems, readDefault, designDefault, DEFAULT_KEY } from '../lib/page-items/model';
  import type { TemplateId } from '../lib/page-items/types';
  import { appStorage } from '../lib/app-storage';
  import PaperBrightness from '../components/PaperBrightness.svelte';
  import { readPaperBrightness, storePaperBrightness, type PaperBrightness as PaperSettings } from '../lib/paper-brightness';
  import { paperDocument, savePaperStrip } from '../lib/print-paper';
  import SampleDetailsDialog from '../components/SampleDetailsDialog.svelte';
  import PasteDetailsDialog from '../components/PasteDetailsDialog.svelte';
  import type { SampleDetails } from '../lib/sample-details';
  import ProgressBar from '../lib/ui/ProgressBar.svelte';
  // Print layout: paper, scale, packing, preview, PDF export and printing.
  // Two styles: print sheets (every grain of
  // the mount once, at a fixed scale, with a mount map and the print_sheet
  // registration for hand spot registration) and the grain / area layout.
  import { current, tabs } from '../lib/store.svelte';
  import { download, savePrintPdf } from '../lib/files';
  import { wholePrintOptions } from '../lib/whole-print';
  import type { DroppedEdit, Grain, LayoutParams, LayoutResult, SheetParams, SheetPlan, SheetResult, WholeParams, WholeResult, Spot, Label, ToneParams } from '../lib/core/types';
  import StripEditor from '../components/StripEditor.svelte';
  import { makePrintEdits, readPrintEdits, storePrintEdits, retainedSheetParameters, StripHistory } from '../lib/strip-edit';
  import { onDestroy, untrack, tick } from 'svelte';
  import { printCache, printFingerprint, revision, type PrintControls, type PrintEditorState } from '../lib/print-cache';
  import { PrintQuality, printPdfName } from '../lib/print-quality';
  import { type PrintDocument } from '../lib/print-document';
  import WindowsPrintDialog, { type WindowsPrintOptions } from '../components/WindowsPrintDialog.svelte';
  import { isDesktop } from '../lib/core/core';
  import { invoke } from '@tauri-apps/api/core';
  import PanZoom from '../lib/canvas/PanZoom.svelte';
  import SpotLabelOverlay from '../components/SpotLabelOverlay.svelte';
  import { isSheetsStyle, pinLabel, sheetGeometryControls, parseLabelSize } from '../lib/print-labels';
  import type { SpotLabelReport } from '../lib/core/types';

  import PickListImport from '../components/PickListImport.svelte';
  import { buildPickListRows, renderPickList, preparePickListSnapshot, type PickListOptions } from '../lib/tims-picklist';
  import { overlayFor } from '../lib/bundle-tone';
  import { requirePublishedAreas, loadRemainingPublished, publishedAreaReady } from '../lib/published-pixels';
  import { bundlePixels } from '../lib/bundle-tone';

  const app = current();
  const paperBrightness = $derived(readPaperBrightness(app.project?.print_settings));
  const outputPaper = () => isSheetsStyle(style) ? paperBrightness : { enabled: false, gamma: 1 };
  function changePaperBrightness(value: PaperSettings) {
    if (!app.project) return;
    storePaperBrightness(app.project, value);
    app.persistPrintLabels();
  }
  async function testStrip(save = false) {
    try {
      const core = await app.core;
      if (save) { await savePaperStrip(core); return; }
      const source = await core.paperOutput(null, paperBrightness);
      printDocument?.cleanup();
      const doc = printDocument = await paperDocument(core, source, [210, 297], paperBrightness);
      if (destroyed) { doc.cleanup(); return; }
      if (isDesktop() && /^Win/i.test(navigator.platform)) windowsPrint = { doc, source, title: 'Paper brightness test strip', paper: [210, 297], pages: 1 };
      else await doc.print('Paper brightness test strip');
    } catch (error) { app.error = String(error); }
  }
  let detailsOpen = $state(false);
  let pasteOpen = $state(false);
  function pasteDetails(next: Record<string, SampleDetails>) {
    if (!app.project || app.readOnly) return;
    app.project.sample_metadata = next;
    app.persistPrintLabels();
  }
  const sampleNames = $derived([...new Set([
    ...(app.project?.areas ?? []).map(a => a.sample || a.name),
    ...Object.values(app.grains).flatMap(gs => gs.map(g => g.sample ?? '').filter(Boolean)),
  ])]);
  function changeDetails(sample: string, next: SampleDetails) {
    if (!app.project || app.readOnly) return;
    app.project.sample_metadata = { ...app.project.sample_metadata, [sample]: next };
    app.persistPrintLabels();
  }
  function copyDetails(field: keyof SampleDetails, value: string) {
    if (!app.project || app.readOnly) return;
    app.project.sample_metadata = { ...app.project.sample_metadata, ...Object.fromEntries(sampleNames.map(name => [name, { ...app.project?.sample_metadata?.[name], [field]: value }])) };
    app.persistPrintLabels();
  }
  function refusedDrop(reason: string) {
    refusedDrops = [{ index: history.count, reason }];
    // The notice is the first content in the strip-controls scroller. Wait for
    // Svelte and then layout, including any selection-driven inspector update.
    void tick().then(() => requestAnimationFrame(() => {
      const scroller = editorControls?.closest('[data-testid=print-controls-scroll]');
      if (!destroyed && scroller) scroller.scrollTop = 0;
    }));
  }
  let moveLabels = $state(false);
  let renderedDisplay = $state('');
  let renderedGeometry = $state('');
  let displayTimer: ReturnType<typeof setTimeout> | undefined;
  let displayRequest = 0;
  let displayFailure = $state('');
  const displayKey = () => JSON.stringify([style, app.project?.sample_metadata, style === 'spots' ? app.printLabels : null, isSheetsStyle(style) ? revision(app.spots) : 0]);
  const geometryKey = (c = controls()) => fingerprint(sheetGeometryControls(c), false);
  function savePin(label: SpotLabelReport['labels'][number], origin: [number, number] | null) {
    app.printLabels = pinLabel($state.snapshot(app.printLabels), label, origin);
    app.persistPrintLabels();
  }
  function resetLabels() {
    if (!labelPins || !confirm(`Reset ${labelPins} pinned spot label${labelPins === 1 ? '' : 's'}?`)) return;
    app.printLabels = { ...$state.snapshot(app.printLabels), pins: {} }; app.persistPrintLabels();
  }
  function labelsChanged(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const size = parseLabelSize(input.value);
    if (size === null) { input.value = app.printLabels.size_mm === 'auto' ? 'Auto' : String(app.printLabels.size_mm); return; }
    app.printLabels = { ...$state.snapshot(app.printLabels), size_mm: size };
    input.value = size === 'auto' ? 'Auto' : String(size);
    app.persistPrintLabels();
  }
  async function refreshLabels() {
    if (destroyed || app.busy || editorPending || refreshPending || !result || !isSheetsStyle(style)) return;
    if (sheetMode === 'whole') { await generateSheets(); return; }
    if (!automaticPlan || geometryKey() !== renderedGeometry) return;
    if (style === 'sheets' && !printCutMatches(automaticPlan, sheet, app.project?.print_items)) return;
    const token = ++displayRequest, key = displayKey(), c = controls();
    const generationKey = fingerprint(c);
    displayFailure = '';
    refreshPending = true;
    try {
      const details = $state.snapshot(app.project?.sample_metadata ?? {});
      const base = presentedPrintPlan(automaticPlan, $state.snapshot(sheet), style, $state.snapshot(app.project?.print_items), $state.snapshot(app.spots), $state.snapshot(app.printLabels), details);
      const core = await app.core;
      if (app.project && JSON.stringify(sheets?.plan.meta.sample_metadata ?? automaticPlan.meta.sample_metadata ?? {}) !== JSON.stringify(details)) {
        await core.loadProject(printProjectJson(app.project,app.spots,app.printLabels,value=>$state.snapshot(value)));
      }
      const stored = readPrintEdits(app.project?.print_sheets);
      const input = history.count ? makePrintEdits(base, $state.snapshot(history.edits), sheets?.plan ?? base, stored?.anchors, stored?.version === 3) : [];
      const r = await core.printPlanRender(base, presentedPrintEdits(base,input,app.project?.print_items), app.grains, $state.snapshot(publishedPrintTones(app)), pageIdx);
      if (destroyed || token !== displayRequest || key !== displayKey()) { if(r.job_id) await core.printTask(r.job_id,'cancel').catch(()=>{}); return; }
      showSheets(r,core); madeControls = c; madeWith = generationKey; renderedDisplay = key;
    } catch (error) { if (!destroyed && token === displayRequest && key === displayKey()) { displayFailure = key; app.error = String(error); } }
    finally { await tick(); if (!destroyed) refreshPending = false; }
  }
  $effect(() => {
    const key = displayKey();
    if (!result || !isSheetsStyle(style) || !renderedDisplay || renderedDisplay === key || displayFailure === key || app.busy || editorPending || refreshPending || settingsPending || geometryKey() !== renderedGeometry) return;
    clearTimeout(displayTimer); displayTimer = setTimeout(() => void refreshLabels(), 80);
    return () => clearTimeout(displayTimer);
  });
  let importingPickList = $state(false);
  let pick = $state<PickListOptions>({ set: '', batch: '', cropMargin: 30, cropSize: 35, paper: 'a4', title: `${app.pkg?.name ?? app.project?.package.name ?? 'Mount'} pick list ${new Date().toLocaleDateString('en-CA')}` });
  const pickStore = $derived(app.tims.store);
  const pickRows = $derived.by(() => {
    app.tims.version;
    return buildPickListRows({ fractions: pickStore?.fractions ?? [], sets: pickStore?.data.sets ?? [], batches: pickStore?.batches ?? [], outbox: pickStore?.data.outbox ?? [], grains: app.grains, spots: app.spots, areas: app.project?.areas ?? [], filter: pick });
  });
  const hasPlucks = $derived.by(() => { app.tims.version; return !!pickStore?.fractions.some(f => !f.retired_at && f.sources.some(s => !s.retired_at)); });
  const pickSets = $derived.by(() => { app.tims.version; return pickStore?.data.sets ?? []; });
  const pickBatches = $derived.by(() => { app.tims.version; return pickStore?.batches.filter(b => !pick.set || b.capsule_set_id === pick.set) ?? []; });
  const pickPixelsReady = $derived(!app.readOnly);


  /** Preview pixels per paper millimetre (zooming in re-rasterises the SVG page). */
  const PX_PER_MM = 6;
  let panzoom = $state<ReturnType<typeof PanZoom>>();

  const stitchedIds = $derived(Object.keys(app.stitched));
  let params = $state<LayoutParams>({
    paper: 'tabloid',
    custom_w_mm: 279.4,
    custom_h_mm: 431.8,
    landscape: false,
    margin_mm: 12,
    um_per_mm: 0,
    items: 'areas',
    area_ids: [],
    grain_margin_um: 20,
    show_spots: true,
    show_labels: true,
    show_outlines: false,
    cut_marks: true,
    title: app.pkg?.name ?? app.project?.package.name ?? '',
    dpi: 300,
    by_number: false,
  });
  let style = $state<'sheets' | 'spots' | 'layout' | 'picklist'>('sheets');
  let sheetMode = $state<'grains' | 'whole'>('grains');
  let orientation = $state<WholeParams['orientation']>('auto');
  let wholeScale = $state<number | 'auto'>('auto');
  let grid = $state(true);
  let wholeArea = $state(app.areaId ?? app.project?.areas[0]?.id ?? '');
  let whole = $state.raw<WholeResult | null>(null);
  const savedPrint = readPrintEdits(app.project?.print_sheets);
  const unreadablePrint = $derived(app.project?.print_sheets !== undefined && !readPrintEdits(app.project.print_sheets));
  const defaultDesign = readItems($state.snapshot(app.project?.print_items));
  let itemDefaultTemplate = $state(readDefault(appStorage)?.template);
  const hasItemDefault = $derived(!!itemDefaultTemplate);
  let sheet = $state<SheetParams>($state.snapshot(defaultPrintSheet(app.project)));
  const template = $derived(readItems(app.project?.print_items)?.template ?? sheet.template ?? (sheet.header === 'full' ? 'header' : 'strip'));
  const unsupportedDesign = $derived(app.project?.print_items !== undefined && !readItems(app.project.print_items));
  const legacyPages = $derived(!!readPrintEdits(app.project?.print_sheets) && !readItems(app.project?.print_items) && !sheet.template);
  $effect(()=>{
    const raw=app.project?.print_items,value=readItems(raw);
    const recipe = readPrintEdits(app.project?.print_sheets);
    sheet.spots = recipe?.params.spots ?? (recipe && !recipe.params.template ? 'none' : 'placed');
    sheet.spot_names = recipe?.params.spot_names ?? 'full';
    sheet.grain_labels = recipe?.params.grain_labels ?? !!(recipe && !recipe.params.template);
    if (recipe) sheet.planner_version = value ? 3 : recipe.params.planner_version ?? 0;
    if(value)sheet.template=value.template;
    else if(raw===undefined)sheet.template=recipe?.params.template ?? (!recipe?'strip':undefined);
  });
  async function changeTemplate(value:TemplateId) {
    if (!app.project || app.readOnly || pending) return;
    if (app.project.print_items !== undefined && !readItems(app.project.print_items)) { app.error = 'This page design uses an unsupported version and is kept unchanged.'; return; }
    settingsPending = true;
    try {
      const next={ ...(readItems($state.snapshot(app.project.print_items)) ?? defaultDesign ?? emptyItems()), template:value };
      if (stripEditor) await stripEditor.setPageDesign(next);
      else { app.checkpoint(); app.project.print_items=next; app.dirty=true; app.persist(); }
      sheet.template=value;
      sheet.planner_version=3;
      if (result) await generateSheets();
    } finally { await tick(); settingsPending = false; }
  }
  async function changePrintDisplay() {
    if (!app.project || app.readOnly || unreadablePrint) return;
    settingsPending = true;
    try {
      const value={spots:sheet.spots,spot_names:sheet.spot_names,grain_labels:sheet.grain_labels};
      if (stripEditor) await stripEditor.setPrintDisplay(value);
      else {
        const stored = readPrintEdits(app.project.print_sheets);
        app.checkpoint();
        app.project.print_sheets = Object.freeze({... (stored ?? {version:3, um_per_mm:0, edits:[]}), params:{...(stored?.params ?? $state.snapshot(sheet)), ...value}});
        app.dirty=true; app.persist();
      }
      if (result) await refreshLabels();
    } finally { await tick(); settingsPending = false; }
  }
  function saveItemDefault() {
    if (app.readOnly) return;
    try { appStorage.setItem(DEFAULT_KEY, JSON.stringify(designDefault(readItems($state.snapshot(app.project?.print_items)) ?? emptyItems(template), sheets ? itemPages(sheets).find(p=>p.sheet===pageIdx+1)?.key : undefined))); itemDefaultTemplate=template; }
    catch (error) { app.error=String(error); }
  }
  function clearItemDefault() { if (app.readOnly) return; appStorage.removeItem(DEFAULT_KEY); itemDefaultTemplate=undefined; }
  let spotText = $state((savedPrint?.params.spot_sizes_um ?? [15, 20, 25, 30, 35, 50]).join(', '));
  let sheets = $state.raw<SheetResult | null>(null);
  let result = $state.raw<LayoutResult | null>(null);
  let pageIdx = $state(0);
  let urls = $state<string[]>([]);
  let visibleUrl = $state('');
  const pageFrame=new PrintPageFrame();
  let pageReady=$state(false);
  let thumbnailUrls = new Map<number,string>();
  let thumbnailError = $state('');
  let thumbnailRetry = $state(0);
  let history = $state.raw(new StripHistory());
  let automaticPlan = $state.raw<SheetPlan | null>(null);
  const presentedAutomaticPlan = $derived(automaticPlan ? presentedPrintPlan(automaticPlan, sheet, style, app.project?.print_items, app.spots, app.printLabels, app.project?.sample_metadata ?? {}) : null);
  let editMode = $state(false);
  let modeTouched=false;
  const savedEditMode=savedPrint?.version===2 || savedPrint?.version===3;
  const savedArrange=!!savedPrint?.edits.some(e => e.op === 'arrange' || e.op === 'auto_arrange' || e.op === 'transform' && e.pieces.some(p => p.scale !== 1 || p.rotation_deg !== 0));
  let sideScroll = $state<HTMLDivElement>();
  // Each mode has its own controls, so opening one starts at its first control.
  $effect(() => { void editMode; void editor.arrange; if (sideScroll) sideScroll.scrollTop = 0; });
  const editorAreaIds=$derived([...new Set(sheets?.plan.strips.filter(s=>!s.hidden && s.sheet===pageIdx).map(s=>s.area) ?? [])]);
  // Editing needs geometry and the sharp visible tile crops, not every full
  // area buffer. PrintPage owns the decoded-pixel gate for the visible page.
  const editorPixelsReady=$derived(editorAreaIds.every(id=>!!(app.stitched[id]?.mosaic ?? app.project?.areas.find(a=>a.id===id)?.mosaic)));
  $effect(()=>{
    if(!editMode || !app.remote || editorPixelsReady)return;
    const ids=editorAreaIds;
    void untrack(()=>requirePublishedAreas(app,ids)).catch(error=>{if(!destroyed)app.error=String(error);});
  });
  const wantsStripEditing = $derived(!!sheets && !!automaticPlan && isSheetsStyle(style) && sheetMode === 'grains' && editMode && !moveLabels && !app.readOnly);
  const stripEditing = $derived(editorPixelsReady && wantsStripEditing);
  let compactEditing = $state(false);
  let stripEditor = $state<ReturnType<typeof StripEditor>>();
  let editor = $state<PrintEditorState>({ arrange: false, selections: [], snap: true, selection: null, splitting: false, axis: 'x' });
  const printMode = $derived(wantsStripEditing ? editor.arrange ? 'arrange' : compactEditing ? 'items' : 'strips' : 'automatic');
  const viewportKey = $derived(JSON.stringify([printMode, app.layout.printCollapsed, result?.paper_mm]));
  let fittedViewport = $state('');
  const viewportReady = $derived(fittedViewport === viewportKey && (printMode === 'automatic' || stripEditing));
  function fitted(key: string) { if (key === viewportKey && (printMode === 'automatic' || stripEditing)) fittedViewport = key; }
  let editorPending = $state(false);
  let refreshPending = $state(false);
  let settingsPending = $state(false);
  // This becomes true in the input turn, including the debounce interval and
  // superseded replies. An older request cannot make newer labels look ready.
  const displayPending = $derived(!!result && isSheetsStyle(style) && !!renderedDisplay && renderedDisplay !== displayKey() && geometryKey() === renderedGeometry);
  const displayReadyPending = $derived(!!result && !stripEditing && !pageReady);
  const pending = $derived(editorPending || refreshPending || settingsPending || displayPending || displayReadyPending);
  let savedDrops = $state<DroppedEdit[]>([]);
  let refusedDrops = $state<DroppedEdit[]>([]);
  const droppedEdits = $derived(refusedDrops.length ? refusedDrops : savedDrops.length ? savedDrops : sheets?.dropped ?? []);
  const retainedParameters = $derived(sheets && automaticPlan ? retainedSheetParameters(sheets.plan, automaticPlan) : []);
  let editorControls = $state<HTMLElement>();
  let quality = $state.raw<PrintQuality | null>(null);
  let qualityRevision = $state(0);
  let qualityUnsubscribe: (() => void) | undefined;
  let destroyed = false;
  let openingRevision = $state(0);
  const opening = new PrintOpening(() => openingRevision++);
  const openingState = $derived.by(() => { openingRevision; return {busy:opening.busy,stage:opening.stage,error:opening.error,stopped:opening.stopped}; });
  let screen = $state.raw<PrintScreen | null>(null);
  let screenRevision = $state(0);
  let screenRetry = $state(0);
  const screenState = $derived.by(() => { screenRevision; return screen ? {stage:screen.stage,error:screen.error,stopped:screen.stopped} : null; });
  function stopOpening() { const active=opening.busy; opening.cancel(); cancelWarmOpening(app,true); app.cancelPixelsLoad?.(); screen?.stop(); if (active && isDesktop()) {const session=app.core;void session.then(core=>{if(app.core===session)core.cancel();}).catch(()=>{});} }

  let printDocument: PrintDocument | undefined;
  let windowsPrint = $state<{ doc: PrintDocument; source: string[]; title: string; paper: [number, number]; pages: number } | null>(null);
  // Only a successful planning request advances this provenance. Display/item
  // refreshes and editor replays deliberately leave it unchanged.
  let plannedWith = $state('');
  let madeWith = $state('');
  const stale = $derived(!!madeWith && fingerprint() !== madeWith);
  let qualityCancelled = $state(false);
  const qualityState = $derived.by(() => { qualityRevision; return quality ? { running: quality.running, ready: quality.ready, next: quality.next, total: quality.total, error: quality.error } : null; });
  const fullSummary = $derived.by(()=>{qualityRevision;return quality?.summary;});
  const stripNoticeStats=$derived.by(()=>{screenRevision;return screen?.stripStats;});
  const offBandNames = $derived((fullSummary?.spots_left_off ?? sheets?.plan.item_context?.spots_left_off ?? []).map(id=>app.spots.find(s=>s.id===id)?.name ?? id));
  const labelReports = $derived.by(()=>{screenRevision;return fullSummary?.registration.spot_labels ?? (screen ? screen.reports : (whole ?? sheets)?.registration.spot_labels) ?? [];});
  const visibleLabelReports = $derived.by(()=>{screenRevision;return [...Array(result?.pages.length ?? 0).keys()].flatMap(i=>{const page=screen?.page(i);const report=page?.spot_page?.report ?? page?.report ?? labelReports.find(p=>p.sheet===i+1);return report?[report]:[];});});
  const labelOverlap = $derived(labelReports.reduce((sum, page) => sum + page.counts.still_overlapping, 0));
  const labelPinnedOverlap = $derived(labelReports.reduce((sum, page) => sum + (page.counts.pinned_overlapping ?? 0), 0));
  const labelTicks = $derived(labelReports.reduce((sum, page) => sum + (page.counts.with_ticks ?? 0), 0));
  const labelLeaders = $derived(labelReports.reduce((sum, page) => sum + page.counts.with_leaders, 0));
  const labelAmbiguous = $derived(labelReports.reduce((sum, page) => sum + (page.counts.ambiguous ?? 0), 0));
  const labelContextOmitted = $derived(labelReports.reduce((sum, page) => sum + (page.counts.context_omitted ?? 0), 0));
  const labelPins = $derived(Object.keys(app.printLabels.pins).length);
  function watchQuality() {
    qualityUnsubscribe?.();
    qualityUnsubscribe = quality?.subscribe(() => {
      if (destroyed) return;
      qualityRevision++;
    });
    qualityRevision++;

  }
  // Test-only, isolated engine oracle. Vite removes this branch and its worker
  // from a normal build; it is never a shipped console/debug API.
  if(import.meta.env.VITE_FREEZE_ROWS==='1') {
    let releaseOracle: (()=>void)|undefined,closed=false;
    void import('../lib/print-page-oracle').then(({installPrintPageOracle})=>{
      if(closed)return;
      releaseOracle=installPrintPageOracle(()=>{
        if(!sheets || !automaticPlan || !app.project || !isSheetsStyle(style))throw Error('No current print sheet to verify');
        return $state.snapshot({project:printProject(app.project,app.spots,app.printLabels),automaticPlan,shownPlan:sheets.plan,controls:sheet,style:style as 'sheets'|'spots',grains:app.grains,tone:publishedPrintTones(app),page:pageIdx});
      });
    });
    onDestroy(()=>{closed=true;releaseOracle?.();});
  }
  let jobCore: Core | null = null;
  let warmedScreen: PrintScreen | null = null;
  function beginQuality(r: { job_id?: number; pages: string[] }, core: Core | null = quality?.core ?? jobCore) {
    const previousQuality=quality;previousQuality?.stop();quality = null;
    const previousScreen=screen; screen = null;
    qualityCancelled = false;
    jobCore = core;
    if (r.job_id && core) {
      if(warmedScreen) {screen=warmedScreen;warmedScreen=null;}
      else if (r.pages.some(p => /grainatlas-(band|frame):|data-print-deferred-sheet=/.test(p))) screen = new PrintScreen(core,r.job_id,()=>{},'plan' in r ? r as SheetResult : undefined,printScreenIdentities(app),previousScreen,printScreenSource(app));
      quality = new PrintQuality(core,r.job_id,r.pages.length,r.pages.reduce((n,p)=>n+p.length*3,0));
    }
    const acceptedScreen=screen;
    if(r.job_id && core)void core.printTask(r.job_id,'accept').then(()=>previousQuality?.release()).catch(error=>{if(!destroyed && quality?.job===r.job_id){if(acceptedScreen)acceptedScreen.fail(error);else app.error=String(error);}});
    else previousQuality?.release();
    previousScreen?.release();
    const owner=screen, first=r.pages[opening.busy ? 0 : Math.min(pageIdx,r.pages.length-1)];
    if(owner && first)void owner.complete(first).catch(error=>owner.fail(error));
    watchQuality();
  }
  function cancelQuality() { qualityCancelled = true; quality?.stop(); qualityRevision++; }
  const itemEnginePending = $derived(style === 'sheets' && !!sheets && !!(sheet.template || app.project?.print_items !== undefined) && !('items' in sheets));
  const presentationReason = $derived(sheets && isSheetsStyle(style) && sheetMode === 'grains' ? printPresentationReason(sheets.plan, sheet, style, app.project?.print_items) : '');
  const exportBlocked = $derived(!!presentationReason || !viewportReady || itemEnginePending || openingState.busy || !!app.busy || stale || (!!madeWith && fingerprint() !== madeWith) || pending || !!sheets?.problems?.some(p => String(p.kind) !== 'unplaced'));
  const unplacedCount = $derived(sheets?.plan.unplaced?.length ?? 0);
  const exportReason = $derived(presentationReason || (!viewportReady ? (wantsStripEditing ? 'Wait for the strip preview' : 'Wait for the print preview') : openingState.busy ? 'Preparing print sheets' : itemEnginePending ? 'Page design needs the updated print engine' : app.busy ? app.busy.label : stale ? 'Inputs changed; make sheets again' : pending ? 'Wait for the strip preview' : exportBlocked ? 'Fix strip problems before export' : unplacedCount ? `${unplacedCount} unplaced grains will not be printed` : ''));
  function controls(): PrintControls {
    return $state.snapshot({ params, sheet, style, sheetMode, orientation, wholeScale, grid, wholeArea, spotText, pick, spotLabels: app.printLabels });
  }
  function fingerprint(c = controls(), includeSampleDetails = true) {
    const ids = isSheetsStyle(c.style) && c.sheetMode === 'whole' ? [c.wholeArea]
      : c.style === 'layout' && c.params.area_ids.length ? c.params.area_ids : (app.project?.areas ?? []).filter(a=>a.mosaic || app.stitched[a.id]).map(a=>a.id);
    const tones = publishedPrintTones(app);
    return printFingerprint({
      identity: [app.id, app.project?.uuid, app.projectPath, revision(app.packageSource), revision(app.pkg),
        app.project?.package, includeSampleDetails ? app.project?.sample_metadata : undefined, app.project?.revision, app.remote ? 0 : app.pixelsVersion,
        app.remote?.server, app.remote?.projectId, app.remote?.version, app.sync.baseRevision],
      controls: c.style === 'picklist' ? { ...c, rows: pickRows } : c,
      areas: app.project?.areas.filter(a => ids.includes(a.id)).map(a => [a.id, a.uuid, a.name, a.sample, a.pixel_size_nm,
        revision(a.tiles), revision(a.placement), app.remote ? undefined : revision(app.stitched[a.id]?.placement),
        a.stage_sign, a.mosaic, app.remote ? undefined : app.stitched[a.id]?.mosaic, a.params, app.remote ? undefined : app.params[a.id], a.area_meta]),
      tone: Object.fromEntries(ids.map(id => [id, tones[id]])),
      grains: Object.fromEntries(ids.map(id => [id, app.grains[id]])),
      spots: includeSampleDetails && (c.style === 'spots' || c.style === 'sheets' && c.sheet.spots !== 'none' || c.style === 'picklist' || c.style === 'layout' && c.params.show_spots) ? app.spots : undefined,
      labels: c.style === 'layout' && c.params.show_labels ? app.labels : undefined,
      edits: includeSampleDetails ? [app.project?.print_sheets, app.project?.print_items] : undefined,
      image_edits: app.project?.image_edits,
    });
  }
  function planningKey(c = controls()) {
    const name=app.pkg?.name ?? app.project?.package.name ?? 'grainatlas';
    const p=printFileParams(printPresentationParams(c.sheet,c.style,app.project?.print_items),name,app.projectPath?.path);
    p.spot_sizes_um=c.spotText.split(/[,\s]+/).map(Number).filter(v=>v>0);
    return printPlanningKey(app.project,p,app.grains,publishedPrintTones(app),[
      revision(app.core),revision(app.packageSource),revision(app.pkg),revision(app.spots),app.printLabels,
      app.project?.areas.map(a=>{
        const m=app.stitched[a.id]?.mosaic ?? a.mosaic;
        return [a.id,m ? [m.w,m.h,m.um_per_px,m.origin_um] : null,app.stitched[a.id]?.placement ?? a.placement,app.params[a.id] ?? a.params];
      }),
    ]);
  }
  let madeControls = $state.raw<PrintControls | null>(null);
  // A cut made as Grains with spots stays on screen until sheets are made.
  const cutMismatch = $derived(!!automaticPlan && !!result && style === 'sheets' && sheetMode === 'grains' && !openingState.busy && !app.busy && !printCutMatches(automaticPlan, sheet, app.project?.print_items));
  function restoreCached() {
    const cached = printCache.take(String(app.id));
    if (cached) {
      ({ params, sheet, style, sheetMode, orientation, wholeScale, grid, wholeArea, spotText } = cached.controls);
      if (cached.controls.pick) pick = cached.controls.pick;
      if (cached.fingerprint === fingerprint()) {
        ({ sheets, whole, result, automaticPlan, history, savedDrops, pageIdx, editMode, editor, urls, quality, screen } = cached);
        plannedWith=cached.plannedWith ?? '';
        modeTouched=cached.modeTouched ?? true;
        compactEditing=cached.compactEditing ?? false;
        madeWith = cached.fingerprint;
        madeControls = cached.controls;
        renderedDisplay = displayKey();
        renderedGeometry = geometryKey(cached.controls);
      } else { cached.quality?.release(); cached.screen?.release(); for (const url of cached.urls) url && revokeScreenPage(url); }
    }
  }
  restoreCached();
  watchQuality();
  onDestroy(() => {
    pageFrame.clear();
    clearTimeout(displayTimer); displayRequest++;
    for(const [index,url] of thumbnailUrls)if(urls[index]!==url)URL.revokeObjectURL(url);
    printDocument?.cleanup();
    destroyed = true; if (opening.busy) stopOpening(); else opening.cancel(); screen?.stop(); const stopped = quality?.stop(); qualityUnsubscribe?.();
    if (tabs.list.includes(app) && result && !pending && madeWith && madeWith === fingerprint()) {
      // At most two bytes per JS code unit plus three in its UTF-8 Blob.
      const bytes = result.pages.reduce((n, p) => n + p.length * 5, 0);
      const cached = { fingerprint: madeWith, controls: controls(),
        sheets, whole, result, automaticPlan, plannedWith, history, savedDrops: $state.snapshot(savedDrops),
        pageIdx, editMode, compactEditing, modeTouched, quality, screen, editor: $state.snapshot(editor), urls: $state.snapshot(urls) };
      const key = String(app.id);
      printCache.put(key, app.id, cached, bytes + (quality?.residentBytes ?? 0) + (screen?.retainedBytes ?? 0));
      void stopped?.then(() => printCache.reweigh(key, cached, bytes + (cached.quality?.residentBytes ?? 0) + (cached.screen?.retainedBytes ?? 0)));
    } else { quality?.release(); screen?.release(); for (const url of urls) url && revokeScreenPage(url); }
  });
  function showSheets(r: SheetResult, core: Core | null = quality?.core ?? jobCore) {
    if(r.job_id && r.job_id===quality?.job) {screen?.updateItems(r);quality.invalidateItems();} else beginQuality(r,core);
    sheets = r;
    replacePages(r.pages);
    result = { job_id: r.job_id, pages: r.pages, um_per_mm: r.registration.um_per_mm, items: r.stats.bands, paper_mm: r.registration.paper_mm };
  }
  function storeHistory() {
    if (!automaticPlan || app.readOnly) return;
    const base = presentedPrintPlan(automaticPlan, $state.snapshot(sheet), style, $state.snapshot(app.project?.print_items), $state.snapshot(app.spots), $state.snapshot(app.printLabels), $state.snapshot(app.project?.sample_metadata ?? {}));
    storePrintEdits(app, base, $state.snapshot(history.edits), sheets?.plan ?? automaticPlan, compactEditing && !editor.arrange);
    app.persist();
    savedDrops = [];
    historyRendered();
  }
  function historyRendered() {
    refusedDrops = [];
    if (madeControls) { madeWith = fingerprint(madeControls); renderedGeometry = geometryKey(madeControls); }
  }
  function replacePages(pages: string[]) {
    pageIdx = Math.max(0, Math.min(pageIdx, pages.length - 1));
    const old = urls;
    for(const url of thumbnailUrls.values()) URL.revokeObjectURL(url);
    thumbnailUrls=new Map();thumbnailError='';
    const near=new Set(openingPages(pages.length,pageIdx));
    urls = pages.map((svg,i) => near.has(i) ? createScreenPage(screen?.page(i)?.svg ?? svg,screen) : EMPTY_PRINT_THUMBNAIL);
    void tick().then(() => { for (const url of old) url && revokeScreenPage(url); });
  }
  // Only materialise page handles for visited pages.
  const displaySheets = $derived.by(() => { screenRevision; return sheets && screen ? screen.display(sheets,pageIdx) : sheets; });
  // Frame pages and visited screen pages are held by PrintScreen; result is immutable.
  $effect(() => {
    screenRevision;
    const svg = screen?.page(pageIdx)?.svg ?? result?.pages[pageIdx];
    if (!svg) return;
    if (!urls[pageIdx] || urls[pageIdx]===EMPTY_PRINT_THUMBNAIL || urls[pageIdx]===thumbnailUrls.get(pageIdx)) urls[pageIdx] = createScreenPage(svg,screen);
    // Keep the existing main-page component while another page is staged.
    // PrintPage then swaps its decoded replacement without a blank frame.
    visibleUrl=urls[pageIdx];
  });
  $effect(() => {
    if (!editMode || !result) return;
    thumbnailRetry;
    const pages = result.pages, owner=screen;
    const errors=new Set<number>();
    const queue=new PrintThumbnails(pages.length,async index=>printThumbnail(owner && pages[index].includes('data-print-deferred-sheet=') ? await owner.complete(pages[index],160) : pages[index],owner), (index,url)=>{
      if(destroyed || result?.pages!==pages || screen!==owner){URL.revokeObjectURL(url);return;}
      const previous=thumbnailUrls.get(index);
      thumbnailUrls.set(index,url);
      if(previous && previous!==urls[index])URL.revokeObjectURL(previous);
      if(index!==pageIdx) {
        const old=urls[index];urls[index]=url;
        void tick().then(()=>old && old!==EMPTY_PRINT_THUMBNAIL && revokeScreenPage(old));
      }
      errors.delete(index);thumbnailError=errors.size ? `Could not load page thumbnails: ${[...errors].map(i=>i+1).join(', ')}.` : '';
    },url=>URL.revokeObjectURL(url),(index,error)=>{
      errors.add(index);thumbnailError=`Could not load page thumbnail ${index+1}: ${error instanceof Error ? error.message : String(error)}.`;
    },()=>new Promise(resolve=>{
      if('requestIdleCallback' in window)window.requestIdleCallback(()=>resolve(),{timeout:250});
      else setTimeout(resolve,32);
    }));
    let cancelled=false;
    let observer:IntersectionObserver|undefined;
    void tick().then(()=>{
      if(cancelled)return;
      const visible=new Set<number>();
      observer=new IntersectionObserver(entries=>{
        for(const entry of entries){const index=Number((entry.target as HTMLElement).dataset.sheet);if(entry.isIntersecting)visible.add(index);else visible.delete(index);}
        queue.inView([...visible]);
      },{root:previewHost?.querySelector('.page-strip .list, .thumbs') ?? null,rootMargin:'64px'});
      for(const thumb of previewHost?.querySelectorAll('[data-testid="page-thumb"][data-sheet]') ?? [])observer.observe(thumb);
      // IO runs before idle. In-view pages go first, then every other page.
      queue.start();
    });
    return ()=>{cancelled=true;observer?.disconnect();queue.close();};
  });
  $effect(() => {
    screenRetry;
    const owner=screen, svg=result?.pages[pageIdx], page=pageIdx;
    if(!owner || !svg) return;
    let cancelled=false;
    void untrack(()=>owner.show(svg,page,result!.pages.length,value=>{
      if(cancelled || destroyed || screen!==owner) return;
      // No screen response is ever written into sheets or the export plan.
      if (screenPage(urls[page])?.svg !== value.svg) {
        const old=urls[page]; urls[page]=createScreenPage(value.svg,owner);
        void tick().then(()=>old && revokeScreenPage(old));
      }
      screenRevision++;
    }));
    // Only this callback belongs to the effect. The replacement may still be
    // joining the same page request; stop belongs to Cancel and destruction.
    return ()=>{cancelled=true;};
  });
  $effect(() => screen?.subscribe(()=>screenRevision++));
  $effect(() => screen?.subscribeImages(()=>screenRevision++));
  const memoryLimited=$derived.by(()=>{screenRevision;return screen?.memoryLimited(pageIdx) ?? false;});
  const noticesPaused=$derived(!!screenState?.stopped || !!screenState?.error);
  const sharpPageReady=$derived.by(()=>{screenRevision;return !!screen?.sharpReady(pageIdx);});
  $effect(()=>{
    screenRetry;
    if(!screen || noticesPaused || !sharpPageReady || pending || app.busy || openingState.busy || !result)return;
    return idlePrintNeighbours(screen,result.pages,pageIdx);
  });
  $effect(()=>{
    screenRetry;
    if(!screen || noticesPaused || !sharpPageReady || pending || app.busy || openingState.busy || !result)return;
    return idlePrintNotices(screen,result.pages.length);
  });
  $effect(()=>{
    screenRevision;
    if(!app.remote || bundlePixels(app) || app.readOnly || app.busy || !screen?.page(pageIdx))return;
    let idle:number|undefined,timer:ReturnType<typeof setTimeout>|undefined;
    let controller=new AbortController();
    const stop=()=>{
      if(idle!==undefined)window.cancelIdleCallback(idle);
      clearTimeout(timer);controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));
    };
    const run=()=>{
      const active=controller;
      if(active.signal.aborted || destroyed || app.busy)return;
      void loadRemainingPublished(app,()=>sheets?.plan.strips.filter(s=>s.sheet===pageIdx).map(s=>s.area) ?? [],active.signal).catch(error=>{
        if(!active.signal.aborted)app.error=String(error);
        else if(app.pixelsLoad?.error==='Stopped.')app.pixelsLoad=null;
      });
    };
    const schedule=()=>{timer=setTimeout(()=>{if('requestIdleCallback' in window)idle=window.requestIdleCallback(run);else run();},250);};
    const input=()=>{stop();controller=new AbortController();schedule();};
    schedule();
    document.addEventListener('pointerdown',input,true);document.addEventListener('keydown',input,true);
    document.addEventListener('wheel',input,{capture:true,passive:true});
    window.addEventListener('pagehide',stop);
    return ()=>{stop();document.removeEventListener('pointerdown',input,true);document.removeEventListener('keydown',input,true);document.removeEventListener('wheel',input,true);window.removeEventListener('pagehide',stop);};
  });
  const grainAreas = $derived((app.project?.areas ?? []).filter(a => (app.grains[a.id] ?? []).some(g => !g.artifact)));
  const loadedGrainAreas = $derived(grainAreas.filter(a => !!app.stitched[a.id]));
  const imagesReady = $derived(grainAreas.length > 0 && loadedGrainAreas.length === grainAreas.length && !app.loadingProject && (!app.remote || bundlePixels(app)) && !app.pixelsLoad);
  const hasGrains = $derived(grainAreas.length > 0);
  const geometryReady=$derived(hasGrains && !app.loadingProject && grainAreas.every(a=>!!app.stitched[a.id] || !!a.mosaic));
  const previewReady=$derived.by(()=>{app.printSourceVersion;return geometryReady && (imagesReady || !!printScreenSource(app));});

  $effect(() => {
    const key = fingerprint(), ready = geometryReady, busy = app.busy;
    if (isSheetsStyle(style) && sheetMode === 'grains' && ready && !busy && !result && opening.attempted !== key) {
      untrack(() => { void generateSheets(); });
    }
  });

  $effect(() => {
    if (!app.project?.areas.some(a => a.id === wholeArea)) wholeArea = app.project?.areas[0]?.id ?? '';
    if (!params.title) params.title = app.pkg?.name ?? app.project?.package.name ?? '';
    if (!hasGrains && params.items === 'grains') params.items = 'areas';
  });

  $effect(() => {
    if (stale || pending) quality?.stop();

  });

  $effect(() => {
    if (style !== 'picklist' || !pickStore) return;
    const store = pickStore;
    untrack(() => { void (async () => {
      await store.loadSets();
      for (const set of store.data.sets) {
        if (destroyed || !store.enabled) return;
        await store.loadBatches(set.id);
      }
    })(); });
  });
  let previewMode = untrack(()=>`${style}/${sheetMode}`);
  $effect(() => {
    const key = `${style}/${sheetMode}`;
    if(key === previewMode) return;
    const previous=previewMode;
    previewMode=key;
    // Plain/spot sheets share their cut. Keep the sharp old result while the
    // display refresh runs; the synchronous fingerprint blocks its exports.
    if(sheetMode==='grains' && isSheetsStyle(style) && /^(sheets|spots)\/grains$/.test(previous))return;
    untrack(()=>{
      stopOpening(); opening.reset(); displayRequest++;
      quality?.release(); quality=null;
      screen?.release(); screen=null;
      sheets=null;whole=null;result=null;automaticPlan=null;plannedWith='';madeWith='';
      replacePages([]);
    });
  });
  const previewNotice = $derived(printPreview({style,mode:sheetMode,result:!!result,readOnly:app.readOnly,
    loading:app.loadingProject,hasGrains,imagesReady:previewReady,pixels:!!app.pixelsLoad && !previewReady,pixelsError:app.pixelsLoad?.error ?? '',
    missingAreas:loadedGrainAreas.length < grainAreas.length,opening:openingState,screen:screenState}));
  let previewHost = $state<HTMLElement>();
  let previewFocus = false;
  $effect(() => {
    previewNotice;
    if (!previewFocus) return;
    void tick().then(()=>{
      const active=document.activeElement;
      if(!focusPrintPreview(previewHost,active,document.body)) {previewFocus=false;return;}
      if(!previewNotice?.action) previewFocus=false;
    });
  });
  async function previewAction() {
    previewFocus=true;
    const action=previewNotice?.action;
    if(action==='stop-opening') stopOpening();
    if(action==='stop-screen') screen?.stop(true);
    if(action==='retry-screen') screenRetry++;
    if(action==='retry-opening') void generateSheets();
    await tick();
    (previewHost?.querySelector<HTMLButtonElement>('button') ?? previewHost)?.focus({preventScroll:true});
  }
  async function generatePickList() {
    if (app.busy || !app.project || !pickStore || !pickPixelsReady) return;
    const session=app.core, uuid=app.project.uuid, store=pickStore;
    const valid=()=>!destroyed && app.core===session && app.project?.uuid===uuid && !app.readOnly && pickStore===store;
    const version=()=>JSON.stringify([app.tims.version,revision(app.grains),revision(app.spots),revision(app.project?.areas),app.project?.image_edits,pick]);
    let captured;
    try {
      captured=await preparePickListSnapshot(version,()=>({rows:$state.snapshot(pickRows),options:$state.snapshot(pick),
        project:$state.snapshot({...app.project!,grainatlas_ui:undefined}),generationControls:controls(),generationKey:fingerprint(),inputVersion:version()}),async value=>{
        const ids=[...new Set(value.rows.flatMap(r=>r.grains.map(g=>g.area)).filter(Boolean))];
        await requirePublishedAreas(app,ids);
        const {liveIdle}=await import('../lib/actions');
        for(const id of ids)await liveIdle(id,app);
      },valid);
    } catch(error) {app.error=String(error);return;}
    const {rows,options,project,generationControls,generationKey,inputVersion}=captured;
    let core:Awaited<typeof session>;
    try {
      core=await session;
      if(!valid())throw new Error('The pick list changed projects or permissions. Open it again.');
      await core.loadProject(JSON.stringify(project));
    } catch(error) {app.error=String(error);return;}
    if(!valid()) {app.error="The pick list changed projects or permissions. Open it again.";return;}
    if(version()!==inputVersion || fingerprint()!==generationKey) {app.error="The pick list changed while preparing. Preview it again.";return;}
    const rendered = await app.run('Laying out pick list', () => renderPickList({ core, project, rows, options,
      mosaics: Object.fromEntries(Object.entries(app.stitched).map(([id, s]) => [id, $state.snapshot(s.mosaic)])), tone: $state.snapshot(app.tone), mount: app.pkg?.name ?? project.package.name }));
    if (!rendered) return;
    if(!valid() || version()!==inputVersion || fingerprint()!==generationKey) {app.error="The pick list changed while rendering. Preview it again.";return;}
    sheets = null; whole = null; result = rendered; beginQuality(rendered,core);
    replacePages(rendered.pages); pageIdx = 0; madeWith = generationKey; madeControls = generationControls;
  }

  let regenerateRequested = false;
  function makeSheets() {
    // Only an explicit Make click restores main's saved-editor entry. Automatic
    // opening and later replies cannot move the controls beneath the pointer.
    if(!modeTouched && savedEditMode && sheetMode==='grains') {
      editMode=true;compactEditing=true;editor.arrange=savedArrange;
    }
    modeTouched=true;
    return generateSheets();
  }
  async function generateSheets() {
    if (opening.busy) { if(opening.attempted!==fingerprint())regenerateRequested = true; return; }
    if (app.busy) return;
    if (result && madeWith === fingerprint() && !stale && !presentationReason && !itemEnginePending && (sheetMode !== 'grains' || plannedWith === planningKey())) {
      if (screen?.stopped || screen?.error) screenRetry++;
      return;
    }
    // A superseded display reply must never install the previous cut after Make.
    displayRequest++;
    regenerateRequested = false;
    const inputKey = fingerprint();
    const timing = new PrintTiming();
    await opening.run(inputKey, async job => {
      const session = app.core, projectId = app.project?.uuid, readOnly = app.readOnly, modeKey = `${style}/${sheetMode}`;
      const valid = () => !destroyed && session === app.core && projectId === app.project?.uuid && app.readOnly === readOnly && modeKey === `${style}/${sheetMode}`;
      const check = () => { job.check(); if (!valid()) throw new Error('Images changed while preparing sheets. Try again.'); };
      const jobs = new Set<number>();
      let engine: Core | null = null;
      let releasePriority:(()=>void)|undefined;
      const previousCancel = app.cancelTask;
      app.cancelTask = stopOpening;
      try {
        const stage = (value: string) => job.stage(value);
        stage('Waiting for image adjustments');
        const { liveIdle } = await import('../lib/actions');
        for (const id of stitchedIds) { await job.wait(liveIdle(id, app, () => { try { check(); return false; } catch { return true; } })); check(); }
        if (sheetMode==='whole') {stage('Loading area images');await job.wait(requirePublishedAreas(app,[wholeArea]));}
        timing.step('image-adjustments');
        stage('Checking saved image adjustments');
        await job.wait(preparePublishedPrintTones(app));check();timing.step('source-bindings');
        stage('Loading print settings');
        const core = await job.wait(session); engine=core; check();releasePriority=core.prioritizePrint?.();timing.step('session');
        check();
        const p = printPresentationParams($state.snapshot(sheet), style, $state.snapshot(app.project?.print_items));
        const name = app.pkg?.name ?? app.project?.package.name ?? 'grainatlas';
        p.spot_sizes_um = spotText.split(/[,\s]+/).map(Number).filter((v) => v > 0);
        const projectFile = app.projectPath?.path.split(/[/\\]/).pop() ?? `${name}.grainatlas`;
        const stem = projectFile.replace(/\.grainatlas$/i, '');
        const exportName = stem.toLowerCase() === name.toLowerCase() ? stem : name;
        p.registration_file = `${exportName}_print_registration.json`;
        p.project = projectFile;
        // The print timestamp belongs to this result; the clock is not a cache input.
        p.printed = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
        const tones = $state.snapshot(publishedPrintTones(app)) as Record<string, ToneParams>;
        // automaticPlan is always the unedited cut (warm.base or the first
        // planning reply), never sheets.plan. Replay the stored recipe once.
        const previousPlan = automaticPlan;
        const stored = app.project?.print_sheets !== undefined
          ? readPrintEdits(app.project.print_sheets)
          : history.count && previousPlan ? { params: $state.snapshot(previousPlan.params), um_per_mm: previousPlan.um_per_mm, edits: $state.snapshot(history.edits) } : null;
        const generationControls = controls();
        const generationKey = fingerprint(generationControls);
        const generationGeometry = geometryKey(generationControls);
        const generationPlanning = planningKey(generationControls);
        const warmKey=app.project ? preparationKey(printProject(app.project,app.spots,app.printLabels),p,app.grains,publishedPrintTones(app)) : '';
        const warmTask=style==='sheets' && sheetMode==='grains' ? takeWarmOpening(app,warmKey) : Promise.resolve(null);
        void warmTask.then(value=>{let active=valid();try{job.check();}catch{active=false;}if(value && !active){value.screen.release();void value.core.printTask(value.result.job_id!,'cancel').catch(()=>{});}},()=>{});
        timing.step('controls-and-warm-key');
        const tracked = <T extends {job_id?:number}>(request: Promise<T>) => {
          void request.then(r=>{let active=valid();try{job.check();}catch{active=false;}if(r.job_id) { if(active) jobs.add(r.job_id); else void core.printTask(r.job_id,'cancel').catch(()=>{}); }},()=>{});
          return job.wait(request);
        };
        let warmed:PreparedOpening|null=await job.wait(warmTask);
        timing.step('warm-join');
        if(warmed) {warmedScreen=warmed.screen;if(warmed.result.job_id)jobs.add(warmed.result.job_id);}
        // A clock change only replaces the frame metadata. Keep the joined
        // cut instead of planning again, with the same timestamp as main.
        if(warmed && warmed.result.plan.params.printed!==p.printed) {
          const previous=warmed;
          const retimedBase={...previous.base,params:{...previous.base.params,printed:p.printed}};
          const retimedPlan=presentedPrintPlan(retimedBase,p,style,p.print_items,$state.snapshot(app.spots),$state.snapshot(app.printLabels),$state.snapshot(app.project?.sample_metadata ?? {}));
          const retimed=await tracked(core.printPlanRender(retimedPlan,presentedPrintEdits(retimedPlan,stored ?? [],app.project?.print_items),app.grains,tones,0));
          previous.screen.release();warmedScreen=null;
          if(previous.result.job_id) {void core.printTask(previous.result.job_id,'cancel').catch(()=>{});jobs.delete(previous.result.job_id);}
          warmed={...previous,base:{...previous.base,params:{...previous.base.params,printed:p.printed}},result:retimed};
        }
        const warmPlan=warmed?.base;
        if(!warmed && app.project) await job.wait(core.loadProject(printProjectJson(app.project,app.spots,app.printLabels,value=>$state.snapshot(value))));
        check();
        timing.step('project-text-and-load');
        const prepared=!warmed && sheetMode==='grains' && app.project && style==='sheets'
          ? warmPlan ?? await job.wait(printAhead(app).join(preparationKey(printProject(app.project,app.spots,app.printLabels),p,app.grains,publishedPrintTones(app)))) : null;
        const preparedMeta=prepared ? await job.wait(core.sheetMeta()) : null;
        stage(sheetMode==='whole'?'Preparing whole-area sheet':'Planning print sheets');
        timing.step('prepared-plan-join');
        if(!warmed)printUiWork.plans++;
        const request: Promise<WholeResult | SheetResult> = warmed ? Promise.resolve(warmed.result) : sheetMode === 'whole'
          ? core.printWhole({ ...wholePrintOptions(p, { areaId: wholeArea, orientation, scale: wholeScale, grid }), ...(style === 'spots' ? { print_spots: $state.snapshot(app.spots), print_labels: $state.snapshot(app.printLabels), print_grains: $state.snapshot(app.grains[wholeArea] ?? []) } : {}) }, tones)
          : previousPlan && plannedWith === generationPlanning && p.template && printCutMatches(previousPlan,p,app.project?.print_items)
            ? core.printPlanRender(presentedPrintPlan({...$state.snapshot(previousPlan),params:{...previousPlan.params,...p}},p,style,p.print_items,$state.snapshot(app.spots),$state.snapshot(app.printLabels),$state.snapshot(app.project?.sample_metadata ?? {})), [], app.grains, tones, 0)
            : prepared ? core.printPlanRender({...prepared,params:p,meta:preparedMeta!}, [], app.grains,tones, 0)
            : core.printSheets(p, app.grains, tones, undefined, 0);
        const r = await tracked(request); check();timing.step('engine-reply');
        if (!r) return;
        if ('ownership' in r) {
          const accepted = warmed?.base ?? r.plan;
          const presented = presentedPrintPlan(accepted,p,style,p.print_items,$state.snapshot(app.spots),$state.snapshot(app.printLabels),$state.snapshot(app.project?.sample_metadata ?? {}));
          app.ownership = r.ownership;
          whole = null;
          const replayed = !warmed && (stored?.edits.length || style === 'spots')
            ? await tracked(core.printPlanRender($state.snapshot(presented) as SheetPlan, presentedPrintEdits(presented,stored ?? [],app.project?.print_items), app.grains, tones, 0))
            : r;
          if (replayed !== r && r.job_id) { await core.printTask(r.job_id,'cancel').catch(()=>{}); jobs.delete(r.job_id); }
          check();
          if (generationKey !== fingerprint()) { regenerateRequested = true; return; }
          if (!replayed) return;
          timing.step('replay-and-validation');
          history.load(stored?.edits ?? []);
          if (replayed?.dropped?.length) history.rebase(replayed.dropped.map(d => d.index));
          savedDrops = replayed.dropped ?? [];
          refusedDrops = [];
          automaticPlan = accepted;
          plannedWith = generationPlanning;
          showSheets({ ...replayed, dropped: [] },core);
          if(replayed.job_id) jobs.delete(replayed.job_id);
        } else {
          if (generationKey !== fingerprint()) { regenerateRequested = true; return; }
          whole = r;
          sheets = null;
          beginQuality(r,core);
          if(r.job_id) jobs.delete(r.job_id);
          replacePages(r.pages);
          result = { job_id: r.job_id, pages: r.pages, um_per_mm: r.registration.um_per_mm, items: 1, paper_mm: r.registration.paper_mm };
        }
        pageIdx = 0;
        madeWith = generationKey;
        madeControls = generationControls;
        renderedDisplay = displayKey();
        renderedGeometry = generationGeometry;
        opening.attempted = generationKey;
        printUiWork.installedPages+=r.pages.length;
      } finally { releasePriority?.();warmedScreen?.release();warmedScreen=null;for(const id of jobs) void engine?.printTask(id,'cancel').catch(()=>{}); if(valid() && !regenerateRequested) opening.attempted = fingerprint(); if (app.cancelTask === stopOpening) app.cancelTask = previousCancel; }
    });
    timing.finish();
    if (regenerateRequested && !destroyed && !opening.stopped && !opening.error) await generateSheets();
  }
  function outputAreaIds() {
    return sheets ? [...new Set(sheets.plan.strips.filter(s=>!s.hidden).map(s=>s.area))]
      : whole ? [wholeArea] : params.area_ids.length ? params.area_ids : stitchedIds;
  }
  async function outputPixels(ids:readonly string[]=outputAreaIds()) { await requirePublishedAreas(app,ids); }
  async function registration() {
    if (exportBlocked) return;
    const exportResult = result, exportQuality = quality, exportAreas = outputAreaIds();
    let cancelled = false;
    app.cancelTask = () => { cancelled = true; cancelQuality(); app.cancelPixelsLoad?.(); };
    try {
      const ready = await app.run('Preparing registration', async progress => exportResult ? (await outputPixels(exportAreas), printExport(exportResult,exportQuality,progress,()=>cancelled || destroyed || stale || result !== exportResult)) : null);
      const registration=ready?.summary?.registration ?? (!exportResult?.job_id ? (whole ?? sheets)?.registration : null);
      if(ready && registration && !cancelled && !destroyed && !stale) download(JSON.stringify(registration,null,1),registration.registration_file || registration.package+'_print_registration.json','application/json');
    } finally { app.cancelTask = null; }
  }

  async function generate() {
    if (app.busy) return;
    const p = $state.snapshot(params) as LayoutParams;
    if (!p.area_ids.length) p.area_ids = [...stitchedIds];
    const generationControls = controls(), generationKey = fingerprint(generationControls), session=app.core;
    try {
      await requirePublishedAreas(app,p.area_ids);
      const { liveIdle } = await import('../lib/actions');
      for (const id of p.area_ids) await liveIdle(id,app);
    } catch(error){app.error=String(error);return;}
    let core:Awaited<typeof session>;
    try {
      core=await session;
      if(destroyed || session!==app.core || generationKey!==fingerprint())throw new Error('The layout changed while preparing. Preview it again.');
      if(app.project)await core.loadProject(printProjectJson(app.project,app.spots,app.printLabels,value=>$state.snapshot(value)));
    } catch(error) {app.error=String(error);return;}
    if(destroyed || session!==app.core || generationKey!==fingerprint()) {app.error='The layout changed while preparing. Preview it again.';return;}
    sheets = null;
    whole = null;
    const r = await app.run('Laying out pages', () =>
      core.layout(p, app.grains, $state.snapshot(app.spots) as Spot[], $state.snapshot(app.labels) as Label[], $state.snapshot(publishedPrintTones(app)) as Record<string, ToneParams>),
    );
    if (!r) return;
    replacePages(r.pages);
    result = r;
    beginQuality(r,core);
    pageIdx = 0;
    madeWith = generationKey;
    madeControls = generationControls;
  }

  async function pdf() {
    if (!result || exportBlocked) return;
    const exportResult = result, exportQuality = quality, exportAreas = outputAreaIds();
    const core = await app.core;
    let cancelled = false;
    app.cancelTask = () => { cancelled = true; cancelQuality(); app.cancelPixelsLoad?.(); };
    try {
      await app.run('Exporting PDF', async progress => {
        await outputPixels(exportAreas);
        const source = await printExport(exportResult!,exportQuality,progress,()=>cancelled || destroyed || stale || result !== exportResult);
        const bytes = source.quality ? await source.quality.pdf(progress,()=>cancelled || destroyed || stale || result !== exportResult,outputPaper()) : await core.pdf(await core.paperOutput(source.pages,outputPaper()));
        if (cancelled || destroyed || stale) throw new Error('cancelled');
        progress({ stage: 'Saving PDF', fraction: 1 });
        const registration=source.summary?.registration ?? (!exportResult?.job_id ? (whole ?? sheets)?.registration : null);
        await savePrintPdf(bytes, printPdfName(style === 'picklist' ? pick.title : app.pkg?.name ?? app.project?.package.name ?? 'grainatlas'), registration ? JSON.stringify(registration,null,1) : null);
      });
    } finally { app.cancelTask = null; }
  }
  async function browserPrint() {
    if (!result || exportBlocked) return;
    printDocument?.cleanup();
    printDocument = undefined;
    const exportResult = result, exportQuality = quality, exportAreas = outputAreaIds();
    let cancelled = false;
    app.cancelTask = () => { cancelled = true; cancelQuality(); app.cancelPixelsLoad?.(); };
    try {
      const core = await app.core;
      const pages = await app.run('Preparing print quality', async progress => {
        await outputPixels(exportAreas);
        return (await printExport(exportResult!,exportQuality,progress,()=>cancelled || destroyed || stale || result !== exportResult)).pages;
      });
      if (!pages || cancelled || destroyed || stale) return;
      const doc = printDocument = await paperDocument(core, pages, result.paper_mm, outputPaper());
      if (cancelled || destroyed || stale || printDocument !== doc) { doc.cleanup(); return; }
      const title = style === 'picklist' ? pick.title : isSheetsStyle(style) ? sheet.title || app.pkg?.name || app.project?.package.name || 'Print sheets' : params.title;
      if (isDesktop() && /^Win/i.test(navigator.platform)) {
        windowsPrint = { doc, source: pages, title, paper: result.paper_mm, pages: pages.length };
      } else {
        await doc.print(title);
      }
    } catch (error) { app.error = error instanceof Error ? error.message : String(error); }
    finally { app.cancelTask = null; }
  }
  let submittingWindowsPrint = false;
  async function submitWindowsPrint(options: WindowsPrintOptions, strip = false) {
    const job = windowsPrint;
    if (!job || submittingWindowsPrint) return;
    submittingWindowsPrint = true;
    try {
      const core = await app.core;
      const source = strip ? await core.paperOutput(null, paperBrightness) : job.source;
      const paper: [number, number] = strip ? [210, 297] : job.paper;
      job.doc.cleanup();
      job.doc = printDocument = await paperDocument(core, source, paper, outputPaper());
      await job.doc.print(strip ? 'Paper brightness test strip' : job.title, () => invoke<void>('windows_print_document', {
        job: { ...options, pageRanges: strip ? '' : options.pageRanges, paperMm: paper },
      }));
    } finally { submittingWindowsPrint = false; }
  }
  function closeWindowsPrint() {
    windowsPrint?.doc.cleanup();
    windowsPrint = null;
    printDocument = undefined;
  }
  function toggleArea(id: string) {
    params.area_ids = params.area_ids.includes(id) ? params.area_ids.filter((a) => a !== id) : [...params.area_ids, id];
  }
</script>

<PickListImport bind:open={importingPickList} />

{#if windowsPrint}
  <WindowsPrintDialog paper={windowsPrint.paper} pages={windowsPrint.pages}
    showPaperBrightness={isSheetsStyle(style)} paperBrightness={paperBrightness} onchange={changePaperBrightness} testStrip={options => submitWindowsPrint(options, true)} saveStrip={() => testStrip(true)}
    submit={submitWindowsPrint} close={closeWindowsPrint} />
{/if}

{#snippet droppedNotice(editing: boolean)}
  {#if retainedParameters.length}
    <p class="faint small" data-testid="retained-edits" role="status">Parameters changed ({retainedParameters.join(', ')}). Edited pages keep their saved scale and positions. Use Automatic to apply the new parameters.</p>
  {/if}
  {#if droppedEdits.length}
    <div class="faint small" data-testid="dropped-edits" role="status">
      {#if savedDrops.length && !refusedDrops.length}
        {savedDrops.length} edit{savedDrops.length === 1 ? '' : 's'} from the saved project could not be applied. Keep the stored edits by making no changes; the next strip edit replaces the stored list.
      {:else if !editing}
        {droppedEdits.length} edit{droppedEdits.length === 1 ? '' : 's'} could not be applied.
      {/if}
      {#each droppedEdits as dropped}
        <p>{editing && (!savedDrops.length || refusedDrops.length) ? 'Not applied' : `Edit ${dropped.index + 1}`}: {dropped.reason}</p>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet qualityProgress()}
  {#if qualityState?.running && !qualityState.ready && !qualityCancelled && !qualityState.error && !stale && !pending && !app.busy}
    <div class="quality-progress" role="status" data-testid="print-quality-busy">
      <div class="quality-bar"><ProgressBar noun="Preparing print quality" value={qualityState.next} total={qualityState.total} hideCaption /></div>
      <button onclick={cancelQuality}>Pause</button>
    </div>
  {/if}
{/snippet}
<SampleDetailsDialog open={detailsOpen} samples={sampleNames} details={app.project?.sample_metadata ?? {}} readonly={app.readOnly} onchange={changeDetails} oncopy={copyDetails} onclose={() => detailsOpen = false} />
<PasteDetailsDialog open={pasteOpen} samples={sampleNames} details={app.project?.sample_metadata ?? {}} onapply={pasteDetails} onclose={() => pasteOpen = false} />
<div class="layout" class:folded={app.layout.printCollapsed}>
  {#if app.layout.printCollapsed}
    <aside class="glass folded-side"><button class="icon" title="Show print controls" aria-label="Show print controls" onclick={() => { app.layout.printCollapsed = false; app.saveLayout(); }}>»</button></aside>
  {/if}
  <aside class="glass side" class:concealed={app.layout.printCollapsed}>
    <div class="side-mode">
    {#if isSheetsStyle(style)}
      <button class="primary" onclick={makeSheets} disabled={(sheetMode === 'grains' && !geometryReady) || (!!app.busy && !openingState.busy) || (sheetMode === 'whole' ? !wholeArea : !hasGrains)} title={sheetMode === 'grains' && !hasGrains ? 'Find grains first' : ''} data-testid="sheets">{sheetMode === 'whole' ? 'Make whole-area sheet' : 'Make print sheets'}</button>
    {/if}
    <button class="icon fold" title="Fold print controls" aria-label="Fold print controls" onclick={() => { app.layout.printCollapsed = true; app.saveLayout(); }}>«</button>
    {#if isSheetsStyle(style) && sheetMode === 'grains'}
      <div class="seg" role="group" aria-label="Print arrangement">
        <button aria-label="Switch to automatic layout" aria-pressed={!editMode} disabled={!sheets} onclick={()=>{modeTouched=true;editMode=false;editor.arrange=false;compactEditing=false;}}>Automatic</button>
        <button data-testid="layout-edit-mode" aria-pressed={editMode && !editor.arrange} disabled={app.readOnly || !sheets} onclick={()=>{modeTouched=true;editor.arrange=!!sheets?.plan.strips.some(s=>s.transform && s.section_um_per_mm == null && (s.transform.scale !== 1 || s.transform.rotation_deg !== 0));compactEditing=true;editMode=true;moveLabels=false;}}>Edit layout</button>
        <button data-testid="arrange-mode" aria-pressed={!!editor.arrange} disabled={app.readOnly || !sheets} onclick={()=>{modeTouched=true;editor.arrange=true;compactEditing=false;editMode=true;moveLabels=false;}}>Arrange</button>
      </div>
      {#if !editor.arrange && !compactEditing}<label class="check"><input type="checkbox" bind:checked={editMode} onchange={() => { modeTouched=true;if (editMode) moveLabels = false; }} disabled={app.readOnly || !sheets} data-testid="edit-strips" /> Edit strips</label>{/if}
    {/if}
    </div>
    <div class="side-content" bind:this={sideScroll} data-testid="print-controls-scroll" role={stripEditing ? 'region' : undefined} aria-label={stripEditing ? 'Strip controls' : undefined}>
    {#if stripEditing}{@render droppedNotice(true)}{/if}
    {#if result && exportBlocked}<p class="faint small" role="status" data-testid="print-export-reason">{exportReason}</p>{/if}
    {#if sheets?.problems?.length}
      <p class="faint small" role="status" data-testid="export-blocked">Export blocked: {sheets.problems[0].message}. {sheets.problems.some(p => p.kind === 'outside_body') ? 'Increase the scale value or paper size, or edit the strips.' : 'Fix the strip problems before exporting.'}</p>
    {/if}
    {#if style === 'spots'}
      <datalist id="spot-label-sizes"><option value="Auto"></option>{#each [1.6, 1.8, 2, 2.2, 2.4, 2.6, 2.8, 3, 3.2, 3.4, 3.6, 3.8, 4] as size}<option value={size}></option>{/each}</datalist>
      <label class="field">Label size (mm) <input aria-label="Label size (mm)" data-testid="spot-label-size" type="text" list="spot-label-sizes" value={app.printLabels.size_mm === 'auto' ? 'Auto' : app.printLabels.size_mm} onchange={labelsChanged} /></label>
      <label class="check"><input type="checkbox" bind:checked={moveLabels} onchange={() => { if (moveLabels) editMode = false; }} data-testid="move-labels" /> Move labels</label>
      <button onclick={resetLabels} disabled={!labelPins} data-testid="reset-labels">Reset labels ({labelPins})</button>
      {#if app.printLabels.size_mm === 'auto' && visibleLabelReports.find(p => p.sheet === pageIdx + 1)}
        <p class="faint small" data-testid="spot-label-chosen-size">Labels {visibleLabelReports.find(p => p.sheet === pageIdx + 1)?.size_mm.toFixed(1)} mm on this page</p>
      {/if}
      <p class="faint small" role="status" data-testid="spot-label-overlaps">{#if screen && !fullSummary && !screen.noticesComplete(result?.pages.length ?? 0)}Checking print notices across all pages… {/if}{labelOverlap} spot labels still overlap; {labelAmbiguous} ambiguous; {labelTicks} ticks; {labelLeaders} leaders{#if labelPinnedOverlap}; {labelPinnedOverlap} pinned label{labelPinnedOverlap === 1 ? ' overlaps' : 's overlap'}{/if}{#if labelContextOmitted}; {labelContextOmitted} repeated context labels omitted{/if}.{#if labelOverlap || labelAmbiguous || labelPinnedOverlap}{' '}<button onclick={() => { pageIdx = Math.max(0, (labelReports.find(p => p.counts.still_overlapping || p.counts.ambiguous || p.counts.pinned_overlapping)?.sheet ?? 1) - 1); editMode = false; moveLabels = true; }}>Show page</button>{/if}</p>
    {/if}
    {#if unplacedCount}<p class="faint small" data-testid="unplaced-export-warning">{unplacedCount} unplaced grain{unplacedCount === 1 ? '' : 's'} will not be printed. They remain registered; print and PDF are available.</p>{/if}
    {#if style === 'sheets' && sheetMode === 'grains'}
      {#if legacyPages}<p class="faint small" data-testid="legacy-page-notice">Saved page layout. Choose a quick layout to update its design. Hand edits are kept; Undo restores the previous layout.</p>{/if}
      <QuickLayouts compact={editMode && (editor.arrange || compactEditing)} value={template} disabled={app.readOnly||pending||!!app.busy||(app.project?.print_items!==undefined&&!readItems(app.project.print_items))} onchange={changeTemplate} ondefault={saveItemDefault} oncleardefault={clearItemDefault} hasDefault={hasItemDefault} defaultTemplate={itemDefaultTemplate}/>
      <div class="two">
        <label class="field">Spots <select aria-label="Spots" data-testid="page-spots" bind:value={sheet.spots} onchange={changePrintDisplay} disabled={app.readOnly||pending||!!app.busy||unreadablePrint||unsupportedDesign}><option value="placed">As placed</option><option value="none">None</option></select></label>
        <label class="field">Spot names <select aria-label="Spot names" data-testid="page-spot-names" bind:value={sheet.spot_names} onchange={changePrintDisplay} disabled={app.readOnly||pending||!!app.busy||unreadablePrint||unsupportedDesign}><option value="full">Full</option><option value="short">Short</option></select></label>
      </div>
      <div>
        <label class="check"><input type="checkbox" data-testid="grain-numbers" bind:checked={sheet.grain_labels} onchange={changePrintDisplay} disabled={app.readOnly||pending||!!app.busy||unreadablePrint||unsupportedDesign}/> Grain numbers</label>
      </div>
      <div class="two">
        <button onclick={() => detailsOpen = true} data-testid="sample-details">Sample details…</button>
        <button onclick={() => pasteOpen = true} disabled={app.readOnly} data-testid="paste-details">Paste Excel…</button>
      </div>
    {/if}
    {#if offBandNames.length}<p class="faint small" role="status" data-testid="off-band-spots">{offBandNames.length} {offBandNames.length === 1 ? 'spot' : 'spots'} outside printed bands: {offBandNames.join(', ')}.</p>{/if}
    <div bind:this={editorControls}></div>
    {#if isSheetsStyle(style)}
      <PaperBrightness value={paperBrightness} onchange={changePaperBrightness} testStrip={() => testStrip()} saveStrip={() => testStrip(true)} disabled={!!app.busy || pending} />
    {/if}
    {#if !(sheets && isSheetsStyle(style) && sheetMode === 'grains' && editMode && (editor.arrange || compactEditing))}
    <h2>Print layout</h2>
    {#if unreadablePrint}<p class="faint small" data-testid="unreadable-print-edits">Stored strip edits could not be read. They will be kept when saving. A new strip edit replaces them.</p>{/if}
    <div class="seg" role="radiogroup" aria-label="Style">
      <label class="check"><input type="radio" bind:group={style} value="sheets" data-testid="style-sheets" /> Print sheets</label>
      <label class="check"><input type="radio" bind:group={style} value="spots" data-testid="style-spots" /> Grains with spots</label>
      <label class="check"><input type="radio" bind:group={style} value="layout" data-testid="style-layout" /> Grains or areas</label>
      <label class="check"><input type="radio" bind:group={style} value="picklist" disabled={!hasPlucks} data-testid="style-picklist" /> Pick list</label>
    </div>
    <button onclick={() => importingPickList = true} data-testid="import-pick-list">Import pick list…</button>
    {#if style === 'picklist'}
      <label class="field">Capsule set <select aria-label="Capsule set" bind:value={pick.set} onchange={() => pick.batch = ''}><option value="">All sets</option>{#each pickSets as set}<option value={set.id}>{set.name} ({set.code})</option>{/each}</select></label>
      <label class="field">Batch <select aria-label="Batch" bind:value={pick.batch}><option value="">All batches on this mount</option>{#each pickBatches.filter(b => pickStore?.fractions.some(f => !f.retired_at && f.batch_id === b.id)) as batch}<option value={batch.id}>{pickSets.find(s => s.id === batch.capsule_set_id)?.code} batch started {batch.started_on}</option>{/each}</select></label>
      <label class="field">Crop margin (µm) <input type="number" min="0" bind:value={pick.cropMargin} /></label>
      <label class="field">Crop size on paper (mm) <input type="number" min="15" max="60" bind:value={pick.cropSize} /></label>
      <label class="field">Paper <select aria-label="Paper" bind:value={pick.paper}><option value="tabloid">Tabloid 11 × 17 in</option><option value="letter">Letter</option><option value="a3">A3</option><option value="a4">A4</option></select></label>
      <label class="field">Title <input bind:value={pick.title} /></label>
      <p class="faint small">{pickRows.length} rows. Pending plucks are marked “not yet in the database”.</p>
      {#if !pickPixelsReady}<p class="faint small">Open an editable copy and let the mount images finish loading to make local grain crops.</p>{/if}
      <button class="primary" onclick={generatePickList} disabled={!!app.busy || !pickRows.length || !pickPixelsReady} data-testid="picklist-preview">Preview pick list</button>
      {#if result && madeControls?.style === 'picklist'}
        <p class="faint small" data-testid="picklist-count">{result.items} rows · {result.pages.length} pages</p>
        <div class="two"><button onclick={pdf} disabled={exportBlocked} title={exportReason} data-testid="export-pdf">Save PDF</button><button onclick={browserPrint} disabled={exportBlocked} title={exportReason}>Print…</button></div>
      {/if}
    {:else if isSheetsStyle(style)}
      <label class="field">Print
        <select aria-label="Print" bind:value={sheetMode} data-testid="sheet-mode" >
          <option value="grains">Grain sheets</option>
          <option value="whole">Whole area, one sheet</option>
        </select>
      </label>
      {#if sheetMode === 'grains'}
      <p class="faint small">Continuous mosaic bands keep neighbouring grains together. White gaps leave room for handwritten spot numbers.</p>
      {/if}
      <label class="field">Title <input type="text" bind:value={sheet.title} placeholder={app.pkg?.name ?? app.project?.package.name ?? ''} /></label>
      {#if sheetMode === 'grains'}
      <div class="two">
        <label class="field">Orientation <select aria-label="Orientation" bind:value={sheet.orientation}><option value="auto">Auto</option><option value="landscape">Landscape</option><option value="portrait">Portrait</option></select></label>
        <label class="field">Margin (mm) <input aria-label="Margin (mm)" type="number" min="4" bind:value={sheet.margin_mm} /></label>
        <label class="field">Writing space between rows (mm) <input aria-label="Writing space between rows (mm)" type="number" min="0" max="20" bind:value={sheet.writing_gap_mm} /></label>
        <label class="field">Largest grain on paper (mm) <input aria-label="Largest grain on paper (mm)" type="number" min="5" max="120" bind:value={sheet.largest_grain_mm} /></label>
      </div>
      <label class="check"><input type="checkbox" bind:checked={sheet.repeat_context} /> Repeated context strip</label>
      {/if}
      <label class="field">Lab and operator <input type="text" bind:value={sheet.lab} placeholder="e.g. lab name · operator" /></label>
      <div class="two">
        <label class="field">Paper
          <select aria-label="Paper" bind:value={sheet.paper}>
            <option value="tabloid">Tabloid 11 × 17 in</option>
            <option value="letter">Letter</option>
            <option value="a3">A3</option>
            <option value="a4">A4</option>
          </select>
        </label>
        {#if sheetMode === 'whole'}
        <label class="field">Scale (µm per mm) <input type="number" min="0" step="0.5" bind:value={() => typeof wholeScale === 'number' ? wholeScale : undefined, (v) => wholeScale = v && v > 0 ? v : 'auto'} placeholder="auto (fit area)" data-testid="whole-scale" /></label>
        {:else}
        <label class="field">Scale (µm per mm) <input type="number" min="0" step="0.5" bind:value={() => (typeof sheet.um_per_mm === 'number' && sheet.um_per_mm > 0 ? sheet.um_per_mm : undefined), (value) => (sheet.um_per_mm = value && value > 0 ? value : 'auto')} placeholder="auto (fit sample)" data-testid="sheet-scale" title="Empty: fit each sample as large as the sheet allows, keeping neighbouring grains together." /></label>
        <label class="field" style="grid-column: 1 / -1">Arrangement
          <select bind:value={sheet.packing} data-testid="sheet-packing">
            <option value="lines">In lines</option>
            <option value="packed">Packed, fewer sheets</option>
          </select>
        </label>
        <label class="field" style="grid-column: 1 / -1">Organize by
          <select bind:value={sheet.organize} data-testid="sheet-organize" title="Each sample starts on a new sheet.">
            <option value="mount">By mount</option>
            <option value="sample">By sample</option>
          </select>
        </label>
        {/if}
      </div>
      {#if sheetMode === 'whole'}
      <label class="field">Area
        <select aria-label="Area" bind:value={wholeArea} data-testid="whole-area">
          {#each stitchedIds as id (id)}<option value={id}>{app.pkg?.areas.find((a) => a.id === id)?.name ?? app.project?.areas.find((a) => a.id === id)?.name ?? id}</option>{/each}
        </select>
      </label>
      <div class="two">
        <label class="field">Orientation
          <select aria-label="Orientation" bind:value={orientation} data-testid="whole-orientation">
            <option value="auto">Auto</option><option value="landscape">Landscape</option><option value="portrait">Portrait</option>
          </select>
        </label>
        <label class="check"><input type="checkbox" bind:checked={grid} data-testid="whole-grid" /> grid</label>
      </div>
      {:else}
      <div class="two">
        <label class="field">Smallest grain (µm) <input type="number" min="0" bind:value={sheet.min_grain_um} /></label>
        <label class="field">Keep grains together within (µm) <input type="number" min="0" step="10" bind:value={() => sheet.context_um || undefined, (value) => sheet.context_um = value ?? 0} placeholder="auto" data-testid="sheet-context" title="Auto uses three grain sizes. Grains closer than this stay in one band, and a larger value costs paper." /></label>
      </div>
      <label class="field">Laser spot sizes (µm) <input type="text" bind:value={spotText} /></label>
      <div class="two">
        <label class="check"><input type="checkbox" bind:checked={sheet.enhance.denoise} /> denoise (NLM)</label>
        <label class="check"><input type="checkbox" bind:checked={sheet.enhance.sharpen} /> sharpen</label>
      </div>
      <label class="check" title="Only where every grain in a band has a closed outline and nothing else stands out; otherwise that band keeps its background"><input type="checkbox" bind:checked={sheet.enhance.strip} data-testid="strip-bg" /> strip background to one grey</label>
      {#if sheet.enhance.strip}
        <label class="field">Grey <span class="num">{sheet.enhance.strip_grey}</span>
          <input type="range" min="0" max="255" bind:value={sheet.enhance.strip_grey} />
          <span class="swatch" style="background: rgb({sheet.enhance.strip_grey},{sheet.enhance.strip_grey},{sheet.enhance.strip_grey})"></span>
        </label>
      {/if}
      {/if}
      {#if whole && !openingState.busy}
        <p class="faint small" data-testid="whole-stats">1 sheet, {whole.stats.orientation}, <b>1 mm = {whole.registration.um_per_mm} µm</b>. Source pixel {whole.stats.source_pixel_um.toFixed(2)} µm; smallest detail about {Math.round(whole.stats.smallest_detail_300_um)} µm at 300 dpi, {Math.round(whole.stats.smallest_detail_600_um)} µm at 600 dpi.</p>
      {/if}
      {#if sheets && !openingState.busy}
        {@const st = fullSummary?.stats as SheetResult['stats'] ?? sheets.stats}
        {#if st.resolution?.some(p => p.low_resolution)}<p class="faint small" data-testid="low-print-dpi">Some pages are under 200 dpi at this print size.</p>{/if}

        {#if st.grain_labels_skipped}<p class="faint small">{st.grain_labels_skipped} grain labels omitted where there is no clear space.</p>{/if}
        {@const packed = sheets.registration.layout === 'packed' || sheets.registration.layout === 'edited'}
        <p class="muted" data-testid="sheet-stats">{st.sheets} sheet{st.sheets === 1 ? '' : 's'}, {sheets.registration.layout === 'edited' ? 'edited' : packed ? 'packed' : 'in lines'}, {st.bands} bands, {st.grains} grains at <b>{Object.keys(sheets.registration.sample_scales??{}).length>1 ? 'one scale per sample (see each sheet)' : `1 mm = ${sheets.registration.um_per_mm} µm`}</b>{sheets.registration.auto_scale && Object.keys(sheets.registration.sample_scales??{}).length<=1 ? ` (auto: median grain ${Math.round(sheets.registration.auto_scale.median_um)} µm prints ${(sheets.registration.auto_scale.median_um / sheets.registration.um_per_mm).toFixed(1)} mm)` : ''}{sheets.registration.spot_sizes_left_off_um?.length ? `, spot key without ${sheets.registration.spot_sizes_left_off_um.join(', ')} µm` : ''}; {st.duplicates} duplicates left to their owner area{st.artifacts ? `, ${st.artifacts} flagged artifacts left off` : ''}{st.filtered ? `, ${st.filtered} below the size limit` : ''}{st.strays ? `, ${st.strays} strays left off` : ''}{st.isolated ? `, ${st.isolated} grains with fewer than two neighbours in their band` : ''}{st.cuts ? `, ${st.cuts} cuts` : ''}{st.forced_cuts ? `, ${st.forced_cuts} forced cuts` : ''}{sheet.enhance.strip ? `; background stripped in ${fullSummary ? st.stripped : stripNoticeStats?.stripped ?? st.stripped} bands, kept in ${fullSummary ? st.strip_refused : stripNoticeStats?.strip_refused ?? st.strip_refused} for safety${!fullSummary && stripNoticeStats && !stripNoticeStats.ready ? ' (checking remaining bands)' : ''}` : ''}. Check: {st.grains_cut ? `${st.grains_cut} grains cut by a band edge` : 'every grain whole in a band'}{st.grains_twice ? `, ${st.grains_twice} printed twice` : ''}{st.grains_unmarked ? `, ${st.grains_unmarked} grains visible but not marked` : ''}{st.bands_outside_body ? `, ${st.bands_outside_body} bands outside the sheet body` : ''}{st.bands_overlapping ? `, ${st.bands_overlapping} bands overlap` : ''}. {sheets.left_off_summary.cropped} grains left off by crop, {sheets.left_off_summary.hidden} in hidden strips.</p>
        {#if !editMode || app.readOnly}{@render droppedNotice(false)}{/if}
        <p class="faint small">Header {st.header_mm[0]} mm on sheet 1, {st.header_mm[1]} mm after; band fill {(st.fill.band_area * 100).toFixed(1)}%{packed ? '' : `, line width ${(st.fill.line_width * 100).toFixed(1)}%`}, repeated {(st.fill.repeated * 100).toFixed(1)}% (worst band {(st.worst_repeated_fraction * 100).toFixed(1)}%), empty rows inside bands {(st.fill.empty_epoxy * 100).toFixed(1)}%; {#if packed}blank on this sheet {((st.height_budget[pageIdx]?.blank_mm2 ?? 0) / 100).toFixed(1)} cm²{:else}blank below this sheet's last line {st.height_budget[pageIdx]?.blank_below_mm.toFixed(1) ?? '0'} mm{/if}.</p>
      {/if}
      {#if sheets || whole}
        <div class="two">
          <button onclick={pdf} disabled={exportBlocked} title={exportReason} data-testid="export-pdf">Export PDF</button>
          <button onclick={registration} disabled={exportBlocked} title={exportReason} data-testid="export-registration">Registration</button>
          <button onclick={browserPrint} disabled={exportBlocked} title={exportReason}>Print…</button>
        </div>
      {/if}
    {:else}
    <label class="field">Title <input type="text" bind:value={params.title} /></label>
    <div class="two">
      <label class="field">Paper
        <select aria-label="Paper" bind:value={params.paper} data-testid="paper">
          <option value="tabloid">Tabloid 11 × 17 in</option>
          <option value="letter">Letter</option>
          <option value="a4">A4</option>
          <option value="a3">A3</option>
          <option value="custom">custom</option>
        </select>
      </label>
      <label class="check"><input type="checkbox" bind:checked={params.landscape} /> landscape</label>
    </div>
    {#if params.paper === 'custom'}
      <div class="two">
        <label class="field">Width mm <input type="number" min="50" bind:value={params.custom_w_mm} /></label>
        <label class="field">Height mm <input type="number" min="50" bind:value={params.custom_h_mm} /></label>
      </div>
    {/if}
    <div class="two">
      <label class="field">Scale (µm per mm, 0 = fit) <input type="number" min="0" step="1" bind:value={params.um_per_mm} data-testid="scale" /></label>
      <label class="field">Margin mm <input type="number" min="0" bind:value={params.margin_mm} /></label>
    </div>
    <label class="field">Items
      <select aria-label="Items" bind:value={params.items} data-testid="items">
        <option value="grains" disabled={!hasGrains}>single grains, cropped alone (no neighbours)</option>
        <option value="areas">whole areas</option>
      </select>
    </label>
    {#if params.items === 'grains'}
      <label class="field">Margin around grains (µm) <input type="number" min="0" bind:value={params.grain_margin_um} /></label>
      <label class="check"><input type="checkbox" bind:checked={params.by_number} /> in grain-number order (else packed by height)</label>
    {/if}
    <fieldset>
      <legend class="muted">Areas</legend>
      {#each stitchedIds as id (id)}
        <label class="check"><input type="checkbox" checked={!params.area_ids.length || params.area_ids.includes(id)} onchange={() => toggleArea(id)} /> {app.pkg?.areas.find((a) => a.id === id)?.name ?? app.project?.areas.find((a) => a.id === id)?.name ?? id}</label>
      {/each}
    </fieldset>
    <div class="two">
      <label class="check"><input type="checkbox" bind:checked={params.show_spots} /> spots</label>
      <label class="check"><input type="checkbox" bind:checked={params.show_labels} /> labels</label>
      <label class="check"><input type="checkbox" bind:checked={params.show_outlines} /> outlines</label>
      <label class="check"><input type="checkbox" bind:checked={params.cut_marks} /> cut marks</label>
    </div>
    <button class="primary" onclick={generate} disabled={!!app.busy} data-testid="layout">Lay out pages</button>
    {#if result}
      <p class="muted">{result.pages.length} page{result.pages.length === 1 ? '' : 's'}, {result.items} items at <b>1 mm = {result.um_per_mm} µm</b></p>
      <div class="two">
        <button onclick={pdf} disabled={exportBlocked} title={exportReason} data-testid="export-pdf">Export PDF</button>
        <button onclick={browserPrint} disabled={exportBlocked} title={exportReason}>Print…</button>
      </div>
    {/if}
    {/if}
    {#if result}
      <p class="faint small" data-testid="duplex-note">{isDesktop() && /^Win/i.test(navigator.platform) ? 'Direct print is single-sided; save a PDF for two-sided printing.' : 'Two-sided printing is chosen in the system printer dialog or printer preferences.'}</p>
      <p class="faint small" data-testid="preview-note">Preview follows the current image tone. PDF and print include full-resolution processing.</p>
      {#if stale}<p class="faint small">Inputs changed; make sheets again.</p>{/if}
      <p class="faint small" data-testid="print-quality" data-ready={qualityState?.ready ?? true}>{qualityState?.error ? qualityState.error.message : qualityState?.ready || !qualityState ? 'Print quality ready' : qualityCancelled ? 'Print quality paused; export resumes it.' : 'Full resolution is prepared when you print or export PDF.'}</p>
      {@render qualityProgress()}
    {/if}
    {/if}
    </div>
    {#if sheets && isSheetsStyle(style) && sheetMode === 'grains' && editMode && (editor.arrange || compactEditing)}
      <footer class="arrange-export" data-testid="arrange-footer">
        <p class="faint small" data-testid="print-quality" data-ready={qualityState?.ready??true}>{pending?'Rendering pieces':qualityState?.error?qualityState.error.message:qualityState?.ready||!qualityState?'Print quality ready':qualityCancelled?'Print quality paused; export resumes it.':'Full resolution is prepared when you print or export PDF.'}</p>
        {@render qualityProgress()}
        <div class="two"><button class="primary" onclick={pdf} disabled={exportBlocked} title={exportReason} data-testid="export-pdf">Save PDF</button><button onclick={browserPrint} disabled={exportBlocked} title={exportReason}>Print…</button></div>
        <button onclick={registration} disabled={exportBlocked} title={exportReason} data-testid="export-registration">Registration</button>
      </footer>
    {/if}
  </aside>
  <section class="preview" data-testid="layout-view" data-print-mode={printMode} data-print-ready={viewportReady && !pending && !openingState.busy} aria-busy={!viewportReady || pending || openingState.busy} bind:this={previewHost} tabindex="-1" aria-label="Print preview">
    {#if thumbnailError}<p class="glass panel preview-notice" role="alert" data-testid="print-thumbnail-error">{thumbnailError} <button onclick={()=>{thumbnailError='';thumbnailRetry++;}}>Retry thumbnails</button></p>{/if}
    {#if previewNotice}
      <div class="glass panel preview-notice" class:quiet={previewNotice.quiet} class:floating={!!result && !!visibleUrl && !previewNotice.alert && ['print-loading','print-opening','print-screen-progress'].includes(previewNotice.id)} data-ui role={previewNotice.alert ? 'alert' : previewNotice.quiet ? undefined : 'status'} data-testid={previewNotice.id}>
        <p>{previewNotice.message}</p>
        {#if previewNotice.action}<button onclick={previewAction}>{previewNotice.label}</button>{/if}
      </div>
    {/if}
    <div class="preview-paper">
    {#if sheets && automaticPlan && editorControls && isSheetsStyle(style) && sheetMode === 'grains'}

        <StripEditor {viewportKey} onfit={fitted} {pageFrame} {screen} placement={compactEditing} bind:this={stripEditor} onautomatic={()=>{sheet.planner_version=3;if(editor.arrange){editor.arrange=false;editMode=false;}}} base={presentedAutomaticPlan ?? automaticPlan} result={displaySheets ?? sheets} {urls} controls={editorControls} {history} bind:editorState={editor} storedDropped={savedDrops.length} bind:page={pageIdx} enabled={editMode && !moveLabels && !app.readOnly && editorPixelsReady} onresult={showSheets} onpending={v => editorPending = v} onchange={storeHistory} onrestored={historyRendered} onrefused={refusedDrop} />

    {/if}
    {#if result && visibleUrl && !stripEditing}
      {@const pw = result.paper_mm[0] * PX_PER_MM}
      {@const ph = result.paper_mm[1] * PX_PER_MM}
      <PanZoom layoutKey={viewportKey} onfit={fitted} bind:this={panzoom} w={pw} h={ph} fitKey={result.paper_mm.join(',')} label="Page preview">
        <PrintPage {viewportReady} frame={pageFrame} onready={v=>pageReady=v} class="page" src={visibleUrl} alt="Page {pageIdx + 1}" width={pw} height={ph} data-testid="page" />
        {#if style === 'spots' && moveLabels}
          <SpotLabelOverlay report={visibleLabelReports.find(p => p.sheet === pageIdx + 1)} paper={result.paper_mm} pixelsPerMM={PX_PER_MM} onpin={savePin} />
        {/if}
      </PanZoom>
      <div class="pager glass" data-ui inert={openingState.busy}>
        <button class="icon" aria-label="Previous page" title="Previous page" disabled={pageIdx === 0} onclick={() => pageIdx--}>‹</button>
        <span class="num">{pageIdx + 1} / {result.pages.length}</span>
        <span class="page-preparing faint small" role="status" style:visibility={pageReady?'hidden':'visible'}>Preparing</span>
        <button class="icon" aria-label="Next page" title="Next page" data-testid="next-page" disabled={pageIdx >= result.pages.length - 1} onclick={() => pageIdx++}>›</button>
        <button class="icon" title="Zoom out" aria-label="Zoom out" onclick={() => panzoom?.zoomBy(1 / 1.5)}>−</button>
        <button class="icon" title="Zoom in" aria-label="Zoom in" onclick={() => panzoom?.zoomBy(1.5)}>+</button>
        <button class="icon" title="Fit (double-click)" aria-label="Fit" onclick={() => panzoom?.fitAll()}>Fit</button>
      </div>
    {/if}
    {#if cutMismatch && !previewNotice}<div class="glass panel preview-notice floating" style:top="auto" style:bottom="0" data-ui role="status" data-testid="print-cut-mismatch"><p>This page is still the Grains with spots layout.</p><button onclick={()=>void generateSheets()}>Make print sheets</button></div>{/if}
    {#if memoryLimited}<div class="preview-notice floating quiet" style:top="auto" style:bottom="0" role="status">Preview detail reduced to save memory. Prints and PDFs keep full detail.</div>{/if}
    </div>
  </section>
</div>

<style>
  .page-preparing { position:absolute;left:100%;margin-left:var(--space-2);white-space:nowrap; }
  .layout {
    display: grid;
    grid-template-columns: 21rem minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    min-height: 0;
    gap: var(--space-2);
    height: 100%;
    padding: 0 var(--space-2) var(--space-2);
  }
  .layout.folded { grid-template-columns: 2.5rem minmax(0, 1fr); }
  .concealed { display: none !important; }
  .folded-side { padding: var(--space-1); }
  .fold { align-self: flex-end; }
  .side {
    min-width: 0;
    min-height: 0;
    height: 100%;
    max-height: 100%;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0;
    overflow: hidden;
  }
  /* Mode controls stay above the scroller; editing also pins the export footer. */
  .side-mode {display:flex;flex-direction:column;gap:var(--space-2);padding:var(--space-2) var(--space-4);flex:none;border-bottom:1px solid var(--hairline);}
  .side-mode .seg {flex-wrap:nowrap;}
  .side-content {/* contain absolutely placed helpers so they scroll here, not in the panel */position:relative;min-height:0;flex:1 1 auto;padding:var(--space-4);display:flex;flex-direction:column;gap:var(--space-2);overflow:auto;}
  .side-content > :global(*) { flex-shrink:0; }
  .side-content :global([data-testid=item-inspector]) { max-height:none; }
  .side-content :global([data-testid=export-blocked]) { position:sticky;top:0;z-index:1;margin-top:0;background:var(--panel-opaque); }
  .arrange-export {padding:var(--space-2) var(--space-4) var(--space-4);display:grid;gap:var(--space-1);flex:none;background:var(--bg);border-top:1px solid var(--hairline);}
  .arrange-export p {margin:var(--space-1) 0;}
  .quality-progress {display:flex;align-items:center;gap:var(--space-2);}
  .quality-bar {flex:1;min-width:0;}
  .quality-progress button {padding:var(--space-1) var(--space-2);}
  .two {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: var(--space-2);
    align-items: stretch;
  }
  fieldset {
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm);
    padding: var(--space-2);
    display: grid;
    gap: var(--space-1);
  }
  .preview {
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius);
  }
  .preview-notice {flex:none;align-self:stretch;margin:var(--space-2);padding:var(--space-2) var(--space-3);background:var(--panel-opaque);display:flex;align-items:center;gap:var(--space-2);}
  .preview-notice p {margin:0;flex:1;}
  .preview-notice.quiet {font-size:.85em;color:var(--text-muted);}
  /* Short progress lines float over a shown page, so it does not move. */
  .preview-notice.floating {position:absolute;top:0;right:0;z-index:7;max-width:min(28rem,calc(100% - 2 * var(--space-2)));}
  .preview-paper {position:relative;flex:1;min-height:0;overflow:hidden;}
  :global(.page) {
    display: block;
    background: white;
    box-shadow: var(--glass-shadow);
  }
  .seg {
    display: flex;
    gap: var(--space-3);
    flex-wrap: wrap;
  }
  .swatch {
    display: inline-block;
    width: 1.2rem;
    height: 1.2rem;
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm);
    vertical-align: middle;
  }
  .pager {
    position: absolute;
    top: var(--space-2);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    gap: var(--space-2);
    align-items: center;
    padding: var(--space-1) var(--space-3);
    background: var(--glass-strong);
  }
</style>

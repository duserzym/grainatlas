<script lang="ts">
  import { displayToneTable } from '../lib/tone-table.svelte';
  import { untrack } from 'svelte';
  import StatusChip from '../lib/ui/StatusChip.svelte';
  import { stitchSettingsChanged } from '../lib/stitch-state';
  import { areaImageEdits, levelsLut } from '../lib/image-edits';
  import {publishedAreaReady,requirePublishedAreas} from '../lib/published-pixels';
  import { neutralTone } from '../lib/bundle-tone';
  import GrainToneControls from '../components/GrainToneControls.svelte';
  import LightingNotice from '../components/LightingNotice.svelte';
  // Area screen: the area in the shared image view (tile thumbnails at their
  // stage positions before stitching, the mosaic after), metadata, stitch and
  // correction controls with a live histogram, per-tile overrides and the
  // residual map. Every correction and tone control re-renders the mosaic live
  // (App.svelte watches the parameters; lib/actions.ts liveChanged).
  import { app, current } from '../lib/store.svelte';
  import { findGrainsInArea } from '../lib/grain-finding';
  import { autoTone, changeScale, exportPng, resetTone, scaleText, stitch, stitchAll } from '../lib/actions';
  import { rawToCanvas } from '../lib/files';
  import { loadAreaThumbnails } from '../lib/area-thumbnails';
  import { onDestroy } from 'svelte';
  import ProjectToneNotice from '../components/ProjectToneNotice.svelte';
  import ToneControls from '../components/ToneControls.svelte';
  import { identityLut } from '../lib/tone-controls';
  import EditorMountInset from '../lib/EditorMountInset.svelte';
  import Viewer, { type CanvasPoint } from '../lib/canvas/Viewer.svelte';
  import type { View } from '../lib/canvas/view';
  import type { Core } from '../lib/core/core';
  import type { AreaMeta, TileOverride } from '../lib/core/types';

  let core = $state<Core | null>(null);
  app.core.then((c) => (core = c));
  let viewer = $state<ReturnType<typeof Viewer>>();
  const imageEdits=$derived(areaImageEdits(app.project,app.areaId));
  let lut = $state<Uint8Array>(Uint8Array.from({ length: 256 }, (_, i) => i));
  let before=$state(false), showClipping=$state(false), gpu=$state(false);
  $effect(() => {
    const id = app.areaId; app.bundle; app.publishedAreas; app.loadingProject; app.storedCopy;
    const editable = !app.readOnly && app.screen === 'area';
    const defaultTone = app.toneState.default;
    if (id && editable && defaultTone) untrack(() => app.pinTone(id));
  });

  const imageLut=$derived(before?identityLut():levelsLut(lut,imageEdits));

  let thumbs = $state<Record<string, string>>({});
  let tileSel = $state<number | null>(null);
  let hist = $state<Uint32Array | null>(null);
  let showResiduals = $state(true);
  let showTiles = $state(false);

  $effect(()=>{
    const state=current(),id=state.areaId,remote=state.remote;
    if(!id || !remote || state.readOnly || state.screen!=='area' || publishedAreaReady(state,id))return;
    const controller=new AbortController();
    // Allow the existing Viewer to request its coarse screen tiles first.
    const start=()=>{void requirePublishedAreas(state,[id],controller.signal).catch(error=>{if(!controller.signal.aborted)state.error=String(error);});};
    const idle='requestIdleCallback' in window ? window.requestIdleCallback(start) : undefined;
    const timer=idle===undefined ? setTimeout(start,100) : undefined;
    return ()=>{if(idle!==undefined)window.cancelIdleCallback(idle);clearTimeout(timer);controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));};
  });
  const published = $derived(!!app.remote);
  let waitingTone = $state(neutralTone());
  const bundle = $derived(published && publishedAreaReady(current(),app.areaId));
  const remoteTiles = $derived(!bundle ? app.remoteTiles : null);
  const tiles = $derived(remoteTiles ?? core);
  const areas = $derived<AreaMeta[]>(app.pkg?.areas ?? (published ? (app.project?.areas ?? []).map(a => ({ id: a.id, name: a.name, pixel_size_nm: a.pixel_size_nm, stage_sign: a.stage_sign, tiles: [], grid: null, field_um: null, pitch_um: null, meta: {} })) : []));
  const meta = $derived(areas.find(a => a.id === app.areaId) ?? null);
  const areaIdx = $derived(app.pkg?.areas.findIndex((a) => a.id === app.areaId) ?? -1);
  const params = $derived(app.areaId ? app.params[app.areaId] : null);
  const tone = $derived(app.areaId ? (app.tone[app.areaId] ?? waitingTone) : null);
  const summary = $derived(app.areaId ? app.stitched[app.areaId] : null);
  const applied = $derived(app.project?.areas.find(a => a.id === app.areaId));
  const stitchChanged = $derived(!!summary && !!applied && !!params &&
    (stitchSettingsChanged(applied.params.stitch, params.stitch) || !!app.stitchSources[applied.id]));
  const placement = $derived(summary?.placement ?? null);
  const areaGrains = $derived(app.areaId ? (app.grains[app.areaId] ?? []) : []);
  const umPerPx = $derived((meta?.pixel_size_nm ?? 1000) / 1000);
  const viewScale = $derived(summary?.mosaic.um_per_px ?? umPerPx);
  const viewKey = $derived(`${meta?.id}/${summary ? 'mosaic' : 'tiles'}`);
  let viewport = $state<{ key: string; view: View }>();
  const view = $derived(viewport?.key === viewKey ? viewport?.view : undefined);

  function setView(key: string, next: View | undefined) {
    if (key === viewKey && next) viewport = { key, view: next };
  }
  function changeArea(id: string) {
    app.areaId = id;
    tileSel = null;
    before = false; showClipping = false;
  }

  async function findGrains(id: string) {
    const state = current();
    if (await findGrainsInArea(state, id)) state.screen = 'canvas';
  }

  // Tile frames in mosaic pixels: the solved placement if stitched, else the prior.
  const boxes = $derived.by(() => {
    if (!meta) return [];
    return meta.tiles.map((t, i) => {
      const p = placement?.tiles[i];
      if (p) return { i, x: p.x, y: p.y, w: p.w, h: p.h };
      const w = t.w || (meta.field_um?.[0] ?? 100) / umPerPx;
      const h = t.h || (meta.field_um?.[1] ?? 100) / umPerPx;
      return { i, x: t.pos_um[0] / umPerPx, y: t.pos_um[1] / umPerPx, w, h };
    });
  });
  const frame = $derived.by(() => {
    if (summary) return { w: summary.mosaic.w, h: summary.mosaic.h };
    if (!boxes.length) return { w: 1, h: 1 };
    return { w: Math.max(...boxes.map((b) => b.x + b.w)), h: Math.max(...boxes.map((b) => b.y + b.h)) };
  });

  displayToneTable(() => ({ core, tone, active: app.screen === 'area' }), l => { lut = l; }, e => { app.error = `Could not update tone: ${e instanceof Error ? e.message : String(e)}`; });

  function tileClick(p: CanvasPoint) {
    const b = [...boxes].reverse().find((q) => p.x >= q.x && p.x <= q.x + q.w && p.y >= q.y && p.y <= q.y + q.h);
    tileSel = b ? b.i : null;
  }

  const thumbnailURLs = new Set<string>();
  onDestroy(() => { for (const url of thumbnailURLs) URL.revokeObjectURL(url); });
  $effect(() => {
    const m = meta, idx = areaIdx;
    if (!m || idx < 0 || summary) return;
    let cancelled = false;
    const source = app.core;
    void (async () => {
      const core = await source;
      if (cancelled) return;
      await loadAreaThumbnails(m.tiles, index => core.tileThumb(idx, index, 240),
        index => !!thumbs[`${m.id}/${index}`], async (index, image) => {
          const blob = await new Promise<Blob | null>(resolve => rawToCanvas(image).toBlob(resolve, 'image/jpeg', 0.8));
          if (cancelled || !blob) return;
          const url = URL.createObjectURL(blob);
          thumbnailURLs.add(url);
          thumbs = { ...thumbs, [`${m.id}/${index}`]: url };
        }, () => cancelled);
    })();
    return () => { cancelled = true; };
  });

  $effect(() => {
    const id = app.areaId;
    app.pixelsVersion;
    if (!id || (published && !bundle) || !app.stitched[id]) {
      hist = null;
      return;
    }
    app.core.then((c) => c.histogram(id)).then((h) => (hist = h)).catch(() => (hist = null));
  });

  function override(i: number): TileOverride | undefined {
    return params?.photometric.overrides.find((o) => o.index === i);
  }
  function setOverride(i: number, patch: Partial<TileOverride>) {
    if (!params || !summary) return;
    const list = params.photometric.overrides.filter((o) => o.index !== i);
    const cur = override(i) ?? { index: i, gain: summary.photometric.gain[i], offset: summary.photometric.offset[i], no_background: false };
    list.push({ ...cur, ...patch });
    params.photometric.overrides = list;
  }
  function matchNeighbours(i: number) {
    if (!params) return;
    params.photometric.overrides = params.photometric.overrides.filter((o) => o.index !== i);
  }

  function residualColor(r: number, used: boolean) {
    if (!used) return 'var(--text-faint)';
    return r < 0.5 ? 'var(--ok)' : r < 1 ? 'var(--warning)' : 'var(--danger)';
  }
  const fmt = (v: number, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '–');
</script>

{#if meta && params && tone}
  <div class="area">
    <aside class="glass list">
      <h3>Areas</h3>
      {#if app.pkg && !published}
        <button class="primary wide" onclick={() => stitchAll()} disabled={!!app.busy} data-testid="stitch-all">Stitch all areas</button>
      {/if}
      <ul>
        {#each areas as a (a.id)}
          <li>
            <button class="arearow" aria-pressed={a.id === app.areaId} onclick={() => changeArea(a.id)} data-testid="area-{a.id}">
              <span class="nm">{a.name}{#if app.toneOutliers.has(a.id)} <span class="tone-marker" role="img" aria-label="Tone differs from the other images" title="Tone differs from the other images" data-testid="tone-diff-{a.id}">◦</span>{/if}{#if app.grains[a.id] === undefined} <span class="faint" title="no grains yet" aria-label="no grains yet">○</span>{/if}</span>
              <span class="faint mono">{a.id}</span>
              {#if !published}<span class="faint">{a.grid ? `${a.grid[0]}×${a.grid[1]}` : ''} · {a.tiles.length} tiles</span>{/if}
              {#if app.stitched[a.id]}<StatusChip tone="success" text={published ? 'published' : 'stitched'} />{/if}
            </button>
          </li>
        {/each}
      </ul>
      {#if app.pkg && !published}
      {#if app.pkg.navigation}<p class="faint small">Navigation image and stage calibration found.</p>{/if}
      <p class="faint small" data-testid="open-kind">
        {#if app.pkg.kind === 'area'}One area folder; scale and stage positions from its sidecars.
        {:else if app.pkg.kind === 'loose'}Loose images{app.project?.package.loose ? `, ${scaleText(app.project.package.loose)}` : ''}. <button class="link" onclick={changeScale} disabled={!!app.busy}>Change…</button>
        {:else}Package ({app.pkg.reader}).{/if}
      </p>
      {/if}
      {#if published}<p class="faint small">Published image from the database. Stitching and shading correction need the raw package.</p>{/if}
    </aside>

    <section class="glass preview">
      <div>
      <div class="head">
        <h2>{meta.name} <span class="muted mono">{meta.id}</span></h2>
        <div class="actions">
          {#if !published}<label class="check"><input type="checkbox" bind:checked={showTiles} /> tiles</label>
          <label class="check"><input type="checkbox" bind:checked={showResiduals} /> residuals</label>
          <button class="primary" onclick={() => stitch(meta.id)} disabled={!!app.busy} data-testid="stitch">{summary ? 'Re-stitch' : 'Stitch'}</button>{/if}
          <button onclick={() => (app.screen = 'canvas')} disabled={!summary} data-testid="to-canvas">Open canvas</button>
          {#if summary && !areaGrains.length && !app.readOnly && (!app.remote || bundle)}
            <button onclick={() => findGrains(meta.id)} disabled={!!app.busy} data-testid="area-find-grains">Find grains</button>
          {/if}
        </div>
      </div>
      <LightingNotice area={meta.id} />
      </div>
      <div class="grid" data-testid="area-view" data-live={app.liveBusy[meta.id] ? 'busy' : 'idle'}>
        {#if tiles}
            <Viewer bind:this={viewer} bind:view={() => view, next => setView(viewKey, next)} core={tiles} sceneKey={viewKey} areaId={meta.id} mosaic={summary?.mosaic ?? null} extent={frame} lut={imageLut} {showClipping} onrenderer={v=>gpu=v} {imageEdits} umPerPx={viewScale} version={app.pixelsVersion}
              preview={app.preview[meta.id] ?? null} onlevel={(l) => (app.drawLevel = l)} onclick={tileClick}>
              {#snippet overlay(v)}
                {#each boxes as b (b.i)}
                  {@const failed = placement?.tiles[b.i]?.failed ?? summary?.failed_tiles?.includes(b.i) ?? false}
                  <g class="tile" class:sel={tileSel === b.i} class:failed>
                    {#if failed}<title>tile {b.i}: blank capture, left out</title>{/if}
                    {#if !summary && thumbs[`${meta.id}/${b.i}`]}
                      <image href={thumbs[`${meta.id}/${b.i}`]} x={b.x} y={b.y} width={b.w} height={b.h} opacity="0.92" />
                    {/if}
                    {#if showTiles || !summary || failed}<rect x={b.x} y={b.y} width={b.w} height={b.h} fill="none" />{/if}
                    {#if showTiles || !summary}<text x={b.x + 8 / v.zoom} y={b.y + 18 / v.zoom} font-size={13 / v.zoom}>{b.i}</text>{/if}
                  </g>
                {/each}
                {#if showResiduals && placement}
                  {#each placement.pairs as p, k (k)}
                    {@const A = boxes[p.a]}
                    {@const B = boxes[p.b]}
                    <line x1={A.x + A.w / 2} y1={A.y + A.h / 2} x2={B.x + B.w / 2} y2={B.y + B.h / 2} stroke={residualColor(p.residual, p.used)} stroke-width="3" stroke-dasharray={p.used ? '' : '8 6'} opacity="0.9">
                      <title>{p.a}–{p.b}: {p.used ? `residual ${fmt(p.residual)} px, PSR ${fmt(p.psr, 0)}` : `prior (PSR ${fmt(p.psr, 0)})`}</title>
                    </line>
                  {/each}
                {/if}
              {/snippet}
            </Viewer>
        {/if}
        {#if app.liveBusy[meta.id] || app.rendering}<span class="rendering" role="status" data-testid="area-tuning-busy"><StatusChip text="Updating image…" /></span>{/if}
        {#if tiles}
          <EditorMountInset current={meta.id} {tiles} lut={imageLut} {view} frame={summary ? undefined : { ...frame, um_per_px: viewScale }}
            allAreasClickable currentPictureOnly={!!remoteTiles} onarea={changeArea} />
        {/if}
        <div class="viewbtns glass" data-ui data-mount-inset-bottom>
          <button class="icon" title="Zoom in" aria-label="Zoom in" onclick={() => viewer?.zoomBy(1.5)}>+</button>
          <button class="icon" title="Zoom out" aria-label="Zoom out" onclick={() => viewer?.zoomBy(1 / 1.5)}>−</button>
          <button class="icon" title="Fit (double-click)" aria-label="Fit" onclick={() => viewer?.fitAll()}>Fit</button>
        </div>
      </div>
      {#if summary}
        <div class="stats">
          <span>Mosaic <b class="num">{summary.mosaic.w}×{summary.mosaic.h}</b> px · <b class="num">{fmt((summary.mosaic.w * summary.mosaic.um_per_px) / 1000)}×{fmt((summary.mosaic.h * summary.mosaic.um_per_px) / 1000)}</b> mm</span>
          {#if !published}<span>Pairs <b class="num">{placement?.pairs.filter((p) => p.used).length}/{placement?.pairs.length}</b> measured</span>
          <span>Residual RMS <b class="num" data-testid="rms">{fmt(placement?.rms_residual ?? 0)}</b> px, max <b class="num">{fmt(placement?.max_residual ?? 0)}</b> px</span>
          <span>Overlap RMS <b class="num">{fmt(summary.photometric.overlap_rms_before * 255, 1)} → {fmt(summary.photometric.overlap_rms_after * 255, 1)}</b> grey levels</span>
          <div class="faint small" data-testid="area-correction-status">{summary.photometric.fallback ?? (applied?.params.photometric.grain_guard ? 'Lighting correction verified.' : 'Saved lighting settings.')}</div>
          {/if}<span class="faint timings" title={summary.timings.map(([n, t]) => `${n} ${Math.round(t)} ms`).join(' · ')}>{summary.timings.map(([n, t]) => `${n} ${Math.round(t)} ms`).join(' · ')}</span>
        </div>
      {/if}
    </section>

    <aside class="glass side">
      {#if published && !bundle}<p class="faint small">Load the published image to edit tone; correction needs the raw package.</p>{/if}
      {#if !summary}<p class="faint small">Stitch this area to tune its image.</p>{/if}
      <fieldset disabled={published && !bundle} aria-label="Image controls">
      <section>
        <h3>Tone</h3>
        <fieldset disabled={!summary} aria-label="Display tone">
        <ProjectToneNotice area={meta.id} />
        <ToneControls {tone} bins={hist} lut={imageLut} bind:more={app.layout.toneMore} bind:before bind:showClipping {gpu} autoDisabled={!summary||!!app.busy} auto={()=>autoTone(meta.id)} reset={()=>resetTone(meta.id)} onstart={()=>app.checkpoint()} onend={(carry=true)=>app.rememberTone(meta.id,carry)} />
        </fieldset>
      </section>

      <section>
        <h3>Per-grain tone</h3>
        <GrainToneControls {tone} grains={areaGrains} disabled={!summary || !!app.busy || app.readOnly}
          canFind={!!summary && !app.readOnly && (!published || bundle)}
          onstart={() => app.checkpoint()} onchange={() => app.rememberTone(meta.id, false)}
          onfind={() => findGrainsInArea(current(), meta.id, areaGrains.length > 0)} />
      </section>

      <section>
        <h3>Correction</h3>
        {#if !app.pkg}<p class="faint small" data-testid="raw-tuning-reason">Lighting and blending need the raw package.</p>{/if}
        <fieldset disabled={!app.pkg || !summary} aria-label="Raw image processing">
        <label class="field">Gain / offset
          <select bind:value={params.photometric.model} data-testid="gain-model">
            <option value="affine">gain and offset (SE, CL)</option>
            <option value="gain">gain only (photocraft)</option>
            <option value="none">none</option>
          </select>
        </label>
        <label class="check"><input type="checkbox" bind:checked={params.photometric.background} data-testid="background" /> background leveling</label>
        <label class="check"><input type="checkbox" bind:checked={params.photometric.background_params.edge_steps} disabled={!params.photometric.background} data-testid="edge-steps" /> remove beam-exposure steps</label>
        {#if !params.photometric.background}<p class="faint small">Enable background leveling to correct exposure bands.</p>{/if}
        <label class="field">Blending
          <select bind:value={params.blend.mode} data-testid="blend-mode">
            <option value="multiband">seams + multiband</option>
            <option value="feather">feather (fast preview)</option>
          </select>
        </label>
        </fieldset>
        <h3>Stitching {#if stitchChanged}<span class="faint" data-testid="stitch-pending">(Re-stitch to apply)</span>{/if}</h3>
        <label class="field">Min. peak-to-sidelobe <input type="number" step="0.5" disabled={!app.pkg} bind:value={params.stitch.min_psr} onchange={() => app.persist()} /></label>
      </section>

      {#if !published}<section>
        <h3>Tile {tileSel ?? '–'}</h3>
        {#if tileSel !== null}
          {@const t = meta.tiles[tileSel]}
          {@const o = override(tileSel)}
          <table class="data kv">
            <tbody>
              <tr><td>file</td><td class="mono">{t.file.split('/').pop()}</td></tr>
              <tr><td>stage</td><td class="num">{t.stage_nm ? `${(t.stage_nm[0] / 1e6).toFixed(4)}, ${(t.stage_nm[1] / 1e6).toFixed(4)} mm` : '–'}</td></tr>
              <tr><td>pixel</td><td class="num">{t.pixel_size_nm} nm</td></tr>
              {#if placement}<tr><td>drift</td><td class="num">{fmt(placement.tiles[tileSel].drift[0], 1)}, {fmt(placement.tiles[tileSel].drift[1], 1)} px</td></tr>{/if}
              {#if summary}<tr><td>auto gain / offset</td><td class="num">{fmt(summary.photometric.auto_gain[tileSel], 3)} / {fmt(summary.photometric.auto_offset[tileSel], 3)}</td></tr>{/if}
            </tbody>
          </table>
          {#if summary}
            <label class="field">Gain {fmt(o?.gain ?? summary.photometric.gain[tileSel], 3)}
              <input data-testid="tile-gain" type="range" min="0.5" max="1.5" step="0.005" value={o?.gain ?? summary.photometric.gain[tileSel]} oninput={(e) => setOverride(tileSel!, { gain: +e.currentTarget.value })} /></label>
            <label class="field">Offset {fmt(o?.offset ?? summary.photometric.offset[tileSel], 3)}
              <input data-testid="tile-offset" type="range" min="-0.2" max="0.2" step="0.002" value={o?.offset ?? summary.photometric.offset[tileSel]} oninput={(e) => setOverride(tileSel!, { offset: +e.currentTarget.value })} /></label>
            <div class="row3">
              <button onclick={() => matchNeighbours(tileSel!)} disabled={!o}>Match neighbours</button>
            </div>
          {/if}
          <details>
            <summary class="muted">All metadata ({Object.keys(t.meta).length})</summary>
            <table class="data kv"><tbody>{#each Object.entries(t.meta) as [k, v] (k)}<tr><td>{k}</td><td class="mono">{v}</td></tr>{/each}</tbody></table>
          </details>
        {:else}
          <p class="muted small">Click a tile in the view for its metadata and manual gain and offset.</p>
          <details>
            <summary class="muted">Area metadata ({Object.keys(meta.meta).length})</summary>
            <table class="data kv"><tbody>{#each Object.entries(meta.meta) as [k, v] (k)}<tr><td>{k}</td><td class="mono">{v}</td></tr>{/each}</tbody></table>
          </details>
        {/if}
      </section>
      {/if}<section>
        <button onclick={() => exportPng(meta.id)} disabled={!summary}>Export mosaic PNG</button>
      </section>
      </fieldset>
    </aside>
  </div>
{/if}

<style>
  .tone-marker { color:var(--text-muted);font-size:0.85em; }
  fieldset { border:0; margin:0; padding:0; min-width:0; display:grid; gap:var(--space-2); }
  .area {
    display: grid;
    grid-template-columns: 15rem minmax(0, 1fr) 20rem;
    gap: var(--space-2);
    height: 100%;
    padding: 0 var(--space-2) var(--space-2);
  }
  aside,
  .preview {
    min-height: 0;
    overflow: auto;
    padding: var(--space-3);
  }
  ul {
    list-style: none;
    padding: 0;
    margin: var(--space-2) 0;
    display: grid;
    gap: var(--space-1);
  }
  .arearow {
    width: 100%;
    display: grid;
    text-align: left;
    gap: 0;
  }
  .nm {
    font-weight: 600;
  }
  .wide {
    width: 100%;
  }
  .preview {
    display: grid;
    grid-template-rows: auto 1fr auto;
    gap: var(--space-2);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
  }
  .head h2 { min-width: 0; overflow-wrap: anywhere; }
  .actions {
    margin-left: auto;
    display: flex;
    min-width: 0;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: center;
  }
  .grid {
    position: relative;
    min-height: 0;
    overflow: hidden;
    border-radius: var(--radius-sm);
    background: var(--image-bg);
  }
  .grid :global(.tile rect) {
    stroke: var(--ov-outline);
    stroke-width: 1.5;
    opacity: 0.7;
  }
  .grid :global(.tile.sel rect) {
    stroke: var(--ov-number);
    stroke-width: 2.5;
    opacity: 1;
  }
  .grid :global(.tile.failed rect) {
    stroke: var(--warning);
    stroke-width: 2.5;
    opacity: 1;
  }
  .grid :global(.tile text) {
    fill: var(--ov-number);
    font-family: var(--font-mono);
  }
  .viewbtns {
    position: absolute;
    right: var(--space-2);
    bottom: var(--space-2);
    display: flex;
    gap: var(--space-1);
    padding: var(--space-1);
    border-radius: var(--radius-sm);
  }
  .rendering {
    --glass: var(--glass-on-image);
    position: absolute;
    left: var(--space-2);
    top: var(--space-2);
  }
  /* Measured values wrap between complete values, so no number is cut off; each row keeps room
     for two lines, so the view keeps its size when the numbers change. The timings line (full
     text in its title) stays on one line. */
  .stats {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(16rem, 100%), 1fr));
    grid-auto-rows: minmax(2.6em, auto);
    gap: var(--space-1) var(--space-4);
    font-size: 0.85rem;
    line-height: 1.3;
  }
  .stats .num { white-space: nowrap; }
  .stats > .timings {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .side section {
    display: grid;
    gap: var(--space-2);
    padding-bottom: var(--space-3);
    margin-bottom: var(--space-3);
    border-bottom: 1px solid var(--hairline);
  }
  .row3 {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--space-2);
    align-items: end;
  }
  .kv td:first-child {
    color: var(--text-muted);
    white-space: nowrap;
  }
  .kv td {
    word-break: break-all;
  }
  .small {
    font-size: 0.8rem;
  }
  .link {
    padding: 0;
    border: none;
    background: none;
    color: var(--accent);
    font-size: inherit;
  }
</style>

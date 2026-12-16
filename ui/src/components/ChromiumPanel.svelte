<script lang="ts">
  // Chromium laser: register the whole mount from two or three reference grains (or spots)
  // and save every spot as a .lase file built from the lab's own Chromium file. Kept per
  // project on this computer (the laser PC); nothing here changes the project.
  import { app } from '../lib/store.svelte';
  import type { Grain, Spot } from '../lib/core/types';
  import { grainNumber } from '../lib/grain-lineage';
  import { stageOf } from '../lib/spots';
  import { spotDiameter } from '../lib/spot-size';
  import { download } from '../lib/files';
  import { suggestReferenceTips } from '../lib/reference-tips';
  import type { RefMark } from '../lib/chromium';
  import { decodeCp1252, encodeCp1252, laserSpots, parseLase, register, writeLase, RESIDUAL_WARN_UM, SCALE_WARN, type ChromiumRef, type ChromiumState, type LaseFile, type RefRow } from '../lib/chromium';

  let { areaId, selectedSpots, selectedGrains, marks = $bindable([]), ongoto }: {
    areaId: string; selectedSpots: string[]; selectedGrains: string[];
    /** Reference points for the canvas to mark. */
    marks?: RefMark[];
    ongoto: (area_id: string, x: number, y: number) => void;
  } = $props();

  const FLIP_KEY = 'grainatlas.chromium.flipX';
  const key = $derived(`grainatlas.chromium.${app.project?.uuid ?? 'none'}`);
  let refs = $state<ChromiumRef[]>([]);
  let matches = $state<number[]>([]);
  let fileName = $state('');
  let file = $state<LaseFile | null>(null);
  let flipX = $state(localStorage.getItem(FLIP_KEY) === '1');
  let scope = $state<'mount' | 'area' | 'selected'>('mount');
  let setSize = $state(true);
  let problem = $state<string | null>(null);
  let done = $state<string | null>(null);
  let input: HTMLInputElement;
  let loadedKey = '';

  $effect(() => {
    if (key === loadedKey) return;
    loadedKey = key;
    problem = done = null;
    try {
      const s = JSON.parse(localStorage.getItem(key) ?? 'null') as ChromiumState | null;
      refs = s?.refs ?? [];
      matches = s?.matches ?? [];
      fileName = s?.fileName ?? '';
      file = s?.fileText ? parseLase(s.fileText) : null;
    } catch { refs = []; matches = []; fileName = ''; file = null; }
  });
  function save() {
    const s: ChromiumState = { refs: $state.snapshot(refs), matches: $state.snapshot(matches), fileName, fileText: file?.text ?? '' };
    try { localStorage.setItem(key, JSON.stringify(s)); } catch { /* storage full: the session still works */ }
  }
  function setFlip(v: boolean) {
    flipX = v;
    localStorage.setItem(FLIP_KEY, v ? '1' : '0');
  }

  const areas = $derived(app.project?.areas ?? []);
  const areaName = (id: string) => { const a = areas.find((x) => x.id === id); return a?.sample || a?.name || id; };
  /** SEM stage µm of a mosaic point. */
  function semOf(area_id: string, x: number, y: number): [number, number] | null {
    const s = stageOf(areas.find((a) => a.id === area_id) ?? null, x, y);
    return s ? [s[0] / 1000, s[1] / 1000] : null;
  }
  /** Where a reference sits in its area's mosaic µm. */
  function refPoint(r: ChromiumRef): [number, number] | null {
    if (r.kind === 'tip') return r.x_um != null && r.y_um != null ? [r.x_um, r.y_um] : null;
    if (r.kind === 'spot') { const s = app.spots.find((q) => q.id === r.id); return s ? [s.x_um, s.y_um] : null; }
    const g = app.grains[r.area_id]?.find((q) => q.id === r.id);
    return g ? [g.centroid_um[0], g.centroid_um[1]] : null;
  }
  function refSem(r: ChromiumRef): [number, number] | null {
    if (r.kind === 'tip') return r.x_um != null && r.y_um != null ? semOf(r.area_id, r.x_um, r.y_um) : null;
    if (r.kind === 'spot') {
      const s = app.spots.find((q) => q.id === r.id);
      return s ? semOf(s.area_id, s.x_um, s.y_um) : null;
    }
    const g = app.grains[r.area_id]?.find((q) => q.id === r.id);
    return g ? semOf(r.area_id, g.centroid_um[0], g.centroid_um[1]) : null;
  }
  const rows = $derived<RefRow[]>(refs.map((ref, i) => ({ ref, sem: refSem(ref), scan: file?.scans[matches[i] ?? -1] ?? null, predicted: null, miss: null })));
  const reg = $derived(register(rows, flipX));
  const fit = $derived(reg.fit);
  const scaleOff = $derived(fit ? Math.abs(fit.scale - 1) > SCALE_WARN : false);
  const missOff = $derived(reg.rows.some((r) => (r.miss ?? 0) > RESIDUAL_WARN_UM));

  function addGrain() {
    const here = app.grains[areaId] ?? [];
    for (const id of selectedGrains) {
      const g = here.find((q: Grain) => q.id === id);
      if (g && !refs.some((r) => r.id === g.id)) { refs.push({ kind: 'grain', id: g.id, area_id: areaId, label: `${areaName(areaId)} grain ${grainNumber(g)}` }); matches.push(-1); }
    }
    autoMatch();
  }
  function addSpot() {
    for (const id of selectedSpots) {
      const s = app.spots.find((q: Spot) => q.id === id);
      if (s && !refs.some((r) => r.id === s.id)) { refs.push({ kind: 'spot', id: s.id, area_id: s.area_id, label: `spot ${s.name}` }); matches.push(-1); }
    }
    autoMatch();
  }
  $effect(() => {
    marks = refs.flatMap((r, i) => { const p = refPoint(r); return p ? [{ area_id: r.area_id, x: p[0], y: p[1], label: `R${i + 1}` }] : []; });
  });
  let suggestNote = $state<string | null>(null);
  /** Sharp, isolated grain tips near the four corners of the mount replace the references. */
  function suggest() {
    problem = done = null;
    const sign = (id: string) => areas.find((a) => a.id === id)?.stage_sign ?? [1, 1];
    const toMount = (id: string, x: number, y: number): [number, number] | null => {
      const s = semOf(id, x, y), k = sign(id);
      return s ? [s[0] * k[0], s[1] * k[1]] : null;
    };
    const all = Object.entries(app.grains).flatMap(([area_id, gs]) => (gs ?? []).map((grain: Grain) => ({ area_id, grain })));
    const tips = suggestReferenceTips(all, toMount);
    if (!tips.length) { suggestNote = null; problem = 'No grain has a sharp tip clear of its neighbours. Find grains first, or add references by hand.'; return; }
    refs = tips.map((t) => ({ kind: 'tip', id: `${t.grain.id}:tip`, area_id: t.area_id, x_um: t.x, y_um: t.y, label: `${t.corner}: ${areaName(t.area_id)} grain ${grainNumber(t.grain)} tip` }));
    matches = refs.map(() => -1);
    autoMatch();
    suggestNote = `${tips.length} tips, sharpest ${Math.round(Math.min(...tips.map((t) => t.angle_deg)))}°, each at least ${Math.round(Math.min(...tips.map((t) => t.clear_um)))} µm from other grains.`;
  }
  function remove(i: number) {
    refs.splice(i, 1); matches.splice(i, 1);
    save();
  }
  /** Unmatched references take the file's spots in order, skipping spots already used. */
  function autoMatch() {
    if (file) {
      const used = new Set(matches.filter((m) => m >= 0));
      let next = 0;
      matches = refs.map((_, i) => {
        if ((matches[i] ?? -1) >= 0 && matches[i] < file!.scans.length) return matches[i];
        while (used.has(next)) next++;
        if (next >= file!.scans.length) return -1;
        used.add(next);
        return next++;
      });
    }
    save();
  }
  async function load(f: File) {
    problem = done = null;
    try {
      const parsed = parseLase(decodeCp1252(new Uint8Array(await f.arrayBuffer())));
      if (!parsed.scans.length) throw new Error('This file has no spots. In Chromium, put a spot on each reference grain and save again.');
      file = parsed;
      fileName = f.name;
      matches = refs.map(() => -1);
      autoMatch();
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
  }
  function setMatch(i: number, v: string) {
    matches[i] = Number(v);
    save();
  }

  const scoped = $derived.by(() => {
    const all = app.spots as Spot[];
    if (scope === 'area') return all.filter((s) => s.area_id === areaId);
    if (scope === 'selected') return all.filter((s) => selectedSpots.includes(s.id));
    return all;
  });
  const plan = $derived(laserSpots(scoped.map((s) => ({ name: s.name, kind: s.kind, sem: semOf(s.area_id, s.x_um, s.y_um), diameter_um: spotDiameter(s) })), reg));

  function exportLase() {
    problem = done = null;
    if (!file || !fit) return;
    try {
      const text = writeLase(file, plan.rows, setSize);
      const name = `${app.project?.package.name ?? 'grainatlas'}_chromium.lase`;
      download(encodeCp1252(text), name, 'application/octet-stream');
      const left = [plan.lines && `${plan.lines} lines or rasters`, plan.noStage && `${plan.noStage} without SEM stage positions`].filter(Boolean).join(' and ');
      done = `Saved ${plan.rows.length} spots to ${name}${left ? `; left out ${left}` : ''}. In Chromium, open it with File, Open.`;
    } catch (e) {
      problem = e instanceof Error ? e.message : String(e);
    }
  }
  const fmt = (v: number) => v.toFixed(2);
</script>

<div class="chromium" data-testid="chromium-panel">
  <p class="faint small">Suggest references marks four sharp grain tips near the corners of the mount (R1 to R4). In Chromium put a spot on each tip, in that order, save the .lase file and load it here. Two are enough to fit; the others check it.</p>
  <div class="row">
    <button class="primary" onclick={suggest} data-testid="chromium-suggest">Suggest references</button>
  </div>
  {#if suggestNote}<p class="faint small" data-testid="chromium-suggest-note">{suggestNote}</p>{/if}
  <table class="data refs">
    <thead><tr><th>Reference</th><th>Chromium spot</th><th>Laser x, y µm</th><th title="How far the reading is from the fit">Miss</th><th></th></tr></thead>
    <tbody>
      {#each reg.rows as r, i (r.ref.id)}
        <tr data-testid="chromium-ref">
          <td><button class="link" onclick={() => { const p = refPoint(r.ref); if (p) ongoto(r.ref.area_id, p[0], p[1]); }} title="Show on the canvas" data-testid="chromium-goto"><b>R{i + 1}</b></button> {r.ref.label}{#if !r.sem}<div class="bad small">No SEM stage position</div>{/if}</td>
          <td>
            <select value={String(matches[i] ?? -1)} onchange={(e) => setMatch(i, e.currentTarget.value)} disabled={!file} aria-label="Chromium spot for reference {i + 1}">
              <option value="-1">–</option>
              {#each file?.scans ?? [] as s, j (j)}<option value={String(j)}>{s.name}</option>{/each}
            </select>
          </td>
          <td class="num">
            {#if r.scan}{fmt(r.scan.x)}, {fmt(r.scan.y)}
            {:else if r.predicted}<span class="faint" title="Predicted from the other references: drive here">→ {fmt(r.predicted[0])}, {fmt(r.predicted[1])}</span>
            {:else}–{/if}
          </td>
          <td class="num" class:bad={(r.miss ?? 0) > RESIDUAL_WARN_UM}>{r.miss == null ? '–' : `${r.miss.toFixed(1)} µm`}</td>
          <td><button class="icon" onclick={() => remove(i)} aria-label="Remove reference {i + 1}" title="Remove reference {i + 1}">✕</button></td>
        </tr>
      {:else}
        <tr><td colspan="5" class="muted">No references yet. Suggest references, or select a grain on the canvas and Add selected grain.</td></tr>
      {/each}
    </tbody>
  </table>
  <div class="row">
    <button onclick={addGrain} disabled={!selectedGrains.length} data-testid="chromium-add-grain" title="The centre of each selected grain">Add selected grain</button>
    <button onclick={addSpot} disabled={!selectedSpots.length} data-testid="chromium-add-spot">Add selected spot</button>
    <button onclick={() => input.click()} data-testid="chromium-load">{file ? 'Load another .lase…' : 'Load Chromium .lase…'}</button>
    <input bind:this={input} type="file" accept=".lase" hidden data-testid="chromium-input" onchange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void load(f); e.currentTarget.value = ''; }} />
  </div>
  {#if file}<p class="faint small" data-testid="chromium-file">{fileName}: {file.scans.length} {file.scans.length === 1 ? 'spot' : 'spots'}{file.system ? `, ${file.system}` : ''}. Its laser and gas settings are used for the export.</p>{/if}

  {#if fit}
    <div class="fit" class:warn={scaleOff || missOff} data-testid="chromium-fit">
      <div>Rotation <b class="num">{fit.rotation_deg.toFixed(2)}°</b> · scale <b class="num">{fit.scale.toFixed(4)}</b> · {reg.used} references{#if reg.used === 2}; add a third to check{/if}</div>
      {#if scaleOff}<div class="warntext" data-testid="chromium-scale-warn">The scale should be close to 1.0000. A reference is probably on the wrong grain or off its centre, or the Chromium spots are in a different order.</div>{/if}
      {#if missOff}<div class="warntext">A reference misses by more than {RESIDUAL_WARN_UM} µm. Check that reading.</div>{/if}
      {#if reg.focusLabel}<div class="faint small">{reg.focusLabel}</div>{/if}
    </div>
  {/if}
  <label class="check"><input type="checkbox" checked={flipX} onchange={(e) => setFlip(e.currentTarget.checked)} data-testid="chromium-flip" /> Mirror x (set once for this laser and SEM)</label>
  {#if reg.suggestFlip}<p class="warntext small" data-testid="chromium-flip-hint">The references fit much better with Mirror x {flipX ? 'off' : 'on'}. <button onclick={() => setFlip(!flipX)}>Switch</button></p>{/if}

  <div class="two">
    <label class="field">Spots
      <select bind:value={scope} data-testid="chromium-scope">
        <option value="mount">all spots on the mount</option>
        <option value="area">spots in this area</option>
        <option value="selected">selected spots</option>
      </select>
    </label>
    <label class="check"><input type="checkbox" bind:checked={setSize} /> Spot size from grainatlas</label>
  </div>
  <button class="primary" onclick={exportLase} disabled={!fit || !file || !plan.rows.length} data-testid="chromium-export"
    title={!file ? 'Load a Chromium .lase file first' : !fit ? 'Read at least two references' : ''}>Save .lase for Chromium ({plan.rows.length})</button>
  {#if problem}<p class="warntext small" data-testid="chromium-problem">{problem}</p>{/if}
  {#if done}<p class="small" role="status" data-testid="chromium-done">{done}</p>{/if}
</div>

<style>
  .chromium { display: grid; gap: var(--space-2); }
  .small { font-size: 0.8rem; margin: 0; }
  .row { display: flex; gap: var(--space-2); flex-wrap: wrap; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-2); align-items: end; }
  .refs select { width: 100%; min-width: 0; }
  .refs td { overflow-wrap: anywhere; }
  .link { background: none; border: 0; padding: 0; color: var(--accent); cursor: pointer; font: inherit; }
  .bad { color: var(--danger); font-weight: 600; }
  .fit { font-size: 0.85rem; padding: var(--space-2); border: 1px solid var(--hairline); border-radius: 6px; }
  .fit.warn { border-color: var(--danger); }
  .warntext { color: var(--danger); margin-top: var(--space-1); }
</style>

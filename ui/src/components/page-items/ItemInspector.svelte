<!-- Right-hand inspector for selected print page items. Shows only controls that apply to the selection. -->
<script lang="ts">
  import SegmentedControl from '../../lib/ui/SegmentedControl.svelte';
  import StatusChip from '../../lib/ui/StatusChip.svelte';
  import './look.css';
  import { humanizeItem, KIND_LABELS, isRotatable } from '../../lib/page-items/presentation';
  import type {
    FontId,
    InspectorSelection,
    ItemInspectorProps,
    Scope,
    TextStyle,
  } from './props';

  let {
    selection,
    scope,
    disabled = false,
    note,
    hiddenItems,
    onscope,
    onchange,
    onaction,
    onrestore,
    onadd,
    oncanvas,
  }: ItemInspectorProps = $props();

  const PT_PER_MM = 72 / 25.4;
  const MM_PER_PT = 25.4 / 72;
  const MIN_PT = 4;
  const MAX_PT = 144;

  const SCOPE_OPTIONS = [
    { value: 'all', label: 'All sheets', title: 'Apply edits to every sheet that shares this item' },
    { value: 'sheet', label: 'This sheet', title: 'Apply edits only to the current sheet' },
  ];

  const FONTS: readonly { id: FontId; label: string }[] = [
    { id: 'plex-sans', label: 'GrainAtlas Sans' },
    { id: 'plex-condensed', label: 'GrainAtlas Condensed' },
    { id: 'plex-serif', label: 'GrainAtlas Serif' },
    { id: 'plex-mono', label: 'GrainAtlas Mono' },
    { id: 'dejavu', label: 'DejaVu Sans' },
  ];

  const PRINT_COLORS: readonly { hex: string; name: string }[] = [
    { hex: '#181818', name: 'Black' },
    { hex: '#4a5568', name: 'Dark grey' },
    { hex: '#718096', name: 'Mid grey' },
    { hex: '#ffffff', name: 'White' },
    { hex: '#1d4ed8', name: 'Print blue' },
    { hex: '#0f766e', name: 'Deep teal' },
    { hex: '#b45309', name: 'Ochre' },
    { hex: '#b91c1c', name: 'Print red' },
  ];

  const BAR_LENGTHS_UM = [20, 50, 100, 200, 500, 1000] as const;

  const ALIGNS: readonly { id: TextStyle['align']; label: string }[] = [
    { id: 'left', label: 'Align left' },
    { id: 'center', label: 'Align centre' },
    { id: 'right', label: 'Align right' },
  ];

  function formatNum(value: number, decimals: number): string {
    if (!Number.isFinite(value)) return '0';
    return String(Number(value.toFixed(decimals)));
  }

  function normalizeHex(raw: string): string | null {
    const clean = raw.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(clean)) return clean;
    if (/^#[0-9a-f]{3}$/.test(clean)) {
      return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
    }
    return null;
  }

  function isTrueScale(item: InspectorSelection): boolean {
    return Boolean(
      item.true_scale ||
        item.kind === 'scalebar' ||
        item.kind === 'spotkey' ||
        item.kind === 'spotdot',
    );
  }

  const count = $derived(selection.length);
  const single = $derived(count === 1 ? selection[0] : null);
  const multi = $derived(count > 1);

  const heading = $derived.by(() => {
    if (single) return humanizeItem(single);
    if (multi) return `${count} items selected`;
    return 'Page items';
  });

  const kindTag = $derived.by(() => {
    if (!single) return '';
    const kindLabel = KIND_LABELS[single.kind] ?? single.kind;
    return kindLabel.toLowerCase() === heading.toLowerCase() ? '' : kindLabel;
  });

  const allMarks = $derived(count > 0 && selection.every((item) => item.kind === 'marks'));
  const hasMarks = $derived(selection.some((item) => item.kind === 'marks'));
  const hasSpotMarker = $derived(selection.some(item => item.id.startsWith('spotmarker.')));
  const dependentTyped = $derived(selection.some(item => item.typedSheet));
  const anyTrueScale = $derived(selection.some(isTrueScale));
  const isScaleBar = $derived(single?.kind === 'scalebar');
  const isGroup = $derived(single?.kind === 'group');
  const anyGroup = $derived(selection.some((item) => item.kind === 'group'));
  const anyEdited = $derived(selection.some((item) => item.edited === true));
  const canResetItem = $derived(count > 0 && !selection.every((item) => item.edited === false));
  const anyHidden = $derived(selection.some((item) => item.hidden));
  const overlapCount = $derived(
    selection.reduce((total, item) => total + (item.overlaps?.length ?? 0), 0),
  );

  const canMove = $derived(count > 0 && !hasMarks && !hasSpotMarker);
  const canResize = $derived(count > 0 && !hasMarks && !hasSpotMarker && !anyTrueScale);
  const canRotate = $derived(Boolean(single && isRotatable(single.kind) && !isTrueScale(single)));
  const canDuplicate = $derived(
    count > 0 &&
      selection.every(
        (item) => item.added && (item.kind === 'text' || item.kind === 'line' || item.kind === 'rect' || item.kind === 'group'),
      ),
  );

  const allHaveTextStyle = $derived(count > 0 && selection.every((item) => Boolean(item.style)));
  const baseStyle = $derived<TextStyle | null>(allHaveTextStyle ? (selection[0].style ?? null) : null);
  const mixedFont = $derived(allHaveTextStyle && selection.some((item) => item.style!.font !== baseStyle!.font));
  const mixedSize = $derived(allHaveTextStyle && selection.some((item) => Math.abs(item.style!.size_mm - baseStyle!.size_mm) > 1e-3));
  const mixedLine = $derived(allHaveTextStyle && selection.some((item) => Math.abs(item.style!.line_height - baseStyle!.line_height) > 1e-3));
  const mixedBold = $derived(allHaveTextStyle && selection.some((item) => item.style!.bold !== baseStyle!.bold));
  const mixedItalic = $derived(allHaveTextStyle && selection.some((item) => item.style!.italic !== baseStyle!.italic));
  const mixedUnderline = $derived(allHaveTextStyle && selection.some((item) => item.style!.underline !== baseStyle!.underline));
  const mixedAlign = $derived(allHaveTextStyle && selection.some((item) => item.style!.align !== baseStyle!.align));
  const mixedColor = $derived(
    allHaveTextStyle &&
      selection.some(
        (item) => (normalizeHex(item.style!.color) ?? item.style!.color) !== (normalizeHex(baseStyle!.color) ?? baseStyle!.color),
      ),
  );
  const showLineSpacing = $derived(
    allHaveTextStyle &&
      selection.every((item) => item.kind === 'text' || item.kind === 'grainlabel'),
  );
  const showStroke = $derived(
    Boolean(single && (single.kind === 'line' || single.kind === 'rect' || single.kind === 'marks')),
  );
  const showFill = $derived(Boolean(single && single.kind === 'rect'));
  const showUseLive = $derived(
    Boolean(single && single.typed && !single.added),
  );

  const trueScaleNote = $derived.by(() => {
    if (!anyTrueScale) return '';
    if (single?.kind === 'scalebar') {
      return 'Stays at exact print scale. Pick a round length instead of stretching.';
    }
    if (single?.kind === 'spotkey') {
      return 'Spot circles stay at exact print scale and cannot be stretched.';
    }
    if (single?.kind === 'spotdot') {
      return 'Spot circle stays at exact print scale and cannot be stretched.';
    }
    return 'True-scale items stay at exact print scale and cannot be stretched.';
  });

  const bounds = $derived.by(() => {
    if (count === 0) return { x: 0, y: 0, w: 0, h: 0 };
    if (single) return { x: single.x, y: single.y, w: single.w, h: single.h };
    const minX = Math.min(...selection.map((s) => s.x));
    const minY = Math.min(...selection.map((s) => s.y));
    const maxX = Math.max(...selection.map((s) => s.x + s.w));
    const maxY = Math.max(...selection.map((s) => s.y + s.h));
    return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  });

  const currentRotation = $derived(single?.rotation ?? 0);
  const currentPt = $derived(baseStyle ? baseStyle.size_mm * PT_PER_MM : 10);
  const sizePtLabel = $derived(formatNum(currentPt, 1));
  const sizeMmLabel = $derived(baseStyle ? formatNum(baseStyle.size_mm, 2) : '0');
  const textColorHex = $derived(baseStyle ? (normalizeHex(baseStyle.color) ?? '#181818') : '#181818');
  const currentLineHeight = $derived(
    baseStyle && Number.isFinite(baseStyle.line_height) && baseStyle.line_height > 0
      ? baseStyle.line_height
      : 1.25,
  );
  const activeAlignIndex = $derived.by(() => {
    if (!baseStyle) return 0;
    const idx = ALIGNS.findIndex((a) => a.id === baseStyle.align);
    return idx >= 0 ? idx : 0;
  });

  /* Authoritative measured paints and scale-bar length survive remounts and undo. */
  const activeStroke = $derived(single?.stroke ?? '#181818');
  const activeFill = $derived(single?.fill ?? 'none');
  const activeBarUm = $derived(single?.bar_um);

  /* Input draft strings so dragging updates live without interrupting typing. */
  let xText = $state('');
  let yText = $state('');
  let wText = $state('');
  let hText = $state('');
  let rotText = $state('');
  let sizeText = $state('');
  let lineText = $state('');
  let hexText = $state('');

  const uid = $props.id();
  let focusedField = $state<string | null>(null);
  let alignBtns: (HTMLButtonElement | null)[] = [];

  $effect.pre(() => {
    if (focusedField !== 'x') xText = formatNum(bounds.x, 1);
    if (focusedField !== 'y') yText = formatNum(bounds.y, 1);
    if (focusedField !== 'w') wText = formatNum(bounds.w, 1);
    if (focusedField !== 'h') hText = formatNum(bounds.h, 1);
    if (focusedField !== 'rot') rotText = formatNum(currentRotation, 1);
    if (focusedField !== 'size') sizeText = mixedSize ? '' : sizePtLabel;
    if (focusedField !== 'line') lineText = mixedLine ? '' : formatNum(currentLineHeight, 2);
    if (focusedField !== 'hex') hexText = mixedColor ? '' : textColorHex;
  });

  function keepFocus(event: PointerEvent) {
    event.preventDefault();
  }

  function stepSizeMm(event: MouseEvent | KeyboardEvent): number {
    if (event.shiftKey) return 5;
    if (event.altKey) return 0.1;
    return 0.5;
  }

  function commitGeom(axis: 'x' | 'y' | 'w' | 'h', raw: number) {
    if (disabled || !Number.isFinite(raw)) return;
    const min = axis === 'w' || axis === 'h' ? 0.5 : -2000;
    const clamped = Number(Math.max(min, Math.min(2000, raw)).toFixed(2));
    const current = bounds[axis];
    if (Math.abs(clamped - current) > 1e-4) {
      onchange({ [axis]: clamped });
    }
    const formatted = formatNum(clamped, 1);
    if (axis === 'x') xText = formatted;
    else if (axis === 'y') yText = formatted;
    else if (axis === 'w') wText = formatted;
    else hText = formatted;
  }

  function stepGeom(axis: 'x' | 'y' | 'w' | 'h', direction: -1 | 1, event: MouseEvent | KeyboardEvent) {
    const draft = axis === 'x' ? xText : axis === 'y' ? yText : axis === 'w' ? wText : hText;
    const parsed = Number.parseFloat(draft);
    const base = Number.isFinite(parsed) ? parsed : bounds[axis];
    commitGeom(axis, base + direction * stepSizeMm(event));
  }

  function onGeomKeydown(event: KeyboardEvent, axis: 'x' | 'y' | 'w' | 'h') {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      stepGeom(axis, event.key === 'ArrowUp' ? 1 : -1, event);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      const draft = axis === 'x' ? xText : axis === 'y' ? yText : axis === 'w' ? wText : hText;
      const parsed = Number.parseFloat(draft);
      if (Number.isFinite(parsed)) commitGeom(axis, parsed);
      else {
        const reset = formatNum(bounds[axis], 1);
        if (axis === 'x') xText = reset;
        else if (axis === 'y') yText = reset;
        else if (axis === 'w') wText = reset;
        else hText = reset;
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      const reset = formatNum(bounds[axis], 1);
      if (axis === 'x') xText = reset;
      else if (axis === 'y') yText = reset;
      else if (axis === 'w') wText = reset;
      else hText = reset;
      (event.currentTarget as HTMLInputElement).blur();
    }
  }

  function commitRotation(deg: number) {
    if (disabled || !Number.isFinite(deg)) return;
    let wrapped = ((deg + 180) % 360 + 360) % 360 - 180;
    if (Math.abs(wrapped + 180) < 1e-4) wrapped = 180;
    const next = Number(wrapped.toFixed(1));
    if (Math.abs(next - currentRotation) > 1e-4) {
      onchange({ rotation: next });
    }
    rotText = formatNum(next, 1);
  }

  function stepRotation(direction: -1 | 1, event: MouseEvent | KeyboardEvent) {
    const step = event.shiftKey ? 15 : event.altKey ? 0.5 : 1;
    const parsed = Number.parseFloat(rotText);
    const base = Number.isFinite(parsed) ? parsed : currentRotation;
    commitRotation(base + direction * step);
  }

  function onRotKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      stepRotation(event.key === 'ArrowUp' ? 1 : -1, event);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      const parsed = Number.parseFloat(rotText);
      if (Number.isFinite(parsed)) commitRotation(parsed);
      else rotText = formatNum(currentRotation, 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      rotText = formatNum(currentRotation, 1);
      (event.currentTarget as HTMLInputElement).blur();
    }
  }

  function patchStyle(patch: Partial<TextStyle>) {
    if (disabled || !baseStyle) return;
    onchange({ style: patch });
  }

  function commitPt(pt: number) {
    if (!baseStyle) return;
    const clamped = Math.max(MIN_PT, Math.min(MAX_PT, pt));
    const nextMm = Number((clamped * MM_PER_PT).toFixed(3));
    if (Math.abs(nextMm - baseStyle.size_mm) > 1e-4) {
      patchStyle({ size_mm: nextMm });
    }
    sizeText = formatNum(clamped, 1);
  }

  function stepTextSize(direction: -1 | 1, shift: boolean) {
    if (disabled || !baseStyle) return;
    const step = shift ? 2 : 0.5;
    const parsed = Number.parseFloat(sizeText);
    const base = Number.isFinite(parsed) ? parsed : currentPt;
    const snapped = Math.round((base + direction * step) * 2) / 2;
    commitPt(snapped);
  }

  function commitTextSizeInput() {
    const raw = sizeText.trim().toLowerCase();
    const mmMatch = /^([0-9]+(?:\.[0-9]+)?)\s*mm$/.exec(raw);
    if (mmMatch) {
      const mm = Number.parseFloat(mmMatch[1]);
      if (Number.isFinite(mm) && mm > 0) {
        commitPt(mm * PT_PER_MM);
        return;
      }
    }
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed) && parsed > 0) commitPt(parsed);
    else sizeText = mixedSize ? '' : sizePtLabel;
  }

  function onTextSizeKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      stepTextSize(event.key === 'ArrowUp' ? 1 : -1, event.shiftKey);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      commitTextSizeInput();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      sizeText = mixedSize ? '' : sizePtLabel;
      (event.currentTarget as HTMLInputElement).blur();
    }
  }

  function commitLineHeight(next: number) {
    if (!baseStyle) return;
    const clamped = Number(Math.max(0.8, Math.min(2.5, next)).toFixed(2));
    if (Math.abs(clamped - currentLineHeight) > 1e-4) {
      patchStyle({ line_height: clamped });
    }
    lineText = formatNum(clamped, 2);
  }

  function stepLineHeight(direction: -1 | 1, shift: boolean) {
    if (disabled || !baseStyle) return;
    const step = shift ? 0.2 : 0.05;
    const parsed = Number.parseFloat(lineText);
    const base = Number.isFinite(parsed) ? parsed : currentLineHeight;
    commitLineHeight(base + direction * step);
  }

  function onLineKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      stepLineHeight(event.key === 'ArrowUp' ? 1 : -1, event.shiftKey);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      const parsed = Number.parseFloat(lineText);
      if (Number.isFinite(parsed) && parsed > 0) commitLineHeight(parsed);
      else lineText = mixedLine ? '' : formatNum(currentLineHeight, 2);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      lineText = mixedLine ? '' : formatNum(currentLineHeight, 2);
      (event.currentTarget as HTMLInputElement).blur();
    }
  }

  function onAlignKeydown(event: KeyboardEvent, index: number) {
    if (disabled || !baseStyle || event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (index + 1) % ALIGNS.length;
    else if (event.key === 'ArrowLeft') next = (index + ALIGNS.length - 1) % ALIGNS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ALIGNS.length - 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const chosen = ALIGNS[next];
    if (chosen && (mixedAlign || chosen.id !== baseStyle.align)) patchStyle({ align: chosen.id });
    alignBtns[next]?.focus();
  }

  function selectTextColor(hex: string) {
    const clean = normalizeHex(hex);
    if (!clean || disabled || !baseStyle) return;
    if (clean !== textColorHex) patchStyle({ color: clean });
    hexText = clean;
  }

  function selectStroke(hex: string) {
    const clean = normalizeHex(hex);
    if (!clean || disabled || !single) return;
    onchange({ stroke: clean });
  }

  function selectFill(value: string) {
    if (disabled || !single) return;
    const next = value === 'none' ? 'none' : normalizeHex(value);
    if (!next) return;
    onchange({ fill: next });
  }

  function selectBarLength(um: number) {
    if (disabled || !single) return;
    onchange({ bar_um: um });
  }
</script>

<aside class="pi-ui pi-inspector" aria-label="Item inspector" data-testid="item-inspector">
  <header class="pi-ins-head">
    <div class="pi-ins-title-row">
      <h3 class="pi-ins-title" title={heading}>{heading}</h3>
      {#if kindTag}
        <span class="pi-ins-kind">{kindTag}</span>
      {/if}
    </div>
    {#if count > 0 && (anyEdited || anyHidden || overlapCount > 0)}
      <div class="pi-ins-chips">
        {#if anyEdited}
          <StatusChip tone="neutral" text="Edited" />
        {/if}
        {#if anyHidden}
          <StatusChip tone="neutral" text="Hidden" />
        {/if}
        {#if overlapCount > 0}
          <StatusChip tone="warning" text="Overlaps grains" />
        {/if}
      </div>
    {/if}
  </header>

  {#if count === 0}
    <section class="pi-sec">
      <p class="pi-note">Click any text, map, key or shape on the page to edit it.</p>
      {#if note}
        <p class="pi-note" role="status">{note}</p>
      {/if}
    </section>

    <section class="pi-sec" aria-label="Add to page">
      <h4 class="pi-sec-title">Add to page</h4>
      <div class="pi-add-row">
        <button type="button" class="pi-btn" {disabled} onclick={() => onadd('text')} title="Add a text box">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path d="M5 6h14M12 6v12M9 18h6" />
          </svg>
          <span>Text</span>
        </button>
        <button type="button" class="pi-btn" {disabled} onclick={() => onadd('line')} title="Add a straight line">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path d="M5 19 19 5" />
          </svg>
          <span>Line</span>
        </button>
        <button type="button" class="pi-btn" {disabled} onclick={() => onadd('rect')} title="Add a box">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <rect x="4" y="6" width="16" height="12" rx="1.5" />
          </svg>
          <span>Box</span>
        </button>
      </div>
    </section>
  {:else}
    {#if hasSpotMarker}
      <section class="pi-sec">
        <p class="pi-note">Move spots in Canvas</p>
        {#if single && oncanvas}<button class="pi-btn" onclick={() => oncanvas?.(single!.id)}>Open spot in Canvas</button>{/if}
      </section>
    {/if}
    <!-- Scope -->
    <section class="pi-sec" aria-label="Edit scope">
      <div class="pi-sec-row">
        <span class="pi-sec-title">Apply to</span>
        <SegmentedControl
          label="Edit scope"
          size="small"
          value={scope}
          {disabled}
          options={SCOPE_OPTIONS.map(option => ({...option, disabled: option.value === 'all' && dependentTyped}))}
          onchange={(next) => onscope(next as Scope)}
        />
      </div>
      {#if selection.some(item => item.typed && !item.added)}
        <p class="pi-note" role="status">Typed, no longer updates</p>
      {/if}
      {#if note}
        <p class="pi-note" role="status">{note}</p>
      {/if}
      {#if overlapCount > 0}
        <div class="pi-warn-box" role="status">
          <p class="pi-note pi-warn-text">Overlaps grain bands. Prints as shown unless you refit grains.</p>
          <button
            type="button"
            class="pi-btn"
            {disabled}
            onclick={() => onaction('fit-grains')}
          >
            Fit grains around items
          </button>
        </div>
      {/if}
    </section>

    <!-- Position and size -->
    <section class="pi-sec" aria-label="Position and size">
      <h4 class="pi-sec-title">Position and size</h4>
      {#if hasSpotMarker}
        <p class="pi-note">Registered position and diameter stay fixed on the page.</p>
      {:else if allMarks}
        <p class="pi-note">Corner marks stay fixed so photos of the printed page align.</p>
      {:else}
        <div class="pi-geom-grid">
          <div class="pi-field">
            <label for={`${uid}-x`}>X</label>
            <div class="pi-stepper" class:pi-stepper-disabled={disabled || !canMove}>
              <button
                type="button"
                class="pi-step-btn"
                tabindex="-1"
                disabled={disabled || !canMove}
                aria-label="Move left 0.5 mm"
                title="Left 0.5 mm (Shift: 5 mm, Alt: 0.1 mm)"
                onpointerdown={keepFocus}
                onclick={(e) => stepGeom('x', -1, e)}
              >−</button>
              <input
                id={`${uid}-x`}
                type="text"
                inputmode="decimal"
                class="pi-step-input"
                aria-label="Position X in mm"
                disabled={disabled || !canMove}
                bind:value={xText}
                onfocus={() => { focusedField = 'x'; }}
                onblur={() => { focusedField = null; commitGeom('x', Number.parseFloat(xText)); }}
                onkeydown={(e) => onGeomKeydown(e, 'x')}
              />
              <span class="pi-step-unit" aria-hidden="true">mm</span>
              <button
                type="button"
                class="pi-step-btn"
                tabindex="-1"
                disabled={disabled || !canMove}
                aria-label="Move right 0.5 mm"
                title="Right 0.5 mm (Shift: 5 mm, Alt: 0.1 mm)"
                onpointerdown={keepFocus}
                onclick={(e) => stepGeom('x', 1, e)}
              >+</button>
            </div>
          </div>

          <div class="pi-field">
            <label for={`${uid}-y`}>Y</label>
            <div class="pi-stepper" class:pi-stepper-disabled={disabled || !canMove}>
              <button
                type="button"
                class="pi-step-btn"
                tabindex="-1"
                disabled={disabled || !canMove}
                aria-label="Move up 0.5 mm"
                title="Up 0.5 mm (Shift: 5 mm, Alt: 0.1 mm)"
                onpointerdown={keepFocus}
                onclick={(e) => stepGeom('y', -1, e)}
              >−</button>
              <input
                id={`${uid}-y`}
                type="text"
                inputmode="decimal"
                class="pi-step-input"
                aria-label="Position Y in mm"
                disabled={disabled || !canMove}
                bind:value={yText}
                onfocus={() => { focusedField = 'y'; }}
                onblur={() => { focusedField = null; commitGeom('y', Number.parseFloat(yText)); }}
                onkeydown={(e) => onGeomKeydown(e, 'y')}
              />
              <span class="pi-step-unit" aria-hidden="true">mm</span>
              <button
                type="button"
                class="pi-step-btn"
                tabindex="-1"
                disabled={disabled || !canMove}
                aria-label="Move down 0.5 mm"
                title="Down 0.5 mm (Shift: 5 mm, Alt: 0.1 mm)"
                onpointerdown={keepFocus}
                onclick={(e) => stepGeom('y', 1, e)}
              >+</button>
            </div>
          </div>

          {#if canResize}
            <div class="pi-field">
              <label for={`${uid}-w`}>W</label>
              <div class="pi-stepper" class:pi-stepper-disabled={disabled}>
                <button
                  type="button"
                  class="pi-step-btn"
                  tabindex="-1"
                  {disabled}
                  aria-label="Decrease width 0.5 mm"
                  title="Narrower 0.5 mm (Shift: 5 mm, Alt: 0.1 mm)"
                  onpointerdown={keepFocus}
                  onclick={(e) => stepGeom('w', -1, e)}
                >−</button>
                <input
                  id={`${uid}-w`}
                  type="text"
                  inputmode="decimal"
                  class="pi-step-input"
                  aria-label="Width in mm"
                  {disabled}
                  bind:value={wText}
                  onfocus={() => { focusedField = 'w'; }}
                  onblur={() => { focusedField = null; commitGeom('w', Number.parseFloat(wText)); }}
                  onkeydown={(e) => onGeomKeydown(e, 'w')}
                />
                <span class="pi-step-unit" aria-hidden="true">mm</span>
                <button
                  type="button"
                  class="pi-step-btn"
                  tabindex="-1"
                  {disabled}
                  aria-label="Increase width 0.5 mm"
                  title="Wider 0.5 mm (Shift: 5 mm, Alt: 0.1 mm)"
                  onpointerdown={keepFocus}
                  onclick={(e) => stepGeom('w', 1, e)}
                >+</button>
              </div>
            </div>

            <div class="pi-field">
              <label for={`${uid}-h`}>H</label>
              <div class="pi-stepper" class:pi-stepper-disabled={disabled}>
                <button
                  type="button"
                  class="pi-step-btn"
                  tabindex="-1"
                  {disabled}
                  aria-label="Decrease height 0.5 mm"
                  title="Shorter 0.5 mm (Shift: 5 mm, Alt: 0.1 mm)"
                  onpointerdown={keepFocus}
                  onclick={(e) => stepGeom('h', -1, e)}
                >−</button>
                <input
                  id={`${uid}-h`}
                  type="text"
                  inputmode="decimal"
                  class="pi-step-input"
                  aria-label="Height in mm"
                  {disabled}
                  bind:value={hText}
                  onfocus={() => { focusedField = 'h'; }}
                  onblur={() => { focusedField = null; commitGeom('h', Number.parseFloat(hText)); }}
                  onkeydown={(e) => onGeomKeydown(e, 'h')}
                />
                <span class="pi-step-unit" aria-hidden="true">mm</span>
                <button
                  type="button"
                  class="pi-step-btn"
                  tabindex="-1"
                  {disabled}
                  aria-label="Increase height 0.5 mm"
                  title="Taller 0.5 mm (Shift: 5 mm, Alt: 0.1 mm)"
                  onpointerdown={keepFocus}
                  onclick={(e) => stepGeom('h', 1, e)}
                >+</button>
              </div>
            </div>
          {/if}
        </div>

        {#if hasMarks && !allMarks}
          <p class="pi-note">Selection includes corner marks, which cannot be moved.</p>
        {/if}

        {#if anyTrueScale}
          <p class="pi-note pi-true-scale-note" data-testid="true-scale-note">{trueScaleNote}</p>
        {/if}

        {#if isScaleBar}
          <div class="pi-subblock">
            <span class="pi-sub-label">Bar length (µm)</span>
            <div class="pi-bar-presets" role="group" aria-label="Scale bar length in micrometres">
              {#each BAR_LENGTHS_UM as um (um)}
                <button
                  type="button"
                  class="pi-btn pi-bar-chip num"
                  aria-pressed={activeBarUm === um}
                  {disabled}
                  onclick={() => selectBarLength(um)}
                >
                  {um}
                </button>
              {/each}
            </div>
          </div>
        {/if}

        {#if canRotate}
          <div class="pi-rot-row">
            <div class="pi-field pi-rot-field">
              <label for={`${uid}-rot`}>Rotation</label>
              <div class="pi-stepper" class:pi-stepper-disabled={disabled}>
                <button
                  type="button"
                  class="pi-step-btn"
                  tabindex="-1"
                  {disabled}
                  aria-label="Rotate counter-clockwise 1 degree"
                  title="Rotate −1° (Shift: −15°)"
                  onpointerdown={keepFocus}
                  onclick={(e) => stepRotation(-1, e)}
                >−</button>
                <input
                  id={`${uid}-rot`}
                  type="text"
                  inputmode="decimal"
                  class="pi-step-input"
                  aria-label="Rotation in degrees"
                  {disabled}
                  bind:value={rotText}
                  onfocus={() => { focusedField = 'rot'; }}
                  onblur={() => { focusedField = null; commitRotation(Number.parseFloat(rotText)); }}
                  onkeydown={onRotKeydown}
                />
                <span class="pi-step-unit" aria-hidden="true">°</span>
                <button
                  type="button"
                  class="pi-step-btn"
                  tabindex="-1"
                  {disabled}
                  aria-label="Rotate clockwise 1 degree"
                  title="Rotate +1° (Shift: +15°)"
                  onpointerdown={keepFocus}
                  onclick={(e) => stepRotation(1, e)}
                >+</button>
              </div>
            </div>
            {#if Math.abs(currentRotation) > 0.05}
              <button
                type="button"
                class="pi-btn pi-ghost"
                {disabled}
                title="Reset rotation to 0°"
                onclick={() => commitRotation(0)}
              >
                0°
              </button>
            {/if}
          </div>
        {/if}
      {/if}
    </section>

    <!-- Style: Text -->
    {#if baseStyle}
      <section class="pi-sec" aria-label="Text style">
        <h4 class="pi-sec-title">Text style</h4>

        <select
          class="pi-select pi-full"
          aria-label="Font family"
          title="Font family"
          value={mixedFont ? '__mixed__' : baseStyle.font}
          {disabled}
          onchange={(e) => {
            if (e.currentTarget.value !== '__mixed__') {
              patchStyle({ font: e.currentTarget.value as FontId });
            }
          }}
        >
          {#if mixedFont}
            <option value="__mixed__" disabled>Mixed fonts</option>
          {/if}
          {#each FONTS as font (font.id)}
            <option value={font.id}>{font.label}</option>
          {/each}
        </select>

        <div class="pi-style-metrics" class:single-metric={!showLineSpacing}>
          <div class="pi-field">
            <label for={`${uid}-size`}>Size</label>
            <div
              class="pi-stepper"
              class:pi-stepper-disabled={disabled}
              title={mixedSize ? 'Mixed font sizes' : `Font size: ${sizePtLabel} pt (${sizeMmLabel} mm)`}
            >
              <button
                type="button"
                class="pi-step-btn"
                tabindex="-1"
                {disabled}
                aria-label="Decrease font size"
                title={mixedSize ? 'Smaller by 0.5 pt (Shift: 2 pt)' : `Smaller by 0.5 pt (Shift: 2 pt) · ${sizePtLabel} pt (${sizeMmLabel} mm)`}
                onpointerdown={keepFocus}
                onclick={(e) => stepTextSize(-1, e.shiftKey)}
              >−</button>
              <input
                id={`${uid}-size`}
                type="text"
                inputmode="decimal"
                class="pi-step-input"
                aria-label="Font size in points"
                placeholder={mixedSize ? 'Mixed' : undefined}
                title={mixedSize ? 'Mixed font sizes' : `Font size: ${sizePtLabel} pt (${sizeMmLabel} mm)`}
                {disabled}
                bind:value={sizeText}
                onfocus={() => { focusedField = 'size'; }}
                onblur={() => { focusedField = null; commitTextSizeInput(); }}
                onkeydown={onTextSizeKeydown}
              />
              <span class="pi-step-unit" aria-hidden="true">pt</span>
              <button
                type="button"
                class="pi-step-btn"
                tabindex="-1"
                {disabled}
                aria-label="Increase font size"
                title={mixedSize ? 'Larger by 0.5 pt (Shift: 2 pt)' : `Larger by 0.5 pt (Shift: 2 pt) · ${sizePtLabel} pt (${sizeMmLabel} mm)`}
                onpointerdown={keepFocus}
                onclick={(e) => stepTextSize(1, e.shiftKey)}
              >+</button>
            </div>
          </div>

          {#if showLineSpacing}
            <div class="pi-field">
              <label for={`${uid}-line`}>Line</label>
              <div class="pi-stepper" class:pi-stepper-disabled={disabled}>
                <button
                  type="button"
                  class="pi-step-btn"
                  tabindex="-1"
                  {disabled}
                  aria-label="Tighter line spacing"
                  title="Tighter by 0.05 (Shift: 0.2)"
                  onpointerdown={keepFocus}
                  onclick={(e) => stepLineHeight(-1, e.shiftKey)}
                >−</button>
                <input
                  id={`${uid}-line`}
                  type="text"
                  inputmode="decimal"
                  class="pi-step-input"
                  aria-label="Line spacing"
                  placeholder={mixedLine ? 'Mixed' : undefined}
                  {disabled}
                  bind:value={lineText}
                  onfocus={() => { focusedField = 'line'; }}
                  onblur={() => {
                    focusedField = null;
                    const parsed = Number.parseFloat(lineText);
                    if (Number.isFinite(parsed) && parsed > 0) commitLineHeight(parsed);
                    else lineText = mixedLine ? '' : formatNum(currentLineHeight, 2);
                  }}
                  onkeydown={onLineKeydown}
                />
                <button
                  type="button"
                  class="pi-step-btn"
                  tabindex="-1"
                  {disabled}
                  aria-label="Looser line spacing"
                  title="Looser by 0.05 (Shift: 0.2)"
                  onpointerdown={keepFocus}
                  onclick={(e) => stepLineHeight(1, e.shiftKey)}
                >+</button>
              </div>
            </div>
          {/if}
        </div>

        <div class="pi-style-toggles">
          <div class="pi-seg" role="group" aria-label="Text emphasis">
            <button
              type="button"
              class="pi-seg-btn pi-seg-icon"
              aria-label="Bold"
              title="Bold"
              aria-pressed={mixedBold ? 'mixed' : baseStyle.bold}
              {disabled}
              onclick={() => patchStyle({ bold: !baseStyle.bold })}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M7 5h6a3.5 3.5 0 0 1 0 7H7z" />
                <path d="M7 12h7a3.5 3.5 0 0 1 0 7H7z" />
              </svg>
            </button>
            <button
              type="button"
              class="pi-seg-btn pi-seg-icon"
              aria-label="Italic"
              title="Italic"
              aria-pressed={mixedItalic ? 'mixed' : baseStyle.italic}
              {disabled}
              onclick={() => patchStyle({ italic: !baseStyle.italic })}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M11 5h6M7 19h6M14 5l-4 14" />
              </svg>
            </button>
            <button
              type="button"
              class="pi-seg-btn pi-seg-icon"
              aria-label="Underline"
              title="Underline"
              aria-pressed={mixedUnderline ? 'mixed' : baseStyle.underline}
              {disabled}
              onclick={() => patchStyle({ underline: !baseStyle.underline })}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M7 5v6a5 5 0 0 0 10 0V5" />
                <path d="M5 19h14" />
              </svg>
            </button>
          </div>

          <div class="pi-seg" role="radiogroup" aria-label="Text alignment">
            {#each ALIGNS as opt, index (opt.id)}
              <button
                bind:this={alignBtns[index]}
                type="button"
                class="pi-seg-btn pi-seg-icon"
                role="radio"
                aria-checked={!mixedAlign && baseStyle.align === opt.id}
                aria-label={opt.label}
                title={opt.label}
                tabindex={!disabled && index === activeAlignIndex ? 0 : -1}
                {disabled}
                onclick={() => { if (mixedAlign || baseStyle.align !== opt.id) patchStyle({ align: opt.id }); }}
                onkeydown={(e) => onAlignKeydown(e, index)}
              >
                {#if opt.id === 'left'}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                    <path d="M4 6h16M4 12h11M4 18h14" />
                  </svg>
                {:else if opt.id === 'center'}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                    <path d="M4 6h16M7 12h10M5 18h14" />
                  </svg>
                {:else}
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                    <path d="M4 6h16M9 12h11M6 18h14" />
                  </svg>
                {/if}
              </button>
            {/each}
          </div>
        </div>

        <div class="pi-subblock">
          <span class="pi-sub-label">Colour</span>
          <div class="pi-swatches" role="group" aria-label="Text colour palette">
            {#each PRINT_COLORS as swatch (swatch.hex)}
              <button
                type="button"
                class="pi-swatch"
                aria-pressed={!mixedColor && textColorHex === swatch.hex}
                aria-label={swatch.name}
                title={`${swatch.name} (${swatch.hex})`}
                {disabled}
                style:--swatch-color={swatch.hex}
                onclick={() => selectTextColor(swatch.hex)}
              ></button>
            {/each}
          </div>
          <div class="pi-custom-color">
            <input
              type="color"
              class="pi-color-native"
              aria-label="Custom text colour picker"
              title="Pick custom colour"
              value={textColorHex}
              {disabled}
              oninput={(e) => selectTextColor(e.currentTarget.value)}
            />
            <input
              type="text"
              class="pi-hex-input"
              aria-label="Text colour hex code"
              placeholder={mixedColor ? 'Mixed' : undefined}
              title="Hex colour code"
              {disabled}
              bind:value={hexText}
              onfocus={() => { focusedField = 'hex'; }}
              onblur={() => {
                focusedField = null;
                const clean = normalizeHex(hexText);
                if (clean) selectTextColor(clean);
                else hexText = mixedColor ? '' : textColorHex;
              }}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  const clean = normalizeHex(hexText);
                  if (clean) selectTextColor(clean);
                  else hexText = mixedColor ? '' : textColorHex;
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  hexText = mixedColor ? '' : textColorHex;
                  (e.currentTarget as HTMLInputElement).blur();
                }
              }}
            />
          </div>
        </div>

        {#if single}
          <div class="pi-two-actions">
            <button
              type="button"
              class="pi-btn"
              {disabled}
              title="Copy this text style to similar items on the page"
              onclick={() => onaction('style-similar')}
            >
              Style similar
            </button>
            {#if showUseLive}
              <button
                type="button"
                class="pi-btn"
                {disabled}
                title="Replace typed text with the live automatic value"
                onclick={() => onaction('use-live')}
              >
                Use live value
              </button>
            {/if}
          </div>
        {/if}
      </section>
    {/if}

    <!-- Style: Line / Box / Marks -->
    {#if showStroke || showFill}
      <section class="pi-sec" aria-label="Appearance">
        <h4 class="pi-sec-title">Appearance</h4>

        {#if showStroke}
          <div class="pi-subblock">
            <span class="pi-sub-label">Stroke colour</span>
            <div class="pi-swatches" role="group" aria-label="Stroke colour">
              {#each PRINT_COLORS as swatch (swatch.hex)}
                <button
                  type="button"
                  class="pi-swatch"
                  aria-pressed={activeStroke === swatch.hex}
                  aria-label={`Stroke ${swatch.name}`}
                  title={`${swatch.name} (${swatch.hex})`}
                  {disabled}
                  style:--swatch-color={swatch.hex}
                  onclick={() => selectStroke(swatch.hex)}
                ></button>
              {/each}
            </div>
            <div class="pi-custom-color">
              <input
                type="color"
                class="pi-color-native"
                aria-label="Custom stroke colour"
                title="Pick custom stroke colour"
                value={activeStroke}
                {disabled}
                oninput={(e) => selectStroke(e.currentTarget.value)}
              />
              <span class="pi-note mono">{activeStroke}</span>
            </div>
          </div>
        {/if}

        {#if showFill}
          <div class="pi-subblock">
            <span class="pi-sub-label">Fill colour</span>
            <div class="pi-swatches pi-swatches-fill" role="group" aria-label="Fill colour">
              <button
                type="button"
                class="pi-swatch pi-swatch-none"
                aria-pressed={activeFill === 'none'}
                aria-label="No fill"
                title="No fill (transparent)"
                {disabled}
                onclick={() => selectFill('none')}
              ></button>
              {#each PRINT_COLORS.slice(0, 7) as swatch (swatch.hex)}
                <button
                  type="button"
                  class="pi-swatch"
                  aria-pressed={activeFill === swatch.hex}
                  aria-label={`Fill ${swatch.name}`}
                  title={`${swatch.name} (${swatch.hex})`}
                  {disabled}
                  style:--swatch-color={swatch.hex}
                  onclick={() => selectFill(swatch.hex)}
                ></button>
              {/each}
            </div>
            <div class="pi-custom-color">
              <input
                type="color"
                class="pi-color-native"
                aria-label="Custom fill colour"
                title="Pick custom fill colour"
                value={activeFill === 'none' ? '#ffffff' : activeFill}
                {disabled}
                oninput={(e) => selectFill(e.currentTarget.value)}
              />
              <span class="pi-note mono">{activeFill === 'none' ? 'None' : activeFill}</span>
            </div>
          </div>
        {/if}
      </section>
    {/if}

    <!-- Align and distribute (multi-selection only) -->
    {#if multi}
      <section class="pi-sec" aria-label="Align and distribute">
        <h4 class="pi-sec-title">Align and distribute</h4>
        <div class="pi-align-row" role="group" aria-label="Align selected items">
          <button type="button" class="pi-icon-btn pi-bordered" aria-label="Align left edges" title="Align left" disabled={disabled || hasMarks || hasSpotMarker} onclick={() => onaction('align-left')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 4v16" /><rect x="7" y="6" width="11" height="4" rx="1" /><rect x="7" y="14" width="7" height="4" rx="1" />
            </svg>
          </button>
          <button type="button" class="pi-icon-btn pi-bordered" aria-label="Align horizontal centres" title="Align centre" disabled={disabled || hasMarks || hasSpotMarker} onclick={() => onaction('align-center')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 4v16" /><rect x="6" y="6" width="12" height="4" rx="1" /><rect x="8" y="14" width="8" height="4" rx="1" />
            </svg>
          </button>
          <button type="button" class="pi-icon-btn pi-bordered" aria-label="Align right edges" title="Align right" disabled={disabled || hasMarks || hasSpotMarker} onclick={() => onaction('align-right')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M20 4v16" /><rect x="6" y="6" width="11" height="4" rx="1" /><rect x="10" y="14" width="7" height="4" rx="1" />
            </svg>
          </button>
          <button type="button" class="pi-icon-btn pi-bordered" aria-label="Align top edges" title="Align top" disabled={disabled || hasMarks || hasSpotMarker} onclick={() => onaction('align-top')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 4h16" /><rect x="6" y="7" width="4" height="11" rx="1" /><rect x="14" y="7" width="4" height="7" rx="1" />
            </svg>
          </button>
          <button type="button" class="pi-icon-btn pi-bordered" aria-label="Align vertical middles" title="Align middle" disabled={disabled || hasMarks || hasSpotMarker} onclick={() => onaction('align-middle')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 12h16" /><rect x="6" y="6" width="4" height="12" rx="1" /><rect x="14" y="8" width="4" height="8" rx="1" />
            </svg>
          </button>
          <button type="button" class="pi-icon-btn pi-bordered" aria-label="Align bottom edges" title="Align bottom" disabled={disabled || hasMarks || hasSpotMarker} onclick={() => onaction('align-bottom')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M4 20h16" /><rect x="6" y="6" width="4" height="11" rx="1" /><rect x="14" y="10" width="4" height="7" rx="1" />
            </svg>
          </button>
        </div>

        <div class="pi-two-actions">
          <button
            type="button"
            class="pi-btn"
            disabled={disabled || hasMarks || hasSpotMarker || count < 3}
            title={count < 3 ? 'Select at least 3 items to space evenly' : 'Space selected items evenly across'}
            onclick={() => onaction('distribute-x')}
          >
            Distribute across
          </button>
          <button
            type="button"
            class="pi-btn"
            disabled={disabled || hasMarks || hasSpotMarker || count < 3}
            title={count < 3 ? 'Select at least 3 items to space evenly' : 'Space selected items evenly down'}
            onclick={() => onaction('distribute-y')}
          >
            Distribute down
          </button>
        </div>
      </section>
    {/if}

    <!-- Order and item actions -->
    <section class="pi-sec" aria-label="Order and visibility">
      <h4 class="pi-sec-title">{allMarks ? 'Visibility' : 'Order and visibility'}</h4>
      <div class="pi-two-actions">
        {#if !allMarks}
          <button type="button" class="pi-btn" {disabled} title="Move one layer forward" onclick={() => onaction('forward')}>
            Bring forward
          </button>
          <button type="button" class="pi-btn" {disabled} title="Move one layer backward" onclick={() => onaction('backward')}>
            Send backward
          </button>
        {/if}

        <button
          type="button"
          class="pi-btn"
          {disabled}
          aria-pressed={anyHidden}
          title={anyHidden ? 'Show this item on the page' : 'Hide this item on the page'}
          onclick={() => onchange({ hidden: !anyHidden })}
        >
          {anyHidden ? 'Show' : 'Hide'}
        </button>

        {#if multi}
          <button
            type="button"
            class="pi-btn"
            disabled={disabled || hasMarks || hasSpotMarker}
            title="Group selected items so they move together"
            onclick={() => onaction('group')}
          >
            Group
          </button>
        {/if}

        {#if isGroup || anyGroup}
          <button
            type="button"
            class="pi-btn"
            {disabled}
            title="Ungroup into separate items"
            onclick={() => onaction('ungroup')}
          >
            Ungroup
          </button>
        {/if}

        {#if canDuplicate}
          <button
            type="button"
            class="pi-btn"
            {disabled}
            title="Make a copy on this page"
            onclick={() => onaction('duplicate')}
          >
            Duplicate
          </button>
        {/if}

        {#if !allMarks && selection.every(item => item.added)}
          <button
            type="button"
            class="pi-btn pi-danger"
            {disabled}
            title="Remove an added item"
            onclick={() => onaction('delete')}
          >
            Delete
          </button>
        {/if}
      </div>
    </section>

    <!-- Compact Add strip when something is selected -->
    <details class="pi-sec pi-disclosure">
      <summary class="pi-sec-title">Add to page</summary>
      <div class="pi-add-row">
        <button type="button" class="pi-btn" {disabled} onclick={() => onadd('text')} title="Add a text box">Text</button>
        <button type="button" class="pi-btn" {disabled} onclick={() => onadd('line')} title="Add a straight line">Line</button>
        <button type="button" class="pi-btn" {disabled} onclick={() => onadd('rect')} title="Add a box">Box</button>
      </div>
    </details>
  {/if}

  <!-- Hidden items -->
  {#if hiddenItems.length > 0}
    <details class="pi-sec pi-disclosure" open={count === 0}>
      <summary class="pi-sec-title">
        <span>Hidden items</span>
        <span class="pi-count-pill num">{hiddenItems.length}</span>
      </summary>
      <ul class="pi-hidden-list" aria-label="Hidden items">
        {#each hiddenItems as item (item.id)}
          <li class="pi-hidden-row">
            <span class="pi-hidden-name" title={item.label}>{item.label}</span>
            <button
              type="button"
              class="pi-btn pi-link"
              {disabled}
              aria-label={`Show ${item.label}`}
              onclick={() => onrestore(item.id)}
            >
              Show
            </button>
          </li>
        {/each}
      </ul>
    </details>
  {/if}

  <!-- Reset and page actions -->
  <section class="pi-sec pi-sec-foot" aria-label="Reset">
    <h4 class="pi-sec-title">Page and reset</h4>
    <div class="pi-stack">
      <button
        type="button"
        class="pi-btn pi-full"
        {disabled}
        title="Re-plan unlocked grain bands around moved header and detail items"
        onclick={() => onaction('fit-grains')}
      >
        Fit grains around items
      </button>
      <div class="pi-two-actions">
        {#if count > 0}
          <button
            type="button"
            class="pi-btn"
            disabled={disabled || !canResetItem}
            title="Restore the selected item to its layout defaults"
            onclick={() => onaction('reset-item')}
          >
            {multi ? 'Reset items' : 'Reset item'}
          </button>
        {/if}
        <button
          type="button"
          class="pi-btn pi-danger"
          class:pi-span-full={count === 0}
          {disabled}
          title="Restore every item on this page to its layout defaults"
          onclick={() => onaction('reset-page')}
        >
          Reset page
        </button>
      </div>
    </div>
  </section>
</aside>

<style>
  .pi-inspector {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    width: 100%;
    max-height: 100%;
    overflow-y: auto;
    overflow-x: hidden;
    background: var(--glass, rgba(255, 255, 255, 0.55));
    border-radius: var(--radius-sm, 8px);
  }

  .pi-ins-head {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
    flex: none;
  }

  .pi-ins-title-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
  }

  .pi-ins-title {
    margin: 0;
    font-size: 13px;
    font-weight: 620;
    color: var(--text, #17202e);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .pi-ins-kind {
    flex: none;
    font-size: 11px;
    color: var(--text-muted, #556172);
  }

  .pi-ins-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .pi-sec {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
    flex: none;
    min-width: 0;
  }

  .pi-sec-foot {
    border-bottom: 0;
  }

  .pi-sec-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
  }

  .pi-sec-title {
    margin: 0;
    font-size: 11px;
    font-weight: 620;
    letter-spacing: 0.01em;
    color: var(--text-muted, #556172);
  }

  .pi-subblock {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }

  .pi-sub-label {
    font-size: 11px;
    color: var(--text-muted, #556172);
  }

  .pi-warn-text {
    color: var(--warning, #a96800);
  }

  .pi-true-scale-note {
    padding: 5px 7px;
    border-radius: var(--pi-radius);
    background: var(--accent-soft, rgba(47, 111, 222, 0.1));
    color: var(--text, #17202e);
  }

  .pi-geom-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }

  .pi-field {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    font-size: 11px;
    color: var(--text-muted, #556172);
  }

  .pi-field .pi-stepper {
    width: 100%;
  }

  .pi-rot-row {
    display: flex;
    align-items: flex-end;
    gap: 6px;
  }

  .pi-rot-field {
    flex: 1 1 auto;
  }

  .pi-bar-presets {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
  }

  .pi-inspector button.pi-bar-chip {
    padding: 0 4px;
    font-size: 11.5px;
  }

  .pi-full {
    width: 100%;
  }

  .pi-style-metrics {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }

  .pi-style-metrics.single-metric {
    grid-template-columns: minmax(0, 1fr);
  }

  .pi-style-toggles {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px;
  }

  .pi-align-row {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 4px;
  }

  .pi-align-row button.pi-icon-btn {
    width: 100%;
    min-width: 0;
  }

  .pi-two-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
  }

  .pi-span-full {
    grid-column: 1 / -1;
  }

  .pi-add-row {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 5px;
  }

  .pi-stack {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .pi-disclosure summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    cursor: pointer;
    list-style: none;
    user-select: none;
  }

  .pi-disclosure summary::-webkit-details-marker {
    display: none;
  }

  .pi-disclosure summary::after {
    content: '▸';
    font-size: 11px;
    color: var(--text-faint, #7d8899);
    margin-left: auto;
  }

  .pi-disclosure[open] summary::after {
    content: '▾';
  }

  .pi-disclosure[open] > :not(summary) {
    margin-top: 6px;
  }

  .pi-count-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 18px;
    height: 16px;
    padding: 0 5px;
    border-radius: 999px;
    border: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
    background: var(--glass-strong, rgba(255, 255, 255, 0.72));
    color: var(--text-muted, #556172);
    font-size: 10.5px;
    font-weight: 600;
  }

  .pi-hidden-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 140px;
    overflow-y: auto;
  }

  .pi-hidden-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
    padding: 2px 4px;
    border-radius: 4px;
    background: color-mix(in srgb, var(--text, #17202e) 3%, transparent);
  }

  .pi-hidden-name {
    min-width: 0;
    font-size: 12px;
    color: var(--text, #17202e);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>

<!-- Floating PowerPoint-style formatting bar for a selected print text item. -->
<script lang="ts">
  import Icon from '../../lib/ui/Icon.svelte';
  import './look.css';
  import type { FontId, TextStyle, TextToolbarProps } from './props';

  let {
    style,
    disabled = false,
    typed = false,
    onchange,
    onfield,
    onuselive,
    placement = 'above',
    onreset,
    onstylesimilar,
    ondone,
    canField = true,
  }: TextToolbarProps = $props();

  const PT_PER_MM = 72 / 25.4;
  const MM_PER_PT = 25.4 / 72;
  const MIN_PT = 4;
  const MAX_PT = 144;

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

  const ALIGNS: readonly { id: TextStyle['align']; label: string }[] = [
    { id: 'left', label: 'Align left' },
    { id: 'center', label: 'Align centre' },
    { id: 'right', label: 'Align right' },
  ];

  const LINE_PRESETS: readonly { value: number; label: string }[] = [
    { value: 1.1, label: 'Tight' },
    { value: 1.25, label: 'Normal' },
    { value: 1.45, label: 'Open' },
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

  function clampPt(pt: number): number {
    return Math.max(MIN_PT, Math.min(MAX_PT, pt));
  }

  function clampLineHeight(lh: number): number {
    return Math.max(0.8, Math.min(2.5, lh));
  }

  let rootEl = $state<HTMLDivElement>();
  export function rect() { return rootEl?.getBoundingClientRect(); }
  let colorTrigger = $state<HTMLButtonElement>();
  let moreTrigger = $state<HTMLButtonElement>();
  let alignBtns: (HTMLButtonElement | null)[] = [];
  let swatchBtns: (HTMLButtonElement | null)[] = [];

  let colorOpen = $state(false);
  let moreOpen = $state(false);
  let popoverAbove = $state(true);

  let sizeText = $state('');
  let sizeFocused = $state(false);
  let hexText = $state('');
  let hexFocused = $state(false);
  let lineText = $state('');
  let lineFocused = $state(false);

  const currentPt = $derived(style.size_mm * PT_PER_MM);
  const sizePtLabel = $derived(formatNum(currentPt, 1));
  const sizeMmLabel = $derived(formatNum(style.size_mm, 2));
  const normalizedColor = $derived(normalizeHex(style.color) ?? '#181818');
  const currentLineHeight = $derived(Number.isFinite(style.line_height) && style.line_height > 0 ? style.line_height : 1.25);
  const activeAlignIndex = $derived.by(() => {
    const idx = ALIGNS.findIndex((a) => a.id === style.align);
    return idx >= 0 ? idx : 0;
  });
  const activeSwatchIndex = $derived.by(() => {
    const idx = PRINT_COLORS.findIndex((c) => c.hex === normalizedColor);
    return idx >= 0 ? idx : 0;
  });

  $effect.pre(() => {
    if (!sizeFocused) sizeText = sizePtLabel;
  });

  $effect.pre(() => {
    if (!hexFocused) hexText = normalizedColor;
  });

  $effect.pre(() => {
    if (!lineFocused) lineText = formatNum(currentLineHeight, 2);
  });

  function updatePopoverDirection(trigger: HTMLElement | undefined) {
    if (!trigger) {
      popoverAbove = true;
      return;
    }
    const rect = trigger.getBoundingClientRect();
    popoverAbove = rect.top > 180;
  }

  function toggleColor() {
    if (disabled) return;
    moreOpen = false;
    if (!colorOpen) updatePopoverDirection(colorTrigger);
    colorOpen = !colorOpen;
  }

  function toggleMore() {
    if (disabled) return;
    colorOpen = false;
    if (!moreOpen) updatePopoverDirection(moreTrigger);
    moreOpen = !moreOpen;
  }

  function closePopovers(restoreFocus = false) {
    const returnTo = colorOpen ? colorTrigger : moreOpen ? moreTrigger : undefined;
    colorOpen = false;
    moreOpen = false;
    if (restoreFocus) returnTo?.focus();
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (!colorOpen && !moreOpen) return;
    if (rootEl && !rootEl.contains(event.target as Node)) {
      closePopovers(false);
    }
  }

  function onToolbarKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && (colorOpen || moreOpen)) {
      event.preventDefault();
      event.stopPropagation();
      closePopovers(true);
    }
  }

  function commitPt(pt: number) {
    const clamped = clampPt(pt);
    const nextMm = Number((clamped * MM_PER_PT).toFixed(3));
    if (Math.abs(nextMm - style.size_mm) > 1e-4) {
      onchange({ size_mm: nextMm });
    }
    sizeText = formatNum(clamped, 1);
  }

  function stepSize(direction: -1 | 1, shift: boolean) {
    if (disabled) return;
    const step = shift ? 2 : 0.5;
    const parsed = Number.parseFloat(sizeText);
    const base = Number.isFinite(parsed) ? parsed : currentPt;
    const snapped = Math.round((base + direction * step) * 2) / 2;
    commitPt(snapped);
  }

  function commitSizeInput() {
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
    if (Number.isFinite(parsed) && parsed > 0) {
      commitPt(parsed);
    } else {
      sizeText = sizePtLabel;
    }
  }

  function onSizeKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      stepSize(event.key === 'ArrowUp' ? 1 : -1, event.shiftKey);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      commitSizeInput();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      sizeText = sizePtLabel;
      (event.currentTarget as HTMLInputElement).blur();
    }
  }

  function selectColor(hex: string) {
    const clean = normalizeHex(hex);
    if (!clean || disabled) return;
    if (clean !== normalizedColor) onchange({ color: clean });
    hexText = clean;
  }

  function commitHexInput() {
    const clean = normalizeHex(hexText);
    if (clean) {
      selectColor(clean);
    } else {
      hexText = normalizedColor;
    }
  }

  function onSwatchKeydown(event: KeyboardEvent, index: number) {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % PRINT_COLORS.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index + PRINT_COLORS.length - 1) % PRINT_COLORS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = PRINT_COLORS.length - 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    selectColor(PRINT_COLORS[next].hex);
    swatchBtns[next]?.focus();
  }

  function onAlignKeydown(event: KeyboardEvent, index: number) {
    if (disabled || event.altKey || event.ctrlKey || event.metaKey) return;
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = (index + 1) % ALIGNS.length;
    else if (event.key === 'ArrowLeft') next = (index + ALIGNS.length - 1) % ALIGNS.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = ALIGNS.length - 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const chosen = ALIGNS[next];
    if (chosen && chosen.id !== style.align) onchange({ align: chosen.id });
    alignBtns[next]?.focus();
  }

  function commitLineHeight(next: number) {
    const clamped = Number(clampLineHeight(next).toFixed(2));
    if (Math.abs(clamped - currentLineHeight) > 1e-4) {
      onchange({ line_height: clamped });
    }
    lineText = formatNum(clamped, 2);
  }

  function stepLineHeight(direction: -1 | 1, shift: boolean) {
    if (disabled) return;
    const step = shift ? 0.2 : 0.05;
    const parsed = Number.parseFloat(lineText);
    const base = Number.isFinite(parsed) ? parsed : currentLineHeight;
    commitLineHeight(base + direction * step);
  }

  function commitLineInput() {
    const parsed = Number.parseFloat(lineText);
    if (Number.isFinite(parsed) && parsed > 0) {
      commitLineHeight(parsed);
    } else {
      lineText = formatNum(currentLineHeight, 2);
    }
  }

  function onLineKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      stepLineHeight(event.key === 'ArrowUp' ? 1 : -1, event.shiftKey);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      commitLineInput();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      lineText = formatNum(currentLineHeight, 2);
      (event.currentTarget as HTMLInputElement).blur();
    }
  }

  function keepTextFocus(event: PointerEvent) {
    event.preventDefault();
  }
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

<div
  bind:this={rootEl}
  class="pi-ui pi-toolbar"
  role="toolbar"
  tabindex="-1"
  data-placement={placement}
  aria-label="Text formatting"
  aria-disabled={disabled ? 'true' : undefined}
  data-testid="text-toolbar"
  onkeydown={onToolbarKeydown}
>
  {#if typed}
    <div class="pi-tb-status" role="status">
      <span class="pi-tb-status-dot" aria-hidden="true"></span>
      <span class="pi-tb-status-text">Typed, no longer updates</span>
      {#if onuselive}
        <button
          type="button"
          class="pi-btn pi-link"
          {disabled}
          title="Replace typed text with the live automatic value"
          onclick={onuselive}
        >
          Use live value
        </button>
      {/if}
    </div>
  {/if}

  <div class="pi-tb-row">
    <select
      class="pi-select pi-tb-font"
      aria-label="Font family"
      title="Font family"
      value={style.font}
      {disabled}
      onchange={(event) => onchange({ font: event.currentTarget.value as FontId })}
    >
      {#each FONTS as font (font.id)}
        <option value={font.id}>{font.label}</option>
      {/each}
    </select>

    <div
      class="pi-stepper pi-tb-size"
      class:pi-stepper-disabled={disabled}
      title={`Font size: ${sizePtLabel} pt (${sizeMmLabel} mm)`}
    >
      <button
        type="button"
        class="pi-step-btn"
        tabindex="-1"
        {disabled}
        aria-label="Decrease font size"
        title={`Smaller by 0.5 pt (Shift: 2 pt) · ${sizePtLabel} pt (${sizeMmLabel} mm)`}
        onpointerdown={keepTextFocus}
        onclick={(event) => stepSize(-1, event.shiftKey)}
      >
        −
      </button>
      <input
        type="text"
        inputmode="decimal"
        class="pi-step-input"
        bind:value={sizeText}
        {disabled}
        aria-label="Font size in points"
        title={`Font size: ${sizePtLabel} pt (${sizeMmLabel} mm)`}
        onfocus={() => { sizeFocused = true; }}
        onblur={() => { sizeFocused = false; commitSizeInput(); }}
        onkeydown={onSizeKeydown}
      />
      <span class="pi-step-unit" aria-hidden="true">pt</span>
      <button
        type="button"
        class="pi-step-btn"
        tabindex="-1"
        {disabled}
        aria-label="Increase font size"
        title={`Larger by 0.5 pt (Shift: 2 pt) · ${sizePtLabel} pt (${sizeMmLabel} mm)`}
        onpointerdown={keepTextFocus}
        onclick={(event) => stepSize(1, event.shiftKey)}
      >
        +
      </button>
    </div>

    <span class="pi-sep" aria-hidden="true"></span>

    <div class="pi-seg" role="group" aria-label="Text style">
      <button
        type="button"
        class="pi-seg-btn pi-seg-icon"
        aria-label="Bold"
        title="Bold"
        aria-pressed={style.bold}
        {disabled}
        onpointerdown={keepTextFocus}
        onclick={() => onchange({ bold: !style.bold })}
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
        aria-pressed={style.italic}
        {disabled}
        onpointerdown={keepTextFocus}
        onclick={() => onchange({ italic: !style.italic })}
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
        aria-pressed={style.underline}
        {disabled}
        onpointerdown={keepTextFocus}
        onclick={() => onchange({ underline: !style.underline })}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M7 5v6a5 5 0 0 0 10 0V5" />
          <path d="M5 19h14" />
        </svg>
      </button>
    </div>

    <div class="pi-tb-anchor">
      <button
        bind:this={colorTrigger}
        type="button"
        class="pi-btn pi-tb-color-btn"
        aria-label="Text colour"
        title={`Text colour (${normalizedColor})`}
        aria-haspopup="dialog"
        aria-expanded={colorOpen}
        {disabled}
        onpointerdown={keepTextFocus}
        onclick={toggleColor}
      >
        <span class="pi-tb-color-glyph" aria-hidden="true">
          <span class="pi-tb-color-letter">A</span>
          <span class="pi-tb-color-bar" style:background={normalizedColor}></span>
        </span>
      </button>

      {#if colorOpen}
        <div
          class="pi-popover pi-tb-popover pi-tb-color-pop"
          class:above={popoverAbove}
          class:below={!popoverAbove}
          role="dialog"
          aria-label="Text colour"
        >
          <div class="pi-tb-pop-label">Print-safe colours</div>
          <div class="pi-swatches" role="radiogroup" aria-label="Print-safe text colours">
            {#each PRINT_COLORS as swatch, index (swatch.hex)}
              <button
                bind:this={swatchBtns[index]}
                type="button"
                class="pi-swatch"
                role="radio"
                aria-checked={normalizedColor === swatch.hex}
                aria-label={swatch.name}
                title={`${swatch.name} (${swatch.hex})`}
                tabindex={index === activeSwatchIndex ? 0 : -1}
                style:--swatch-color={swatch.hex}
                onclick={() => { selectColor(swatch.hex); closePopovers(true); }}
                onkeydown={(event) => onSwatchKeydown(event, index)}
              ></button>
            {/each}
          </div>
          <div class="pi-custom-color">
            <input
              type="color"
              class="pi-color-native"
              aria-label="Custom text colour picker"
              title="Pick custom colour"
              value={normalizedColor}
              oninput={(event) => selectColor(event.currentTarget.value)}
            />
            <input
              type="text"
              class="pi-hex-input"
              aria-label="Custom text colour hex code"
              title="Hex colour code"
              bind:value={hexText}
              onfocus={() => { hexFocused = true; }}
              onblur={() => { hexFocused = false; commitHexInput(); }}
              onkeydown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.stopPropagation();
                  commitHexInput();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  hexText = normalizedColor;
                  closePopovers(true);
                }
              }}
            />
          </div>
        </div>
      {/if}
    </div>

    <span class="pi-sep" aria-hidden="true"></span>

    <div class="pi-seg" role="radiogroup" aria-label="Text alignment">
      {#each ALIGNS as opt, index (opt.id)}
        <button
          bind:this={alignBtns[index]}
          type="button"
          class="pi-seg-btn pi-seg-icon"
          role="radio"
          aria-checked={style.align === opt.id}
          aria-label={opt.label}
          title={opt.label}
          tabindex={!disabled && index === activeAlignIndex ? 0 : -1}
          {disabled}
          onpointerdown={keepTextFocus}
          onclick={() => { if (style.align !== opt.id) onchange({ align: opt.id }); }}
          onkeydown={(event) => onAlignKeydown(event, index)}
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

    <span class="pi-sep" aria-hidden="true"></span>

    <button
      type="button"
      class="pi-btn pi-tb-field"
      disabled={disabled || !canField}
      aria-label="Insert live field"
      title="Insert a live field that updates automatically"
      onpointerdown={keepTextFocus}
      onclick={event => { closePopovers(false); onfield(event.currentTarget); }}
    >
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M8 5c-2 0-2 1.5-2 3v1.5C6 11 5 12 4 12c1 0 2 1 2 2.5V16c0 1.5 0 3 2 3" />
        <path d="M16 5c2 0 2 1.5 2 3v1.5c0 1.5 1 2.5 2 2.5-1 0-2 1-2 2.5V16c0 1.5 0 3-2 3" />
      </svg>
      <span>Field</span>
    </button>

    <div class="pi-tb-anchor">
      <button
        bind:this={moreTrigger}
        type="button"
        class="pi-icon-btn pi-bordered"
        aria-label="More text options"
        title="Line spacing and text options"
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        {disabled}
        onpointerdown={keepTextFocus}
        onclick={toggleMore}
      >
        <Icon kind="more" />
      </button>

      {#if moreOpen}
        <div
          class="pi-popover pi-tb-popover pi-tb-more-pop"
          class:above={popoverAbove}
          class:below={!popoverAbove}
          role="dialog"
          aria-label="More text options"
        >
          <div class="pi-tb-more-row">
            <span class="pi-tb-pop-label">Line spacing</span>
            <div class="pi-stepper pi-tb-line-step">
              <button
                type="button"
                class="pi-step-btn"
                tabindex="-1"
                aria-label="Tighter line spacing"
                title="Tighter by 0.05 (Shift: 0.2)"
                onpointerdown={keepTextFocus}
                onclick={(event) => stepLineHeight(-1, event.shiftKey)}
              >
                −
              </button>
              <input
                type="text"
                inputmode="decimal"
                class="pi-step-input"
                aria-label="Line spacing"
                bind:value={lineText}
                onfocus={() => { lineFocused = true; }}
                onblur={() => { lineFocused = false; commitLineInput(); }}
                onkeydown={onLineKeydown}
              />
              <button
                type="button"
                class="pi-step-btn"
                tabindex="-1"
                aria-label="Looser line spacing"
                title="Looser by 0.05 (Shift: 0.2)"
                onpointerdown={keepTextFocus}
                onclick={(event) => stepLineHeight(1, event.shiftKey)}
              >
                +
              </button>
            </div>
          </div>

          <div class="pi-seg pi-tb-presets" role="group" aria-label="Line spacing presets">
            {#each LINE_PRESETS as preset (preset.label)}
              <button
                type="button"
                class="pi-seg-btn"
                aria-pressed={Math.abs(currentLineHeight - preset.value) < 0.02}
                onclick={() => commitLineHeight(preset.value)}
              >
                {preset.label}
              </button>
            {/each}
          </div>

          {#if onreset}<button type="button" class="pi-btn" {disabled} onclick={onreset}>Reset item</button>{/if}
          {#if onstylesimilar}<button type="button" class="pi-btn" {disabled} onclick={onstylesimilar}>Style similar</button>{/if}
          <p class="pi-note pi-tb-metric num">Print height: {sizeMmLabel} mm ({sizePtLabel} pt)</p>

          {#if typed && onuselive}
            <div class="pi-tb-more-foot">
              <button
                type="button"
                class="pi-btn pi-tb-full"
                onclick={() => { closePopovers(true); onuselive(); }}
              >
                Use live value
              </button>
            </div>
          {/if}
        </div>
      {/if}
    </div>
    {#if ondone}<button type="button" class="pi-btn" {disabled} title="Finish editing text" onpointerdown={keepTextFocus} onclick={ondone}>Done</button>{/if}
  </div>
</div>

<style>
  .pi-toolbar {
    position: relative;
    display: inline-flex;
    flex-direction: column;
    gap: 4px;
    width: max-content;
    max-width: calc(100vw - 16px);
    padding: 4px 6px;
    border-radius: var(--radius-sm, 8px);
    border: 1px solid var(--hairline, rgba(23, 32, 46, 0.14));
    background: var(--panel-opaque, #ffffff);
    box-shadow: var(--glass-shadow, 0 10px 30px rgba(31, 45, 80, 0.16));
    pointer-events: auto;
  }

  .pi-tb-status {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 1px 2px 4px;
    border-bottom: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
    font-size: 11.5px;
    color: var(--warning, #a96800);
  }

  .pi-tb-status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--warning, #a96800);
    flex: none;
  }

  .pi-tb-status-text {
    white-space: nowrap;
  }

  .pi-tb-status :global(.pi-link) {
    margin-left: auto;
  }

  .pi-tb-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
  }

  .pi-tb-font {
    width: 124px;
    flex: 0 1 124px;
  }

  .pi-tb-size {
    width: 96px;
    flex: none;
  }

  .pi-tb-anchor {
    position: relative;
    display: inline-flex;
    flex: none;
  }

  .pi-toolbar button.pi-tb-color-btn {
    width: 30px;
    padding: 0;
  }

  .pi-tb-color-glyph {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    line-height: 1;
    gap: 1px;
  }

  .pi-tb-color-letter {
    font-size: 12px;
    font-weight: 650;
  }

  .pi-tb-color-bar {
    width: 14px;
    height: 3px;
    border-radius: 1px;
    border: 1px solid color-mix(in srgb, var(--text, #17202e) 25%, transparent);
  }

  .pi-toolbar button.pi-tb-field {
    padding: 0 7px;
  }

  .pi-tb-popover {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;
  }

  .pi-tb-popover.above {
    bottom: calc(100% + 8px);
  }

  .pi-tb-popover.below {
    top: calc(100% + 8px);
  }

  .pi-tb-color-pop {
    left: 50%;
    transform: translateX(-50%);
    width: 220px;
  }

  .pi-tb-more-pop {
    right: 0;
    width: 210px;
  }

  .pi-tb-pop-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted, #556172);
  }

  .pi-tb-more-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .pi-tb-line-step {
    width: 90px;
  }

  .pi-tb-presets {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    width: 100%;
  }

  .pi-tb-metric {
    font-size: 11px;
  }

  .pi-tb-more-foot {
    padding-top: 6px;
    border-top: 1px solid var(--hairline, rgba(23, 32, 46, 0.1));
  }

  .pi-toolbar button.pi-tb-full {
    width: 100%;
  }
</style>

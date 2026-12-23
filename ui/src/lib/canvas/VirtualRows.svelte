<script lang="ts" generics="T extends { id: string }">
  import { onMount, tick, type Snippet } from 'svelte';
  import { rowWindow } from '../virtual-rows';
  let { items, columns, row, empty }: { items: T[]; columns: number; row: Snippet<[T, number]>; empty: Snippet } = $props();
  let body: HTMLTableSectionElement;
  let scrollHost: HTMLElement;
  let scroll = $state(0), height = $state(600), rowHeight = $state(30);
  const window = $derived(rowWindow(items.length, scroll, height, rowHeight));
  function read() { if (scrollHost) { scroll = scrollHost.scrollTop; height = scrollHost.clientHeight; } }
  export async function reveal(id: string) {
    const index = items.findIndex(item => item.id === id);
    if (index < 0 || !scrollHost) return;
    if (index < window.start || index >= window.end) {
      scrollHost.scrollTop = index * rowHeight;
      read(); await tick();
    }
  }
  onMount(() => {
    scrollHost = body.closest('.list')!;
    read();
    const first = body.querySelector<HTMLElement>('tr:not([aria-hidden])');
    if (first) rowHeight = first.getBoundingClientRect().height || rowHeight;
    scrollHost.addEventListener('scroll', read, { passive: true });
    const observer = new ResizeObserver(read); observer.observe(scrollHost);
    return () => { observer.disconnect(); scrollHost.removeEventListener('scroll', read); };
  });
</script>
<tbody bind:this={body}>
  {#if items.length}
    {#if window.before}<tr aria-hidden="true"><td colspan={columns} style:height="{window.before}px" style:padding="0" style:border="0"></td></tr>{/if}
    {#each items.slice(window.start, window.end) as item, index (item.id)}{@render row(item, window.start + index)}{/each}
    {#if window.after}<tr aria-hidden="true"><td colspan={columns} style:height="{window.after}px" style:padding="0" style:border="0"></td></tr>{/if}
  {:else}{@render empty()}{/if}
</tbody>

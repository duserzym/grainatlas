<script lang="ts">
  import {screenPageMarkup} from '../../lib/print-screen-markup';
  import {untrack} from 'svelte';
  import type { ItemPage, PageItem } from '../../lib/page-items/types';
  let { page, draft, editing }: { page: ItemPage; draft: Record<string, Partial<PageItem>>; editing: string | null } = $props();
  let host: HTMLDivElement;
  type Entry = { node: SVGGraphicsElement; item: PageItem; transform: string };
  let nodes = $state.raw(new Map<string, Entry>());
  let changed = new Set<string>();
  let markup='';
  // SVG comes only from the print renderer, which escapes every user string.
  $effect(() => {
    const shown=screenPageMarkup(page.svg),replaced=markup!==shown;
    if(replaced){host.innerHTML=shown;markup=shown;}
    const prior=untrack(()=>nodes);
    const items = new Map(page.items.map(item => [item.id, item]));
    const next = new Map<string, Entry>();
    for (const node of host.querySelectorAll<SVGGraphicsElement>('[data-page-item]')) {
      const id = node.getAttribute('data-page-item')!;
      const item = items.get(id);
      if (item) next.set(id, { node, item, transform: !replaced ? prior.get(id)?.transform ?? node.getAttribute('transform') ?? '' : node.getAttribute('transform') ?? '' });
    }
    if(replaced)changed=new Set();nodes=next;
  });
  $effect(() => {
    const next = new Set([...Object.keys(draft), ...(editing ? [editing] : [])]);
    for (const id of new Set([...changed, ...next])) {
      const entry = nodes.get(id); if (!entry) continue;
      const { node, item: base, transform } = entry, patch = draft[id];
      const visibility=editing === id || !!patch && ['text', 'grainlabel', 'line', 'rect'].includes(base.kind) ? 'hidden' : '';
      if(node.style.visibility!==visibility)node.style.visibility=visibility;
      if (patch) {
        const item = { ...base, ...patch };
        const value=`translate(${item.x} ${item.y}) rotate(${item.rotation ?? 0}) scale(${base.w > 0 ? item.w / base.w : 1} ${base.h > 0 ? item.h / base.h : 1}) rotate(${-(base.rotation ?? 0)}) translate(${-base.x} ${-base.y}) ${transform}`;
        if(node.getAttribute('transform')!==value)node.setAttribute('transform',value);
      } else if(node.getAttribute('transform')!==transform)node.setAttribute('transform',transform);
    }
    changed = next;
  });
</script>
<div bind:this={host} class="measured-layer" aria-hidden="true"></div>
<style>
 .measured-layer{position:absolute;inset:0;pointer-events:none;}
 .measured-layer :global(svg){width:100%;height:100%;overflow:visible;}
</style>

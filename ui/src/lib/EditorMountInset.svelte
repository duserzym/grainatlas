<script lang="ts">
  import { readImageEdits, emptyImageEdits, levelsLut } from './image-edits';
  import { isHosted } from '@lab/bridge';
  import type { ComponentProps } from 'svelte';
  import MountInset from '../components/MountInset.svelte';
  import { defaultEditorInset } from './mount-inset';
  import { mountName } from './mount-inset-header';
  import { app } from './store.svelte';

  let props: Pick<ComponentProps<typeof MountInset>, 'current' | 'tiles' | 'lut' | 'view' | 'frame' | 'allAreasClickable' | 'currentPictureOnly' | 'onarea'> = $props();
  const recipes=$derived(readImageEdits(app.project?.image_edits));
  const resolved=new Map<string,{key:string;lut:Promise<Uint8Array>}>();
  let luts=$state<Record<string,Uint8Array>>({});
  $effect(()=>{
    const current=props.current, lut=props.lut;
    // Only snapshot the small tone and Levels records, never project geometry.
    const requests=Object.entries(app.tone).map(([id,tone])=>({id,tone:$state.snapshot(tone),levels:$state.snapshot(recipes?.areas[id]?.levels)}));
    let cancelled=false;
    void app.core.then(async core=>{
      const entries=await Promise.all(requests.map(async({id,tone,levels})=>{
        if(id===current)return [id,lut] as const;
        const key=JSON.stringify([tone,levels]);
        if(resolved.get(id)?.key!==key)resolved.set(id,{key,lut:core.toneLut(tone).then(l=>levelsLut(l,{...emptyImageEdits(),levels}))});
        return [id,await resolved.get(id)!.lut] as const;
      }));
      if(!cancelled)luts=Object.fromEntries(entries);
    });return()=>{cancelled=true;};
  });
  const mountLabel = $derived(mountName(isHosted() ? app.sync.status?.mount_label : null, app.remote?.atlas.name, app.project?.name));
  const mosaics = $derived(Object.fromEntries(Object.entries(app.stitched).flatMap(([id, s]) => s?.mosaic ? [[id, s.mosaic]] : [])));
  const selected = $derived.by(() => {
    const ids = new Set(app.selection);
    return ids.size ? app.spots.filter(s => ids.has(s.id)) : [];
  });
  // Initialise once per tab, not on resize or when switching editor screens.
  $effect(() => {
    if (!app.mountInset) app.mountInset = defaultEditorInset(window.innerWidth);
  });
</script>

{#if app.project?.areas.length}
  <MountInset {...props} {luts} areas={app.project.areas} {mosaics} {selected} {mountLabel} bind:editorInset={app.mountInset} />
{/if}

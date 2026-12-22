<script lang="ts">
  import { toneWork } from './tone-work';
  import { toneTables } from './tone-table';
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
  let pictureActive=$state(false);
  const pictureWork = {}, owners = new Map<string,object>();
  $effect(()=>{
    if (!pictureActive || app.mountInset?.collapsed || !['area','canvas'].includes(app.screen)) return;
    const current=props.current, lut=props.lut, tones=Object.entries(app.tone), edits=recipes;
    const coreReady=app.core;
    let cancelled=false;
    const cancelRequests: (() => void)[] = [];
    toneWork.defer(pictureWork, () => {
      // Snapshot only once at release/idle; a slider event reads no other area's fields.
      const requests=tones.map(([id,tone])=>({id,tone:$state.snapshot(tone),levels:$state.snapshot(edits?.areas[id]?.levels)}));
      void coreReady.then(async core=>{
        if(cancelled)return;
        const tables=toneTables(core);
        const entries=await Promise.all(requests.map(async({id,tone,levels})=>{
          if(id===current)return [id,lut] as const;
          const key=JSON.stringify([tone,levels]);
          if(resolved.get(id)?.key!==key) {
            const owner=owners.get(id)??{};owners.set(id,owner);
            let done=false;
            const mapped=new Promise<Uint8Array>((resolve,reject)=>tables.set(owner,tone,lut=>{done=true;resolve(lut);},reject));
            cancelRequests.push(()=>{tables.cancel(owner);if(!done && resolved.get(id)?.key===key)resolved.delete(id);});
            resolved.set(id,{key,lut:mapped.then(l=>levelsLut(l,{...emptyImageEdits(),levels}))});
          }
          return [id,await resolved.get(id)!.lut] as const;
        }));
        if(!cancelled) {
          const latest=Object.fromEntries(entries);
          if(toneWork.active)toneWork.defer(pictureWork,()=>{if(!cancelled)luts=latest;});
          else luts=latest;
        }
      }).catch(()=>{ /* Retain the displayed inset on a failed/cancelled table request. */ });
    });
    return()=>{cancelled=true;toneWork.cancel(pictureWork);cancelRequests.forEach(cancel=>cancel());};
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
  <MountInset {...props} {luts} onpictureactive={active=>pictureActive=active} areas={app.project.areas} {mosaics} {selected} {mountLabel} bind:editorInset={app.mountInset} />
{/if}

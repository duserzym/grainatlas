<script lang="ts">
  import {onDestroy} from 'svelte';
  import { bindScreenImages } from '../lib/print-screen-images';
  import { screenPage } from '../lib/print-page-urls';
  let { src, width, height, alt = '', class: className = '', ...attributes }: {src: string; width?: number; height?: number; alt?: string; class?: string; [key: string]: unknown} = $props();
  let host = $state<HTMLDivElement>();
  const entry = $derived(screenPage(src));
  const aspect = $derived(entry?.svg.match(/viewBox=["']\s*0\s+0\s+([\d.]+)\s+([\d.]+)/)?.slice(1).join(' / '));
  let releaseMounted=()=>{};
  onDestroy(()=>releaseMounted());
  $effect(() => {
    if (!entry || !host) return;
    // Core-generated, escaped markup. A shadow root isolates SVG ids and styles
    // between page thumbnails and allows shared blob image references.
    const root = host.shadowRoot ?? host.attachShadow({mode:'open'});
    let cancelled=false;
    const sharp=!!alt;
    // Build offscreen. The last decoded page stays mounted until this entire
    // replacement is ready, including images, labels and fonts.
    const staged=document.createElement('div');
    staged.innerHTML=`<style>:host{display:block}svg{width:100%;height:100%;display:block}image{image-rendering:auto}</style>${entry.svg}`;
    const show=async()=>{
      if(sharp) {
        const rect=host!.getBoundingClientRect();
        const svg=await entry.screen.complete(entry.svg,Math.max(1600,Math.ceil(Math.max(rect.width,rect.height)*devicePixelRatio)));
        if(cancelled)return;
        staged.innerHTML=`<style>:host{display:block}svg{width:100%;height:100%;display:block}image{image-rendering:auto}</style>${svg}`;
      }
      if(cancelled)return;
      const release=bindScreenImages(staged,entry.screen);
      if(cancelled){release();return;}
      root.replaceChildren(...staged.childNodes);
      releaseMounted();releaseMounted=release;
    };
    if(!root.childNodes.length) {
      const frame=document.createElement('div');
      frame.innerHTML=`<style>:host{display:block;background:white}svg{width:100%;height:100%;display:block}</style>${entry.svg}`;
      for(const image of frame.querySelectorAll('image'))image.remove();
      root.replaceChildren(...frame.childNodes);
    }
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting)) {observer.disconnect();void (sharp?show():entry.screen.pictures(entry.svg).then(show)).catch(error=>entry.screen.fail(error));}
    });
    observer.observe(host);
    let viewportTimer:ReturnType<typeof setTimeout>;
    const sharpen=()=>{
      if(!sharp)return;
      clearTimeout(viewportTimer);
      viewportTimer=setTimeout(()=>{
        const rect=host!.getBoundingClientRect();
        void entry.screen.ready(entry.svg,Math.max(1600,Math.ceil(Math.max(rect.width,rect.height)*devicePixelRatio)),()=>!cancelled).catch(error=>entry.screen.fail(error));
      },32);
    };
    window.addEventListener('print-viewport',sharpen);
    return ()=>{cancelled=true;observer.disconnect();clearTimeout(viewportTimer);window.removeEventListener('print-viewport',sharpen);};
  });
</script>
{#if entry}
  <div bind:this={host} class={className} role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true} style:aspect-ratio={aspect} style:width={width ? `${width}px` : undefined} style:height={height ? `${height}px` : undefined} {...attributes}></div>
{:else}
  <img {src} {width} {height} {alt} class={className} {...attributes} />
{/if}

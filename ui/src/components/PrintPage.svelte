<script lang="ts">
  import {isCancellation} from '../lib/cancellation';
  import {onDestroy} from 'svelte';
  import { bindScreenImages } from '../lib/print-screen-images';
  import { screenPage } from '../lib/print-page-urls';
  let { src, width, height, alt = '', class: className = '', ...attributes }: {src: string; width?: number; height?: number; alt?: string; class?: string; [key: string]: unknown} = $props();
  let host = $state<HTMLDivElement>();
  let ready = $state(false);
  $effect(()=>{void src;ready=false;});
  const entry = $derived(screenPage(src));
  const aspect = $derived(entry?.svg.match(/viewBox=["']\s*0\s+0\s+([\d.]+)\s+([\d.]+)/)?.slice(1).join(' / '));
  let releaseMounted=()=>{};
  onDestroy(()=>releaseMounted());
  $effect(() => {
    if (!host || (!entry && !alt) || !src) return;
    // Core-generated, escaped markup. A shadow root isolates SVG ids and styles
    // between page thumbnails and allows shared blob image references.
    const root = host.shadowRoot ?? host.attachShadow({mode:'open'});
    let cancelled=false;
    const sharp=!!alt;
    if(!entry) {
      // A page switch can briefly hand us the rail's tiny PNG before Layout
      // installs its page handle. Keep the old sharp DOM through that turn.
      // Legacy complete SVGs still decode atomically inside this same host.
      const controller=new AbortController();
      void (async()=>{
        const response=await fetch(src,{signal:controller.signal});
        if(!response.ok)throw new Error(`Print page: ${response.status}`);
        if(response.headers.get('content-type')?.startsWith('image/png'))return;
        const image=new Image();image.alt=alt;image.src=src;await image.decode();
        if(cancelled)return;
        const style=document.createElement('style');style.textContent=':host{display:block}img{width:100%;height:100%;display:block}';
        root.replaceChildren(style,image);releaseMounted();releaseMounted=()=>{};ready=true;
      })().catch(error=>{
        if(cancelled || isCancellation(error))return;
        const notice=document.createElement('p');notice.setAttribute('role','alert');notice.textContent=`Print page could not load: ${error instanceof Error ? error.message : String(error)}`;root.append(notice);
      });
      return ()=>{cancelled=true;controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));};
    }
    // Build offscreen. The last decoded page stays mounted until this entire
    // replacement is ready, including images, labels and fonts.
    const staged=document.createElement('div');
    // The rail paints a separate small page, never a second editable label.
    const decorative=(svg:string)=>svg.replace(/\sdata-spot-label(?:-box)?=(?:"[^"]*"|'[^']*')/g,'');
    if(!sharp)staged.innerHTML=`<style>:host{display:block}svg{width:100%;height:100%;display:block}image{image-rendering:auto}</style>${decorative(entry.svg)}`;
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
      ready=true;
      releaseMounted();releaseMounted=release;
    };
    if(!root.childNodes.length) {
      const frame=document.createElement('div');
      frame.innerHTML=`<style>:host{display:block;background:white}svg{width:100%;height:100%;display:block}</style>${sharp?entry.svg:decorative(entry.svg)}`;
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
{#if entry || alt}
  <div {...{alt}} bind:this={host} data-print-ready={ready} class={className} role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true} style:aspect-ratio={aspect} style:width={width ? `${width}px` : undefined} style:height={height ? `${height}px` : undefined} {...attributes}></div>
{:else}
  <img {src} {width} {height} {alt} data-print-ready={ready} onload={()=>ready=true} aria-hidden={alt ? undefined : true} class={className} {...attributes} />
{/if}

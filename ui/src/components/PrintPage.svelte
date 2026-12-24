<script lang="ts">
  import {screenPageMarkup} from '../lib/print-screen-markup';
  import {preparePrintZoom} from '../lib/print-zoom';
  import {isCancellation} from '../lib/cancellation';
  import {onDestroy,untrack} from 'svelte';
  import type {PrintScreen} from '../lib/print-screen';
  import type {PrintGesture} from '../lib/print-gesture';
  import type {PrintPageFrame} from '../lib/print-page-frame';
  import { bindScreenImages } from '../lib/print-screen-images';
  import { screenPage } from '../lib/print-page-urls';
  import {EMPTY_PRINT_THUMBNAIL} from '../lib/print-opening-pages';
  let { viewportReady = true, src, width, height, alt = '', frame, gesture, ondisplay=()=>{}, onready=()=>{}, class: className = '', ...attributes }: {viewportReady?:boolean; src: string; width?: number; height?: number; alt?: string; frame?:PrintPageFrame; gesture?:PrintGesture; ondisplay?:(label:string,source:string)=>void; onready?:(ready:boolean)=>void; class?: string; [key: string]: unknown} = $props();
  let host = $state<HTMLDivElement>();
  let ready = $state(false),shownSrc=$state(''),shownLabel=$state('');
  const settled=$derived(viewportReady && ready && shownSrc===src && shownLabel===alt);
  $effect(()=>{onready(settled);ondisplay(shownLabel,shownSrc);});
  const label=$derived(!settled && shownLabel && shownLabel!==alt ? `${shownLabel}; preparing ${alt}` : alt);
  const entry = $derived(screenPage(src));
  const aspect = $derived(entry?.svg.match(/viewBox=["']\s*0\s+0\s+([\d.]+)\s+([\d.]+)/)?.slice(1).join(' / '));
  let releaseMounted=()=>{};
  let mountedMarkup='',mountedScreen:PrintScreen|undefined;
  onDestroy(()=>releaseMounted());
  $effect(() => {
    if (!host) return;
    const inputs={host,src,alt,entry,frame,gesture};
    return untrack(()=>{
    const {host,src,alt,entry,frame,gesture}=inputs;
    // Core-generated, escaped markup. A shadow root isolates SVG ids and styles
    // between page thumbnails and allows shared blob image references.
    const root = host.shadowRoot ?? host.attachShadow({mode:'open'});
    const requestedSrc=src,requestedLabel=alt;
    const gate=gesture,slot={};
    const swap=(install:()=>void)=>gate ? gate.defer(slot,()=>{if(!cancelled)install();}) : install();
    let releaseStaged:()=>void=()=>{};
    ready=false;
    if(!root.childNodes.length && alt) {
      const retained=untrack(()=>frame?.mount(root));
      if(retained){releaseMounted();releaseMounted=retained.release;shownLabel=retained.label;}
    }
    if(!src)return;
    const committed=()=>{shownSrc=requestedSrc;shownLabel=requestedLabel;ready=true;};
    let cancelled=false;
    const sharp=!!alt;
    if(sharp && src===EMPTY_PRINT_THUMBNAIL)return;
    if(!entry) {
      // A page switch can briefly hand us the rail's tiny PNG before Layout
      // installs its page handle. Keep the old sharp DOM through that turn.
      // Legacy complete SVGs still decode atomically inside this same host.
      const controller=new AbortController();
      void (async()=>{
        const response=await fetch(src,{signal:controller.signal});
        if(!response.ok)throw new Error(`Print page: ${response.status}`);
        if(sharp && response.headers.get('content-type')?.startsWith('image/png'))return;
        const image=new Image();image.alt=alt;image.src=src;await image.decode();
        if(cancelled)return;
        const style=document.createElement('style');style.textContent=':host{display:block}img{width:100%;height:100%;display:block}';
        swap(()=>{root.replaceChildren(style,image);releaseMounted();releaseMounted=()=>{};mountedMarkup='';mountedScreen=undefined;committed();});
      })().catch(error=>{
        if(cancelled || isCancellation(error))return;
        const notice=document.createElement('p');notice.setAttribute('role','alert');notice.textContent=`Print page could not load: ${error instanceof Error ? error.message : String(error)}`;root.append(notice);
      });
      return ()=>{cancelled=true;gate?.forget(slot);controller.abort(new DOMException('Operation cancelled or superseded', 'AbortError'));};
    }
    // Build offscreen. The last decoded page stays mounted until this entire
    // replacement is ready, including images, labels and fonts.
    const staged=document.createElement('div');
    // The rail paints a separate small page, never a second editable label.
    const decorative=(svg:string)=>svg.replace(/\sdata-spot-label(?:-box)?=(?:"[^"]*"|'[^']*')/g,'');
    const style='<style>:host{display:block}svg{width:100%;height:100%;display:block}image{image-rendering:auto}</style>';
    const rect=host.getBoundingClientRect();
    const pixels=sharp?Math.max(1600,Math.ceil(Math.max(rect.width,rect.height)*devicePixelRatio)):160;
    const install=(svg:string)=>{
      if(cancelled)return;
      if(svg.includes('data-print-deferred-sheet='))throw new Error('The labelled print sheet is not ready.');
      const shown=screenPageMarkup(svg),markup=style+(sharp?shown:decorative(shown));
      // A deferred handle becoming a labelled handle is the same frame. Keep
      // its DOM and subscriptions instead of parsing/binding it a second time.
      if(markup===mountedMarkup){
        if(entry.screen!==mountedScreen){
          const release=bindScreenImages(root,entry.screen);
          releaseMounted();releaseMounted=release;mountedScreen=entry.screen;
          if(sharp)untrack(()=>frame?.remember(markup,entry.screen,requestedLabel));
        }
        committed();return;
      }
      releaseStaged();
      staged.innerHTML=markup;
      const release=bindScreenImages(staged,entry.screen);
      releaseStaged=release;
      swap(()=>{
        root.replaceChildren(...staged.childNodes);
        releaseMounted();releaseMounted=release;
        releaseStaged=()=>{};
        mountedMarkup=markup;mountedScreen=entry.screen;
        if(sharp)untrack(()=>frame?.remember(markup,entry.screen,requestedLabel));
        committed();
      });
    };
    const show=()=>{
      const cached=entry.screen.resolved(entry.svg,pixels);
      if(cached!==undefined){install(cached);return Promise.resolve();}
      return entry.screen.complete(entry.svg,pixels).then(install);
    };
    // A new mode mounts the already decoded current page in this same turn.
    // Otherwise its shared last frame stays on screen until completion.
    if(sharp)void show().catch(error=>entry.screen.fail(error));
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting)) {observer.disconnect();if(!sharp)void show().catch(error=>entry.screen.fail(error));}
    });
    observer.observe(host);

    const sharpen=()=>{
      if(!sharp)return;
      {
        const rect=host!.getBoundingClientRect();
        void entry.screen.ready(entry.svg,Math.max(1600,Math.ceil(Math.max(rect.width,rect.height)*devicePixelRatio)),()=>!cancelled).catch(error=>entry.screen.fail(error));
      }
    };
    const releaseZoom=sharp?preparePrintZoom(host,entry.screen,entry.svg):()=>{};
    window.addEventListener('print-viewport',sharpen);
    return ()=>{cancelled=true;releaseZoom();gate?.forget(slot);releaseStaged();observer.disconnect();window.removeEventListener('print-viewport',sharpen);};
    });
  });
</script>
<div {...{alt:label}} bind:this={host} data-print-ready={settled} aria-busy={!settled} class={className} role={alt ? 'img' : undefined} aria-label={label || undefined} aria-hidden={alt ? undefined : true} style:aspect-ratio={aspect} style:width={width ? `${width}px` : undefined} style:height={height ? `${height}px` : undefined} {...attributes}></div>

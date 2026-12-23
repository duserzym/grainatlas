/** Mount the very image that decoded, rather than asking a fresh <img> to load
 * after the source band has already been erased for a drag preview. */
export function mountBandPicture(host:HTMLElement,value:{picture:HTMLImageElement;style:string}) {
  let current:HTMLImageElement;
  const install=(next:typeof value)=>{current=next.picture;current.alt='';if(current.style.cssText!==next.style)current.style.cssText=next.style;if(current.parentElement!==host)host.replaceChildren(current);};
  install(value);
  return {update:install,destroy(){if(current.parentElement===host)current.remove();}};
}

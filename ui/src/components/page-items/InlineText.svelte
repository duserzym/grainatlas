<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { PageItem, Run, TextStyle, FieldName } from '../../lib/page-items/types';
  import { defaultStyle, fontFamilies } from '../../lib/page-items/adapter';
  import { fieldLabels, humanizeItem } from '../../lib/page-items/presentation';
  import { fieldValues, runsFromDOM } from '../../lib/page-items/runs';
  let {item,values={},oncommit,oncancel,onstyle}:{item:PageItem;values?:Partial<Record<FieldName,string>>;oncommit:(runs:Run[],style:TextStyle)=>void;oncancel:()=>void;onstyle?:(style:TextStyle)=>void}=$props();
  let host:HTMLDivElement;
  let style=$state<TextStyle>(untrack(()=>({...defaultStyle,...item.style})));
  let finished=false,composing=false,pendingCommit=false;
  let baselineOffset=$state(0);
  const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const initial=untrack(()=>(item.runs??[{text:item.resolved??''}]).map(r=>'text'in r?esc(r.text).replaceAll('\n','<br>'):`<span data-field="${esc(r.field)}" contenteditable="false" title="Live ${esc(fieldLabels[r.field])}">${esc(fieldValue(r.field))}</span>`).join(''));
  function fieldValue(field:FieldName){return fieldValues(item,values)[field]??field;}
  export function finish(){if(finished)return;if(composing){pendingCommit=true;return;}finished=true;oncommit(runsFromDOM(host),style);}
  export function setStyle(patch:Partial<TextStyle>){style={...style,...patch};onstyle?.(style);host?.focus();}
  let savedRange:Range|undefined;
  export function rememberSelection(){const sel=getSelection();if(sel?.rangeCount&&host?.contains(sel.anchorNode))savedRange=sel.getRangeAt(0).cloneRange();}
  export function insertField(field:FieldName){host.focus();const sel=getSelection();const range=savedRange??(sel?.rangeCount?sel.getRangeAt(0):null);const chip=document.createElement('span');chip.dataset.field=field;chip.contentEditable='false';chip.textContent=fieldValue(field);chip.title=`Live ${fieldLabels[field]}`;
    if(range&&host.contains(range.commonAncestorContainer)){range.deleteContents();range.insertNode(chip);range.setStartAfter(chip);range.collapse(true);sel?.removeAllRanges();sel?.addRange(range);}else host.append(chip);savedRange=undefined;}
  function key(e:KeyboardEvent){e.stopPropagation();if(composing||e.isComposing)return;
    if(e.key==='Escape'){e.preventDefault();finished=true;oncancel();}
    else if((e.metaKey||e.ctrlKey)&&['b','i','u'].includes(e.key.toLowerCase())){e.preventDefault();const k=({b:'bold',i:'italic',u:'underline'} as const)[e.key.toLowerCase() as 'b'];setStyle({[k]:!style[k]});}
    else if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();finish();}
    else if(e.key==='Enter'){e.preventDefault();insertPlain('\n');}
  }
  function insertPlain(text:string){const sel=getSelection();if(!sel?.rangeCount)return;const range=sel.getRangeAt(0);if(!host.contains(range.commonAncestorContainer))return;range.deleteContents();const node=document.createTextNode(text);range.insertNode(node);range.setStartAfter(node);range.collapse(true);sel.removeAllRanges();sel.addRange(range);}
  function paste(e:ClipboardEvent){e.preventDefault();insertPlain(e.clipboardData?.getData('text/plain')??'');}
  onMount(()=>{const canvas=document.createElement('canvas'),context=canvas.getContext('2d');if(context&&item.lines?.[0]){context.font=`${style.italic?'italic ':''}${style.bold?'700':'400'} ${style.size_mm*6}px ${fontFamilies[style.font]}`;const metrics=context.measureText('Mg');const ascent=metrics.fontBoundingBoxAscent,descent=metrics.fontBoundingBoxDescent;if(Number.isFinite(ascent+descent))baselineOffset=(item.lines[0].baseline-item.y)*6-ascent-(style.size_mm*6*style.line_height-ascent-descent)/2;}host.innerHTML=initial;host.focus();const range=document.createRange();range.selectNodeContents(host);range.collapse(false);const sel=getSelection();sel?.removeAllRanges();sel?.addRange(range);
    const outside=(e:PointerEvent)=>{if(!host.contains(e.target as Node)&&!(e.target as Element).closest('[data-text-edit-controls]'))finish();};document.addEventListener('pointerdown',outside,true);const focus=(e:FocusEvent)=>{if(!host.contains(e.target as Node)&&!(e.target as Element).closest('[data-text-edit-controls]'))finish();};document.addEventListener('focusin',focus,true);return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',focus,true);};
  });
</script>
<div bind:this={host} class="inline-text" role="textbox" aria-label={`Edit ${humanizeItem(item)}`} aria-multiline="true" tabindex="0" contenteditable="true" spellcheck="false" data-testid="page-item-text-editor"
 style={`position:absolute;left:${item.x*6}px;top:${item.y*6+baselineOffset}px;width:${item.w*6}px;min-height:${item.h*6}px;transform:rotate(${item.rotation??0}deg);transform-origin:0 ${-baselineOffset}px;font-family:${fontFamilies[style.font]};font-size:${style.size_mm*6}px;font-weight:${style.bold?700:400};font-style:${style.italic?'italic':'normal'};text-decoration:${style.underline?'underline':'none'};line-height:${style.line_height};color:${style.color};text-align:${style.align}`}
 onkeydown={key} onpointerdown={e=>{e.stopPropagation();const chip=(e.target as Element).closest('[data-field]');if(chip){e.preventDefault();host.focus();const range=document.createRange();range.selectNode(chip);const selection=getSelection();selection?.removeAllRanges();selection?.addRange(range);rememberSelection();}}} ondblclick={e=>e.stopPropagation()} onpaste={paste} ondrop={e=>{e.preventDefault();insertPlain(e.dataTransfer?.getData('text/plain')??'');}} onkeyup={rememberSelection} onpointerup={rememberSelection} oncompositionstart={()=>composing=true} oncompositionend={()=>{composing=false;rememberSelection();if(pendingCommit)queueMicrotask(finish);}}></div>
<style>
 .inline-text{box-sizing:border-box;margin:0;padding:0;border:0;outline:1px solid var(--accent);background:transparent;white-space:pre-wrap;overflow-wrap:break-word;user-select:text;-webkit-user-select:text;cursor:text;font-kerning:none;font-variant-ligatures:none;transform-origin:center;z-index:1000;}
 .inline-text :global([data-field]){background:var(--accent-soft);border-radius:2px;outline:1px solid var(--hairline);}
</style>

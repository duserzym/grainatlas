import {screenPageMarkup} from './print-screen-markup.ts';
/** Test oracle: compare painted vectors after page/editor wrapper transforms.
 * No application renderer or output writer imports this module. */
type Matrix=[number,number,number,number,number,number];
const identity:Matrix=[1,0,0,1,0,0];
function multiply(a:Matrix,b:Matrix):Matrix{return [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];}
function matrix(text:string):Matrix{
 let value=identity;
 for(const m of text.matchAll(/(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g)){
  const n=m[2].trim().split(/[\s,]+/).map(Number),r=n[0]*Math.PI/180;let next:Matrix;
  switch(m[1]){
   case 'matrix':next=n as Matrix;break;
   case 'translate':next=[1,0,0,1,n[0],n[1]??0];break;
   case 'scale':next=[n[0],0,0,n[1]??n[0],0,0];break;
   case 'rotate':next=[Math.cos(r),Math.sin(r),-Math.sin(r),Math.cos(r),0,0];if(n.length===3)next=multiply(multiply([1,0,0,1,n[1],n[2]],next),[1,0,0,1,-n[1],-n[2]]);break;
   case 'skewX':next=[1,0,Math.tan(r),1,0,0];break;
   default:next=[1,Math.tan(r),0,1,0,0];
  }
  value=multiply(value,next);
 }
 return value;
}
const decode=(s:string)=>s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,v:string)=>v[0]==='#'?String.fromCodePoint(v[1]==='x'?parseInt(v.slice(2),16):Number(v.slice(1))):({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[v]??v));
const inherited=new Set('fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit font-family font-size font-weight font-style font-kerning text-anchor dominant-baseline alignment-baseline text-decoration letter-spacing word-spacing visibility color paint-order'.split(' '));
const rounded=(n:number)=>Math.abs(n)<1e-10?0:Number(n.toFixed(9));
const numeric=(s:string)=>s.replace(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g,n=>String(rounded(Number(n))));
export function canonicalPrintPage(svg:string):string{
 const markup=screenPageMarkup(svg),resources=new Map<string,string>();
 // The engine numbers per-page mask/clip resources differently in eager and
 // on-demand renders. Compare their definitions and references, not those ids.
 for(const match of markup.matchAll(/<(?:clipPath|mask|pattern|linearGradient|radialGradient|filter|symbol)\b[^>]*\sid="([^"]+)"/g)){
  const id=decode(match[1]);if(!resources.has(id))resources.set(id,`resource${resources.size}`);
 }
 const references=(value:string)=>value.replace(/url\((['"]?)#([^)'"\s]+)\1\)/g,(_all,_quote,id)=>`url(#${resources.get(id)??id})`);
 type State={tag:string;matrix:Matrix;attrs:Record<string,string>;skip:boolean;item?:string;opacity:number;clip?:string};
 const stack:State[]=[{tag:'',matrix:identity,attrs:{},skip:false,opacity:1}],out:unknown[]=[];
 let paper:string|undefined;
 for(const token of markup.matchAll(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<\/?[\w:-]+\b(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+/g)){
  const text=token[0],parent=stack.at(-1)!;
  if(text.startsWith('<!--')||text.startsWith('<?'))continue;
  if(text.startsWith('</')){if(stack.length===1)throw Error('Invalid SVG closing element');stack.pop();continue;}
  if(!text.startsWith('<')){if(!parent.skip && ['text','tspan','textPath'].includes(parent.tag) && text)out.push(['text',decode(text)]);continue;}
  const tag=text.match(/^<([\w:-]+)/)?.[1];if(!tag)continue;
  const attrs:Record<string,string>={};for(const m of text.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))attrs[m[1]]=decode(m[2]??m[3]);
  if(tag==='svg' && paper===undefined)paper=numeric((attrs.viewBox??'').trim().replace(/[\s,]+/g,' '));
  const state:State={tag,matrix:multiply(parent.matrix,matrix(attrs.transform??'')),attrs:{...parent.attrs},skip:parent.skip||['style','metadata','title','desc'].includes(tag),opacity:parent.opacity*Number(attrs.opacity??1),item:attrs['data-page-item']??parent.item,clip:attrs['clip-path']??parent.clip};
  for(const [key,value] of Object.entries(attrs))if(inherited.has(key))state.attrs[key]=value;
  for(const declaration of (attrs.style??'').split(';')){const [key,...rest]=declaration.split(':');if(inherited.has(key.trim()))state.attrs[key.trim()]=rest.join(':').trim();}
  if(!state.skip && state.attrs.visibility!=='hidden' && !['svg','g','defs'].includes(tag)){
   const own:Record<string,string>={};
   for(const [key,value] of Object.entries(attrs)){
    if(inherited.has(key)||['transform','opacity','style','class','xmlns'].includes(key)||key.startsWith('xmlns:')||key.startsWith('aria-'))continue;
    if(tag==='image' && (/(?:^|:)href$/.test(key)||key.startsWith('data-')))continue;
    if(key==='data-displayed-layer')continue;
    own[key]=value;
   }
   const normalized:Record<string,string>={...state.attrs,...own};
   if(!['text','tspan','textPath'].includes(tag))for(const key of Object.keys(normalized))if(/^(?:font-|text-|letter-spacing|word-spacing|dominant-baseline|alignment-baseline)/.test(key))delete normalized[key];
   if(state.clip)normalized['clip-path']=state.clip;
   for(const [key,value]of Object.entries(normalized))normalized[key]=key==='id'?resources.get(value)??value:(tag==='use'&&/(?:^|:)href$/.test(key)&&value.startsWith('#')?`#${resources.get(value.slice(1))??value.slice(1)}`:references(value));
   // Font strings and user text are never numerically rounded.
   const attributes=Object.entries(normalized).sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>[key,/^(?:x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|width|height|d|points|font-size|letter-spacing|word-spacing|stroke-width|stroke-dasharray|stroke-dashoffset|stroke-opacity|fill-opacity|offset)$/.test(key)?numeric(value):value]);
   out.push([tag,state.matrix.map(rounded),rounded(state.opacity),state.item??'',attributes]);
  }
  if(!text.endsWith('/>'))stack.push(state);
 }
 if(stack.length!==1)throw Error('Invalid SVG nesting');
 return JSON.stringify({paper,primitives:out});
}

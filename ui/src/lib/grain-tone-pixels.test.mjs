// Port-free UI actions + the real wasm pixel core. All images are procedural.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parse, compileModule } from 'svelte/compiler';
import { flush as flushSync } from 'svelte/internal/client';
import ts from 'typescript';
import { deflateSync, inflateSync } from 'node:zlib';
import '../../../scripts/perf/store-loader.mjs';
import init, { Session, default_params } from './core/pkg/grainatlas.js';
import { neutralTone } from './bundle-tone.ts';
const { stitch } = await import('./actions.ts');
const { current } = await import('./store.svelte.ts');
await init({module_or_path:readFileSync(new URL('./core/pkg/grainatlas_bg.wasm',import.meta.url))});

function png() {
  const w=192,h=96,rows=Buffer.alloc((w+1)*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const grain=Math.floor(x/64),inside=x%64>=8&&x%64<56&&y>=16&&y<80;
    rows[y*(w+1)+x+1]=inside?Math.round([45,115,185][grain]+[12,25,35][grain]*Math.sin((x%64)/8)+((x+y)%3)):2;
  }
  const crc=bytes=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^(c&1?0xedb88320:0);}return(c^0xffffffff)>>>0;};
  const chunk=(name,data)=>{const b=Buffer.concat([Buffer.from(name),data]),n=Buffer.alloc(4),c=Buffer.alloc(4);n.writeUInt32BE(data.length);c.writeUInt32BE(crc(b));return Buffer.concat([n,b,c]);};
  const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
function decodeGray(bytes) {
  const png=Buffer.from(bytes);assert.equal(png.toString('ascii',1,4),'PNG');
  const w=png.readUInt32BE(16),h=png.readUInt32BE(20);assert.equal(png[24],8);
  const channels=({0:1,2:3,6:4})[png[25]];assert.ok(channels);const parts=[];
  for(let at=8;at<png.length;) {const n=png.readUInt32BE(at);if(png.toString('ascii',at+4,at+8)==='IDAT')parts.push(png.subarray(at+8,at+8+n));at+=n+12;}
  const raw=inflateSync(Buffer.concat(parts)),stride=w*channels,out=Buffer.alloc(stride*h);
  const paeth=(a,b,c)=>{const p=a+b-c,da=Math.abs(p-a),db=Math.abs(p-b),dc=Math.abs(p-c);return da<=db&&da<=dc?a:db<=dc?b:c;};
  for(let y=0;y<h;y++)for(let x=0;x<stride;x++) {
    const i=y*stride+x,a=x>=channels?out[i-channels]:0,b=y?out[i-stride]:0,c=y&&x>=channels?out[i-stride-channels]:0;
    const predictor=[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][raw[y*(stride+1)]];assert.notEqual(predictor,undefined);
    out[i]=(raw[y*(stride+1)+x+1]+predictor)&255;
  }
  return Uint8Array.from({length:w*h},(_,i)=>out[i*channels]);
}

function setup(t, {flagged=false,empty=false}={}) {
  let s=new Session('Synthetic grain tone');
  s.add_file('a/tile.png',png());s.add_file('a/positions.csv',new TextEncoder().encode('file,x_um,y_um,pixel_size_nm\ntile.png,0,0,1000\n'));
  const opened=JSON.parse(s.open_package()),info=opened.info;
  assert.equal(opened.status,'opened');
  const id=info.areas[0].id,p=JSON.parse(default_params());p.tone=neutralTone();
  p.photometric.model='none';p.photometric.background=false;
  Object.assign(p.segment,{work_scale:1,threshold:.05,smooth_px:0,open_px:0,close_px:0,split:false,
    flag_blocks:flagged,flag_slivers:false,flag_bubbles:false,flag_specks:false});
  const core={
    setGrains:async(id,g)=>s.set_grains(id,JSON.stringify(g)),
    stitch:async(id,p)=>JSON.parse(s.stitch(id,JSON.stringify(p),()=>{},()=>false)),
    recompute:async(id,p)=>JSON.parse(s.recompute(id,JSON.stringify(p),()=>{},()=>false)),
    preview:async(id,p,l)=>s.preview(id,JSON.stringify(p),l),
    retone:async(id,tone)=>JSON.parse(s.retone(id,JSON.stringify(tone))),
    projectJson:async()=>s.project_json(),
    segment:async(id,p,g,o)=>JSON.parse(s.segment(id,JSON.stringify(p),JSON.stringify(g),JSON.stringify(o))),
  };
  const app=current();
  app.sync.refreshAutomatic=()=>{};
  Object.assign(app,{pkg:info,project:JSON.parse(s.project_json()),params:{[id]:p},tone:{[id]:p.tone},core:Promise.resolve(core),
    grains:empty?{[id]:[]}: {},spots:[],syncedGrains:{},stitched:{},stitchSources:{},preview:{},live:{},liveKeys:{},liveBusy:{},pixelsVersion:0,rendering:0,drawLevel:0,
    settings:{...app.settings,outline_margin_um:0,outline_smooth:false},remote:null,bundle:null,toneState:{own:[],default:null},
    run:async(_name,fn)=>fn(()=>{}),persist:()=>{},persistDurably:async()=>true,checkpoint:()=>{}});
  const prev=globalThis.window;globalThis.window={setTimeout};
  t.after(()=>{for(const l of Object.values(app.live))clearTimeout(l.timer);globalThis.window=prev;s.free();});
  const pixels=()=>s.pyramid_tile(id,0,0,0).slice(8);
  const publish=()=>{
    const source=s.pyramid_tile(id,0,0,0),view=new DataView(source.buffer,source.byteOffset,8);
    const project=s.project_json();s.free();s=new Session('Synthetic published grain tone');s.load_project(project);
    s.load_bundle_area(id,view.getUint32(0,true),view.getUint32(4,true),source.slice(8));
    app.pkg=null;app.remote={readOnly:false};app.bundle={[id]:{sha256:app.stitched[id].mosaic.sha256,rawCurve:structuredClone(p.tone),rawDisplay:neutralTone()}};
    app.syncedGrains={};app.liveKeys={};
  };
  return {get s(){return s;},app,id,p,pixels,publish};
}

// Execute the real Svelte control handlers and App's live-render effect, without a DOM/port.
const source=readFileSync(new URL('../components/GrainToneControls.svelte',import.meta.url),'utf8');
const ast=parse(source,{modern:true}),elements=[];
function walk(node) {if(!node||typeof node!=='object')return;if(node.type==='RegularElement')elements.push(node);for(const value of Object.values(node)){if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')walk(value);}}
walk(ast.fragment);
const expression=(id,attr)=>{
  const el=elements.find(n=>n.attributes.some(a=>a.name==='data-testid'&&a.value?.[0]?.data===id));
  const a=el.attributes.find(a=>a.name===attr);const e=a.value.expression;return source.slice(e.start,e.end);
};
const script=ast.instance.content.body.filter(n=>n.type!=='ImportDeclaration').map(n=>source.slice(n.start,n.end)).join('\n').replace('$props()','props');
const appSource=readFileSync(new URL('../App.svelte',import.meta.url),'utf8');
const appAst=parse(appSource,{modern:true});
const watcher=appAst.instance.content.body.find(n=>appSource.slice(n.start,n.end).includes('const liveKeys = app.liveKeys'));
assert.ok(watcher,'exercise the real application render watcher');
const harness=`
import {liveKey,liveChanged as changed} from '${new URL('./actions.ts',import.meta.url).href}';
import {bundlePixels} from '${new URL('./bundle-tone.ts',import.meta.url).href}';
import {processingTone} from '${new URL('./tone-table.ts',import.meta.url).href}';
export function controls(initial,id,find) {
  const app=initial;let api;
  const liveChanged=id=>changed(id,0,app);
  const props={tone:app.tone[id],grains:app.grains[id]??[],disabled:false,canFind:true,onfind:find,onchange:()=>app.rememberTone(id,false)};
  const destroy=$effect.root(()=>{
    ${script}
    ${appSource.slice(watcher.start,watcher.end)}
    api={toggle:${expression('grain-norm','onchange')},strength:${expression('grain-norm-strength','oninput')},reference:${expression('grain-norm-reference','onchange')},feather:${expression('grain-norm-feather','oninput')},
      find:onfind,get unavailable(){return unavailable;}};
  });
  return Object.assign(api,{app,destroy});
}`;
const js=ts.transpileModule(harness,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
const compiled=compileModule(js,{filename:'grain-tone-ui.svelte.ts',generate:'client'}).js.code.replaceAll("'svelte/internal/client'",JSON.stringify(import.meta.resolve('svelte/internal/client')));
const {controls}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const number=value=>({currentTarget:{valueAsNumber:value}});
async function input(control,id,handler,event) {
  handler(event);flushSync();
  for(let i=0;i<100;i++) {flushSync();if(!control.app.liveBusy[id])return;await new Promise(r=>setTimeout(r,5));}
  const l=control.app.live[id];assert.fail(JSON.stringify({error:control.app.error,seq:l?.seq,settled:l?.settled,settling:!!l?.settling,previewing:l?.previewing}));
}

for(const published of [false,true])test(`actual Area handlers and render watcher update every grain-tone control (${published?'published':'fresh raw'})`,async t=>{
  const h=setup(t),{app,id}=h;assert.equal(await stitch(id,app),true);
  assert.equal(app.grains[id].filter(g=>!g.artifact).length,3);
  if(published)h.publish();
  const record=JSON.parse(h.s.project_json());
  const c=controls(app,id);t.after(()=>{c.app.live={};c.destroy();});flushSync();assert.equal(c.unavailable,false);
  const print=()=>{
    const params=JSON.stringify({enhance:{denoise:false,sharpen:false,strip:false}}),grains=JSON.stringify({[id]:c.app.grains[id]}),tones=JSON.stringify({[id]:c.app.tone[id]});
    const pages=JSON.parse(h.s.print_sheets(params,grains,tones)).pages.join('');
    h.s.print_sheets_with_edits(params,grains,tones,'');
    return {pages,preview:decodeGray(h.s.print_band_image(id,JSON.stringify([0,0,192,96]),tones))};
  };
  let before=h.pixels(),printed=print();
  for(const [handler,event] of [
    [c.toggle,{currentTarget:{checked:true}}],[c.strength,number(1)],
    [c.reference,{currentTarget:{value:app.grains[id][0].id}}],[c.feather,number(14)],
    [c.strength,number(.25)],
  ]) {
    await input(c,id,handler,event);
    assert.notDeepEqual(h.pixels(),before,'each actual UI input must change the displayed pyramid');before=h.pixels();
    assert.deepEqual(h.s.preview(id,JSON.stringify({...c.app.params[id],tone:c.app.tone[id]}),0).slice(8),before,'Area preview uses the same base pixels');
    assert.deepEqual(decodeGray(h.s.export_png(id,JSON.stringify(c.app.tone[id]))),before,'full exported pixels match Area');
    const next=print();assert.notEqual(next.pages,printed.pages,'printed sheet image changes with the control');
    assert.notDeepEqual(next.preview,printed.preview,'sheet preview changes with the control');printed=next;
  }
  await input(c,id,()=>{for(let i=0;i<40;i++)c.strength(number(i/40));c.strength(number(.7));});
  const last=h.pixels();await input(c,id,c.strength,number(.2));assert.notDeepEqual(h.pixels(),last);
  await input(c,id,c.strength,number(.7));assert.deepEqual(h.pixels(),last,'rapid drag ends at the same pixels as an independent render of the last value');
  before=h.pixels();
  await input(c,id,c.toggle,{currentTarget:{checked:false}});
  assert.notDeepEqual(h.pixels(),before,'disabling normalization restores the base image');
  if(published)assert.deepEqual(JSON.parse(h.s.project_json()),record,'published source record remains unchanged');
});

for(const published of [false,true])test(`no found grains: Find grains enables live tone (${published?'published':'raw'})`,async t=>{
  const h=setup(t,{empty:true}),{app,id}=h;assert.equal(await stitch(id,app),true);assert.equal(app.grains[id].length,0);if(published)h.publish();
  const {findGrainsInArea}=await import('./grain-finding.ts');
  const c=controls(app,id,()=>findGrainsInArea(c.app,id));t.after(()=>{c.app.live={};c.destroy();});flushSync();assert.equal(c.unavailable,true);
  const before=h.pixels();await input(c,id,c.toggle,{currentTarget:{checked:true}});assert.deepEqual(h.pixels(),before);
  await c.find();c.destroy();
  const next=controls(app,id);t.after(()=>{next.app.live={};next.destroy();});flushSync();assert.equal(next.unavailable,false);
  await input(next,id,next.toggle,{currentTarget:{checked:true}});assert.notDeepEqual(h.pixels(),before);
});

test('flagged detections cannot silently enable a no-op grain-tone group',async t=>{
  const h=setup(t,{flagged:true}),{app,id}=h;assert.equal(await stitch(id,app),true);
  assert.ok(app.grains[id].length>0);assert.ok(app.grains[id].every(g=>g.artifact));
  const c=controls(app,id);t.after(()=>{c.app.live={};c.destroy();});flushSync();assert.equal(c.unavailable,true);
  assert.match(source,/Flagged detections are excluded/);
  const before=h.pixels();await input(c,id,c.toggle,{currentTarget:{checked:true}});assert.deepEqual(h.pixels(),before);
});

test('eligibility and same-size outline edits invalidate real worker masks while grain tone is on',async t=>{
  const h=setup(t),{app,id}=h;await stitch(id,app);
  const c=controls(app,id);t.after(()=>{c.app.live={};c.destroy();});flushSync();
  await input(c,id,c.toggle,{currentTarget:{checked:true}});const normalized=h.pixels();
  const original=JSON.parse(JSON.stringify(app.grains[id]));
  await input(c,id,()=>{app.grains={...app.grains,[id]:original.map((g,i)=>i===0?{...g,artifact:'block'}:g)};});
  assert.notDeepEqual(h.pixels(),normalized,'a flagged grain is excluded on the very next frame');
  await input(c,id,()=>{app.grains={...app.grains,[id]:original};});assert.deepEqual(h.pixels(),normalized);
  const edited=JSON.parse(JSON.stringify(original));edited[0].polygon_um[0][0]+=12;
  assert.equal(edited[0].polygon_um.length,original[0].polygon_um.length);assert.deepEqual(edited[0].bbox_um,original[0].bbox_um);
  await input(c,id,()=>{app.grains={...app.grains,[id]:edited};});assert.notDeepEqual(h.pixels(),normalized);
});

test('one grain cannot be equalized to itself and offers an explicit explanation',async t=>{
  const h=setup(t),{app,id}=h;await stitch(id,app);app.grains={[id]:app.grains[id].slice(0,1)};
  const c=controls(app,id);t.after(()=>{c.app.live={};c.destroy();});flushSync();assert.equal(c.unavailable,true);
  assert.match(source,/Find at least two grains/);assert.match(source,/data-testid="grain-norm-find"/);
});

// Regression for the parent fix: the watcher must restart when project loading finishes.
test('the actual live watcher restarts after reactive loadingProject clears',async t=>{
  const h=setup(t),{app,id}=h;await stitch(id,app);app.loadingProject=true;
  const c=controls(app,id);t.after(()=>{app.loadingProject=false;c.app.live={};c.destroy();});flushSync();
  const before=h.pixels();await input(c,id,c.toggle,{currentTarget:{checked:true}});
  assert.deepEqual(h.pixels(),before,'loading defers rendering');
  await input(c,id,()=>{app.loadingProject=false;});
  assert.notDeepEqual(h.pixels(),before,'clearing loading must resubscribe and render the pending tone');
});

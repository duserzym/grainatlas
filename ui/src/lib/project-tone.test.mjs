import assert from 'node:assert/strict';
import test from 'node:test';
import '../../../scripts/perf/store-loader.mjs';
import { neutralTone, overlayFor } from './bundle-tone.ts';
import { readProjectTone, displayToneKey, toneOutliers } from './project-tone.ts';
import { pixelSignature, comparablePixelKey } from './sync-pixels.ts';
const { current } = await import('./store.svelte.ts');
const app = current();
const plain = value => JSON.parse(JSON.stringify(value));
function source() {
  return { uuid:'synthetic-tone', name:'Synthetic', package:{name:'Synthetic'}, settings:{}, upbdb:{mount_id:'mount'},
    areas:['a','b','c'].map(id=>({id,params:{tone:neutralTone(),segment:{},stitch:{},photometric:{},blend:{}},mosaic:{sha256:`pixels-${id}`,w:16,h:16,um_per_px:1}})),
    grainatlas_ui:{grains:{a:[{id:'g',number:7,label:'Grain A',centroid_um:[3,4]}]},spots:[{id:'s',name:'Spot A',area_id:'a',grain_id:'g',acquisition_id:'acq',x_um:3,y_um:4}],labels:[],tone:{c:neutralTone()}} };
}
function open(p=source()) {
  app.project=structuredClone(p);app.adopt(structuredClone(p));app.viewMode=true; // In-memory persistence in this test.
  for(const a of p.areas)app.tone[a.id]??=structuredClone(a.params.tone);
  app.clearHistory();return p;
}
test('own neutral survives carry, clearing, undo, redo and reopening without changing registered data',()=>{
  const p=source();p.grainatlas_ui.tone_defaults={own:['c'],default:null};
  const initial=open(p);
  assert.deepEqual(plain(app.toneState),{own:['c'],default:null});
  app.checkpoint();app.tone.a.exposure=-3.25;app.tone.a.contrast=180;app.rememberTone('a');
  assert.equal(app.tone.b.exposure,-3.25);assert.equal(app.tone.b.contrast,180);
  assert.equal(app.tone.c.exposure,0);assert.equal(app.toneState.own.includes('b'),false);
  const saved=app.fullProject();assert.deepEqual(saved.grainatlas_ui.tone_defaults.own,['c','a']);
  for(const k of ['grains','spots','labels'])assert.deepEqual(saved.grainatlas_ui[k],initial.grainatlas_ui[k]);
  assert.deepEqual(saved.upbdb,initial.upbdb);
  app.undo();assert.equal(app.tone.b.exposure,0);assert.equal(app.toneState.default,null);
  app.redo();assert.equal(app.tone.b.exposure,-3.25);
  app.clearToneDefault();assert.equal(app.tone.b.exposure,0);assert.equal(app.tone.a.exposure,-3.25);assert.equal(app.tone.c.exposure,0);
  app.undo();assert.equal(app.tone.b.exposure,-3.25);
  open(saved);assert.equal(app.tone.b.exposure,-3.25);assert.equal(app.tone.c.exposure,0);
  app.checkpoint();app.tone.b=neutralTone();app.rememberTone('b',false);
  assert.equal(app.toneState.default.exposure,-3.25);assert.equal(app.tone.b.exposure,0);
  const reset=app.fullProject();open(reset);assert.equal(app.tone.b.exposure,0);assert.ok(app.toneState.own.includes('b'));
});
test('carried display tone preserves per-area processing and grain references',()=>{
  const p=source();p.areas[1].params.tone={...neutralTone(),low_pct:3,clahe:true,grain_norm:{...neutralTone().grain_norm,reference:'g-local'}};
  open(p); // Base processing does not claim neutral display operators.
  assert.ok(!app.toneState.own.includes('b'));
  app.tone.b=structuredClone(p.areas[1].params.tone);
  app.tone.a={...neutralTone(),exposure:-4,low_pct:8,grain_norm:{...neutralTone().grain_norm,reference:'g-source'}};
  app.rememberTone('a');
  assert.equal(app.tone.b.exposure,-4);assert.equal(app.tone.b.low_pct,3);assert.equal(app.tone.b.clahe,true);
  assert.equal(app.tone.b.grain_norm.reference,'g-local');assert.equal(app.toneState.default.grain_norm.reference,null);
});
test('intent and project default travel with project JSON and sync keys, independently of pixel edits',()=>{
  open();const first=app.fullProject(),signature=pixelSignature(first);
  app.tone.a={...neutralTone(),exposure:-2};app.rememberTone('a');
  const saved=app.fullProject(),key=pixelSignature(saved);
  assert.notEqual(key,signature);assert.equal(comparablePixelKey(key),comparablePixelKey(JSON.stringify(JSON.parse(key))));
  const metadata=structuredClone(saved);metadata.grainatlas_ui.tone_defaults.default.exposure=-3;
  assert.notEqual(pixelSignature(metadata),key,'default-only changes schedule image project metadata sync');
  assert.deepEqual(readProjectTone(saved),saved.grainatlas_ui.tone_defaults);
});

test('unopened published areas inherit the current default over an older cached overlay',()=>{
  const p=source();p.grainatlas_ui.tone_defaults={own:['a'],default:{...neutralTone(),exposure:-3}};
  p.grainatlas_ui.bundle_tone={b:{curve:neutralTone(),display:{...neutralTone(),exposure:-1},on_sha256:'pixels-b'}};
  assert.equal(overlayFor(p,'b','pixels-b').display.exposure,-3);
  p.grainatlas_ui.tone_defaults.default=null;
  assert.equal(overlayFor(p,'b','pixels-b').display.exposure,0);
  p.grainatlas_ui.tone_defaults.own.push('b');
  assert.equal(overlayFor(p,'b','pixels-b').display.exposure,-1);
});


test('legacy neutral entries are unset while non-neutral and explicit neutral tones are retained',()=>{
  const p=source();p.grainatlas_ui.tone.a={...neutralTone(),gamma:1.42,exposure:-1.3};
  p.areas[1].params.tone.contrast=31;
  const original=structuredClone(p);
  assert.deepEqual(readProjectTone(p),{own:['a','b'],default:null});
  assert.deepEqual(p,original,'migration never rewrites saved tone values');
  p.grainatlas_ui.tone_defaults={own:['c'],default:null,carried:['c']};
  assert.deepEqual(readProjectTone(p),p.grainatlas_ui.tone_defaults,'explicit neutral ownership wins');
});

test('review pins a carried tone outside undo and image sync; unreviewed images still follow',t=>{
  const p=source();p.areas.push({...structuredClone(p.areas[0]),id:'d'});open(p);
  app.viewMode=false;
  const persist=t.mock.method(app,'persistPrintLabels',()=>{});
  const images=t.mock.method(app.sync,'imagesEdited',()=>{});
  app.checkpoint();app.tone.a.exposure=-3;app.rememberTone('a');
  const before=app.fullProject(),key=pixelSignature(before),history=app.historyRevision;
  images.mock.resetCalls();
  assert.equal(app.pinTone('b'),true);assert.equal(app.pinTone('b'),false);
  assert.equal(app.historyRevision,history);assert.equal(persist.mock.callCount(),1);assert.equal(images.mock.callCount(),0);
  assert.equal(pixelSignature(app.fullProject()),key,'provenance-only pin leaves effective pixels unchanged');
  assert.equal(comparablePixelKey(JSON.stringify(JSON.parse(key).map((a,i)=>i===0?{...a,tone_defaults:before.grainatlas_ui.tone_defaults}:a))),comparablePixelKey(key),'old signatures normalize ownership as metadata');
  assert.deepEqual(plain(app.toneState.carried),['b']);
  app.checkpoint();app.tone.c.exposure=-1;app.rememberTone('c');
  assert.equal(app.tone.b.exposure,-3);assert.equal(app.tone.d.exposure,-1);
  app.undo();app.undo();assert.equal(app.tone.b.exposure,-3);assert.ok(app.toneState.own.includes('b'));
  app.redo();app.redo();app.clearToneDefault();
  assert.equal(app.tone.b.exposure,-3);assert.equal(app.tone.d.exposure,0);
  const saved=app.fullProject();open(saved);assert.equal(app.tone.b.exposure,-3);assert.deepEqual(plain(app.toneState.carried),['b']);
  assert.deepEqual(saved.grainatlas_ui.grains,p.grainatlas_ui.grains);assert.deepEqual(saved.grainatlas_ui.spots,p.grainatlas_ui.spots);
  app.toneState.default={...neutralTone(),exposure:2};app.viewMode=true;
  assert.equal(app.pinTone('d'),false);assert.ok(!app.toneState.own.includes('d'));
});

test('neutral display adjustment clears a no-op default; area processing does not overwrite it',()=>{
  open();app.tone.a.exposure=-2;app.rememberTone('a');
  app.tone.b.low_pct=4;app.rememberTone('b',false);assert.equal(app.toneState.default.exposure,-2);
  app.tone.a=neutralTone();app.rememberTone('a');assert.equal(app.toneState.default,null);assert.ok(app.toneState.own.includes('a'));
});

test('sample apply preserves processing and registered data, confirms overwrites, and undoes in one step',()=>{
  const p=source();p.areas.forEach((a,i)=>{a.name=`Image ${i}`;a.sample=i<2?'Sample A':'Sample B';});
  p.grainatlas_ui.tone_defaults={own:['a','b','c'],default:null,carried:['b']};
  p.grainatlas_ui.tone={a:{...neutralTone(),exposure:-3,contrast:180,extended_range:true},b:{...neutralTone(),low_pct:4,clahe:true,grain_norm:{...neutralTone().grain_norm,reference:'local'}},c:{...neutralTone(),gamma:1.4}};
  open(p);const before=app.fullProject(),history=app.historyRevision;
  assert.deepEqual(app.toneApplication('a','sample').targets,['a','b']);
  assert.equal(app.toneApplication('a','sample').different,1);
  app.viewMode=false;assert.equal(app.applyTone('a','sample'),false,'different owned tone needs confirmation');
  app.viewMode=true;
  assert.equal(app.historyRevision,history);
  assert.equal(app.applyTone('a','sample',true),false,'read-only cannot apply even if confirmed');
  app.viewMode=false;
  assert.equal(app.applyTone('a','sample',true),true);
  assert.equal(app.historyRevision,history+1);
  assert.equal(displayToneKey(app.tone.b),displayToneKey(app.tone.a));
  assert.equal(app.tone.b.low_pct,4);assert.equal(app.tone.b.clahe,true);assert.equal(app.tone.b.grain_norm.reference,'local');
  assert.equal(app.tone.c.gamma,1.4);assert.ok(!app.toneState.carried?.includes('b'));
  assert.equal(app.toneState.default,null,'bulk copy does not change last-adjusted default');
  const saved=app.fullProject();
  for(const key of ['grains','spots','labels'])assert.deepEqual(saved.grainatlas_ui[key],before.grainatlas_ui[key]);
  assert.deepEqual(saved.upbdb,before.upbdb);
  app.undo();assert.deepEqual(plain(app.tone.b),before.grainatlas_ui.tone.b);assert.deepEqual(plain(app.toneState.carried),['b']);
  app.redo();assert.equal(app.tone.b.exposure,-3);
  assert.equal(app.applyTone('a','project',true),true);assert.equal(app.tone.c.exposure,-3);assert.equal(app.tone.c.gamma,1);
  assert.equal(app.applyTone('a','project',true),false,'identical owned tones are a no-op');
  open(app.fullProject());assert.equal(app.tone.c.exposure,-3);assert.deepEqual(plain(app.toneState.own),['a','b','c']);
});

test('bulk application owns unset matching tones including neutral, without adopting processing',()=>{
  open();app.tone.a.exposure=-2;app.rememberTone('a');
  const history=app.historyRevision;app.viewMode=false;
  assert.equal(app.toneApplication('a','project').overwrite,0);
  assert.equal(app.applyTone('a','project'),true);assert.equal(app.historyRevision,history+1);
  assert.deepEqual(plain(app.toneState.own),['a','b','c']);
  app.undo();assert.deepEqual(plain(app.toneState.own),['a']);
  open();app.viewMode=false;assert.equal(app.applyTone('a','project'),true);
  assert.deepEqual(plain(app.toneState.own),['a','b','c']);
  open(app.fullProject());assert.deepEqual(plain(app.toneState.own),['a','b','c']);
});

test('outliers compare metadata only, ignore processing, use effective defaults and deterministic ties',()=>{
  const p=source(), tones={a:neutralTone(),b:{...neutralTone(),clahe:true,low_pct:5},c:{...neutralTone(),exposure:-2}};
  const state={own:['a','b','c'],default:null};
  assert.deepEqual([...toneOutliers(p.areas,tones,state)],['c']);
  const a=structuredClone(tones.a);a.extended_range=true;assert.equal(displayToneKey(a),displayToneKey(tones.a));
  state.own=['a'];state.default={...neutralTone(),exposure:-3};
  assert.deepEqual([...toneOutliers(p.areas,tones,state)],['a']);
  assert.deepEqual([...toneOutliers(p.areas.slice(0,2),tones,{own:['a','b'],default:null})],[]);
  assert.deepEqual([...toneOutliers([p.areas[2],p.areas[0]],tones,{own:['a','c'],default:null})],['a']);
  assert.deepEqual([...toneOutliers([],{},state)],[]);
  const large=Array.from({length:4000},(_,i)=>({...p.areas[0],id:String(i)}));
  assert.equal(toneOutliers(large,{}, {own:[],default:neutralTone()}).size,0);
});

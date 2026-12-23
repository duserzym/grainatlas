import assert from 'node:assert/strict';
import test from 'node:test';
import '../../../scripts/perf/store-loader.mjs';
import {neutralTone} from './bundle-tone.ts';
const {tabs}=await import('./store.svelte.ts');

test('saving a partial published source retains unresident baked tones and overlays while carrying inherited display separately',t=>{
  const app=tabs.add(),raw={...neutralTone(),gamma:1.7},display={...neutralTone(),exposure:.4};
  t.after(()=>tabs.remove(app.id));
  app.project={schema_version:1,uuid:'invented-partial',name:'Invented',package:{name:'Invented',path:'',reader:'synthetic'},areas:['a','b'].map(id=>({id,name:id,sample:id,params:{tone:raw,segment:{},stitch:{},photometric:{},blend:{}},mosaic:{w:4,h:4,um_per_px:1,sha256:id}})),
    grainatlas_ui:{tone:{a:raw,b:raw},grains:{a:[],b:[]},spots:[],labels:[],bundle_tone:{b:{curve:neutralTone(),display:neutralTone(),on_sha256:'b'}}}};
  app.adopt(app.project);app.remote={readOnly:false,atlas:{areas:[{id:'a'},{id:'b'}]}};
  app.bundle=null;app.publishedAreas={a:{rawCurve:raw,rawDisplay:raw,sha256:'a'}};
  app.params.a.tone=neutralTone();app.tone={a:display};app.toneState={own:['a'],default:display};
  app.refreshInheritedTone();assert.equal(app.tone.b.gamma,1,'unresident pixels already include the raw gamma');
  const before=JSON.stringify(app.project),saved=app.fullProject(false);
  assert.equal(JSON.stringify(app.project),before);
  assert.deepEqual(saved.areas[1].params.tone,raw);
  assert.deepEqual(saved.grainatlas_ui.tone.b,raw);
  assert.deepEqual(saved.grainatlas_ui.bundle_tone.b,app.project.grainatlas_ui.bundle_tone.b);
  assert.equal(saved.grainatlas_ui.tone_defaults.default.exposure,.4);
  assert.equal(saved.grainatlas_ui.bundle_tone.a.display.exposure,.4);
});

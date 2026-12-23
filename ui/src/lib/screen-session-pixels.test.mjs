import assert from 'node:assert/strict';
import test from 'node:test';
import { flush } from 'svelte/internal/client';
import '../../../scripts/perf/store-loader.mjs';
const { current } = await import('./store.svelte.ts');
import { toneWork } from './tone-work.ts';
import { neutralTone } from './bundle-tone.ts';
import { pixelSignature } from './sync-pixels.ts';
import { screenPerformanceMount } from './screen-performance-fixture.ts';

test('session pixel signature never visits placements and defers 60 held tone changes, retaining exact final signature', t => {
  const app=current(),mount=screenPerformanceMount();
  app.pkg={};app.loadingProject=true;
  let placementVisits=0;
  const areas=mount.areas.map(a=>({...a,params:{tone:neutralTone()},mosaic:{...a.mosaic,sha256:a.id,um_per_px:1}}));
  for(const a of areas)Object.defineProperty(a,'placement',{enumerable:true,get(){placementVisits++;return {tiles:Array.from({length:100},(_,index)=>({index}))};}});
  app.project={uuid:'invented',areas,upbdb:{},package:{name:'invented'},grainatlas_ui:{},settings:{}};
  app.params=Object.fromEntries(app.project.areas.map(a=>[a.id,a.params]));
  app.stitched=Object.fromEntries(app.project.areas.map(a=>[a.id,{mosaic:a.mosaic}]));
  app.tone=Object.fromEntries(app.project.areas.map(a=>[a.id,neutralTone()]));

  t.after(()=>{toneWork.end();toneWork.flush();app.sync.dispose();});
  const expected=()=>pixelSignature({areas:app.project.areas,grainatlas_ui:{tone:app.tone,tone_defaults:app.toneState}});
  const original=app.sync.pixelKey;assert.equal(original,expected());
  toneWork.begin();flush();
  for(let i=1;i<=60;i++){app.tone['area-0'].exposure=i/100;flush();assert.equal(app.sync.pixelKey,original);}
  assert.equal(placementVisits,0);
  toneWork.end();flush();assert.equal(app.sync.pixelKey,expected());assert.notEqual(app.sync.pixelKey,original);
  assert.equal(placementVisits,0);
});

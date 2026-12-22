import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import '../../../scripts/perf/store-loader.mjs';
import { printBrowserFixture, sevenSamplePrintFixture } from '../../../scripts/perf/print-browser-fixture.mjs';
const { separatePage } = await import('./page-items/adapter.ts');
const { mockServer, server, projectId } = await import('../../e2e/print-fixture.ts');
const { initSync, Session } = await import('./core/pkg/grainatlas.js');
initSync({ module: readFileSync(new URL('./core/pkg/grainatlas_bg.wasm', import.meta.url)) });

test('both guide hooks draw native 0.35 mm rectangles within the sheet body', () => {
  const source = readFileSync(new URL('../components/page-items/PageItemsEditor.svelte', import.meta.url), 'utf8');
  const rect = source.match(/<rect class="guide"[^>]+\/>/)?.[0];assert.ok(rect);
  assert.match(source, /\.guide\{fill:var\(--accent\);pointer-events:none;\}/);
  const plan = {sheet_bodies:[{body_rect_mm:[8,35,200,270]}]}, page=0;
  for (const axis of ['x','y']) for (const bandSelection of [[],[{}]]) {
    const guide = {axis,at:50};
    const attrs = Object.fromEntries([...rect.matchAll(/([\w-]+)=\{([^}]+)\}/g)].map(([,name,expression])=>
      [name,new Function('guide','plan','page','bandSelection',`return ${expression}`)(guide,plan,page,bandSelection)]));
    assert.equal(attrs['data-testid'],bandSelection.length?'alignment-guide':'item-alignment-guide');
    assert.deepEqual([attrs.x,attrs.y,attrs.width,attrs.height],axis==='x'?[49.825,35,.35,235]:[8,49.825,192,.35]);
  }
});

test('separated page descriptions preserve full text and escape it without painting it twice', () => {
  const text='Scales differ; see each scale bar\nInvented <A> & B $&';
  const items=[{id:'fact.print.value',resolved:text},{id:'hidden',hidden:true,resolved:'Do not expose'}];
  const inside='<g data-page-items="1"><text>Painted fact</text></g>',overlay=`<svg>${inside}</svg>`;
  for (const svg of [`<svg><image/>${overlay}</svg>`,`<svg><image/>${inside}</svg>`]) {
    const split=separatePage(svg,{svg:overlay,items});assert.equal(split.separated,true);
    assert.ok(split.background.includes('<desc>Scales differ; see each scale bar\nInvented &lt;A&gt; &amp; B $&amp;</desc>'));
    assert.ok(!split.background.includes('Painted fact'));assert.ok(!split.background.includes('Do not expose'));
  }
});

test('seven-sample browser fixture has seven real area owners, matching published pixels and authoritative grains', async t => {
  const {project,pixels}=printBrowserFixture(),{record,areaSources}=sevenSamplePrintFixture(project);
  assert.equal(project.areas.length,1,'source fixture remains unchanged');
  assert.equal(record.areas.length,7);assert.equal(new Set(record.areas.map(a=>a.sample)).size,7);
  const routes=[],page={addInitScript:async()=>{},route:async(pattern,handler)=>routes.push({pattern,handler})};
  await mockServer(page,{saved:JSON.stringify(record),areaSources,syncOnSave:false});
  const request=async pathname=>{
    let reply;await routes[0].handler({request:()=>({method:()=>'GET',url:()=>server+pathname}),
      fulfill:async value=>{reply=value;}});return reply;
  };
  const atlas=(await request(`/atlas/projects/${projectId}/atlas.json`)).json;
  assert.equal(atlas.areas.length,7);
  const elements=(await request(`/v1/atlas/projects/${projectId}/elements`)).json;
  assert.equal(elements.grains.length,210);assert.equal(new Set(elements.grains.map(g=>g.id)).size,210);
  assert.equal(new Set(elements.grains.map(g=>g.sample)).size,7);
  const session=new Session('Seven invented sample areas');t.after(()=>session.free());
  session.load_project(JSON.stringify(record));
  for (const area of record.areas) {
    session.load_bundle_area(area.id,1600,2400,pixels);
    const published=atlas.areas.find(a=>a.id===area.id);
    assert.equal(published.sample,area.sample);assert.equal(published.uuid,area.uuid);
    assert.ok(elements.grains.filter(g=>g.area_id===area.id).every(g=>g.sample===area.sample));
    const path=`${published.path}/0/0_0.webp`,file=atlas.files.find(f=>f.path===path);assert.ok(file);
    const response=await request(`/atlas/projects/${projectId}/${path}`);
    assert.equal(response.body.length,file.size);assert.equal(response.contentType,'image/webp');
  }
  const ownership=JSON.parse(session.ownership(JSON.stringify(record.grainatlas_ui.grains),'{}'));
  assert.equal(ownership.samples.length,7);
  const result=JSON.parse(session.print_sheets(JSON.stringify({template:'strip',planner_version:3,paper:'tabloid',landscape:true,
    enhance:{denoise:false,sharpen:false}}),JSON.stringify(record.grainatlas_ui.grains),'{}'));
  const {sampleList}=await import('./strip-edit.ts');
  const samples=sampleList(result.plan);assert.equal(samples.length,7);
  assert.ok(samples.every(s=>s.grains===30));
});

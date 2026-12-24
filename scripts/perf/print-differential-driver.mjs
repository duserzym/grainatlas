// Local, invented-data differential driver. The control flow is extracted from
// the specified checkout's own Layout and StripEditor, not reimplemented here.
import './store-loader.mjs';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire(new URL('../../ui/package.json',import.meta.url));
const ts=require('typescript');
const lib=new URL('../../ui/src/lib/',import.meta.url);
const current=Object.assign({},...await Promise.all(['strip-edit','print-labels','page-items/model','print-defaults','print-presentation','print-planning','print-project','print-opening','print-ahead','print-cache'].map(async name=>import(new URL(name+'.ts',lib)))));
const section=(s,a,b)=>{const from=s.indexOf(a),to=s.indexOf(b,from);if(from<0||to<0)throw Error(`Missing driver section: ${a}`);return s.slice(from,to);};
const transpile=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;
export async function printDriver(root,wasm,project,{baseline=false}={}) {
 const source=readFileSync(!baseline && process.env.PRINT_DIFFERENTIAL_LAYOUT_SOURCE || new URL('ui/src/screens/Layout.svelte',root),'utf8');
 const editor=readFileSync(new URL('ui/src/components/StripEditor.svelte',root),'utf8');
 const modules=baseline?Object.assign({},...await Promise.all(['strip-edit','print-labels','page-items/model'].map(name=>import(new URL('ui/src/lib/'+name+'.ts',root))))):current;
 const session=new wasm.Session(project.name),ui=project.grainatlas_ui;
 const g=()=>JSON.stringify(app.grains),tone=()=>JSON.stringify(app.tone);
 const calls={plans:0,renders:0};
 const decode=bytes=>JSON.parse(new TextDecoder().decode(bytes));
 const core={loadProject:async text=>session.load_project(text),
  printSheets:async p=>{calls.plans++;return JSON.parse(baseline?session.print_sheets_with_edits(JSON.stringify(p),g(),tone(),''):session.print_sheets_lazy(JSON.stringify(p),g(),tone(),'',0));},
  printPlanRender:async(p,e,_g,_t,page=0)=>{calls.renders++;return JSON.parse(baseline?session.print_plan_render(JSON.stringify(p),JSON.stringify(e),g(),tone()):session.print_plan_lazy(JSON.stringify(p),JSON.stringify(e),g(),tone(),page));},
  printTask:async(id,action,page=0)=>{if(baseline && action==='accept')return new Uint8Array();return session.print_task(id,action,page);}};
 const app={id:11,project,spots:ui.spots,grains:ui.grains,printLabels:modules.readLabelOptions(ui),tone:ui.tone,readOnly:false,busy:null,live:{},stitched:{},params:{},core:Promise.resolve(core),checkpoint(){},persist(){},run:async(_label,fn)=>fn(()=>{})};
 // All pixels are constant invented intensities. This keeps exact PNG/export
 // comparisons inexpensive, without using a preview as an export source.
 session.load_project(JSON.stringify(project));
 for(const a of project.areas){const m=a.mosaic;session.load_bundle_area(a.id,m.w,m.h,new Uint8Array(m.w*m.h).fill(127));}
 const init=baseline?section(source,'  let sheet = $state<SheetParams>','  const template ='): 'let sheet=defaultPrintSheet(app.project);';
 const make=section(source,'  async function generateSheets()','  async function registration()')
  .replace(/const \{ liveIdle \} = await import\('\.\.\/lib\/actions'\);/,'const liveIdle=async()=>{};');
 const refresh=section(source,'  async function refreshLabels()','  $effect(');
 const store=section(source,'  function storeHistory()','  function replacePages(');
 const replay=section(editor,'  async function replay(','  async function restore(');
 const bindings={...current,...modules,app,core,calls,session,baseline,
  readDefault:()=>null,appStorage:{},printCache:{take:()=>null},
  printUiWork:{plans:0,installedPages:0},PrintTiming:class{step(){}finish(){}},
  printAhead:()=>({join:async()=>null}),takeWarmOpening:async()=>null,
  publishedPrintTones:a=>a.tone,preparePublishedPrintTones:async()=>{},requirePublishedAreas:async()=>{},
  printCutMatches:current.printCutMatches};
 const code=transpile(`
  const $state=Object.assign(v=>v,{snapshot:v=>structuredClone(v),raw:v=>v});
  const Date=class extends globalThis.Date {constructor(){super('2026-12-23T12:00:00.000Z');}};
  const savedPrint=readPrintEdits(app.project.print_sheets),defaultDesign=readItems(app.project.print_items);
  ${init}
  let style='sheets',sheetMode='grains',params={},orientation='auto',wholeScale='auto',grid=true,wholeArea='',spotText='15,20,25,30,35,50';
  let automaticPlan=null,sheets=null,whole=null,result=null,history=new StripHistory(),pageIdx=0;
  let plannedWith='',madeWith='',madeControls,renderedDisplay='',renderedGeometry='',savedDrops=[],refusedDrops=[],pending=false;
  let closed=false,destroyed=false,regenerateRequested=false,warmedScreen=null,screen=null,screenRetry=0;
  let displayRequest=0,displayFailure='',refreshPending=false,editorPending=false,compactEditing=false,editor={arrange:false};
  const opening=new PrintOpening(),stopOpening=()=>opening.cancel(),tick=async()=>{},stitchedIds=[];
  const itemEnginePending=false,stale=false,presentationReason='';
  const controls=()=>({sheet,style,sheetMode,spotText}),fingerprint=()=>JSON.stringify([sheet,style,app.project.sample_metadata,app.project.print_sheets,app.project.print_items]);
  ${!baseline && source.includes('  function planningKey(')?section(source,'  function planningKey(','  let madeControls ='): `const planningKey=()=>printPlanningKey(app.project,printFileParams(printPresentationParams(sheet,style,app.project.print_items),app.project.package.name,app.projectPath?.path),app.grains,app.tone);`}
  const geometryKey=()=>'',displayKey=()=>JSON.stringify([style,app.project.sample_metadata,app.printLabels,app.spots]);
  const showSheets=r=>{sheets=r;result=r;},beginQuality=()=>{},replacePages=()=>{};
  ${make}
  ${refresh}
  ${store}
  async function apply(edits,arrange=false) {
   const base=${baseline?'automaticPlan':"presentedPrintPlan(automaticPlan,sheet,style,app.project.print_items,app.spots,app.printLabels,app.project.sample_metadata??{})"};
   const page=pageIdx,placement=false,editorState={arrange},lazyFrames=true,disposed=false;
   const renderJob=(_core,task)=>task;
   ${replay}
   const r=await replay(edits);
   if(!r)throw Error('No editor reply');
   history.load(edits);showSheets(r);editor.arrange=arrange;storeHistory();syncControls();
   return r;
  }
  function syncControls(){const r=readPrintEdits(app.project.print_sheets);sheet.spots=r?.params.spots??(r&&!r.params.template?'none':'placed');sheet.spot_names=r?.params.spot_names??'full';sheet.grain_labels=r?.params.grain_labels??!!(r&&!r.params.template);}
  return {app,calls,session,get sheet(){return sheet},setSpotSizes(value){spotText=value;},get result(){return sheets},get base(){return automaticPlan},get edits(){return history.edits},get drops(){return savedDrops},
   async make(){if(baseline)automaticPlan=null;await generateSheets();if(opening.error)throw Error(opening.error);},
   async display(field,value){sheet[field]=value;const r=readPrintEdits(app.project.print_sheets);app.project.print_sheets={...(r??{version:3,um_per_mm:0,edits:[]}),params:{...(r?.params??sheet),[field]:value}};${baseline?'await generateSheets();':'await refreshLabels();'}},
   async style(value){style=value;await refreshLabels();},
   async details(){app.project.sample_metadata=Object.fromEntries(app.project.areas.map(a=>[a.sample,{mineral:'Invented mineral '.repeat(5),location:'Invented location '.repeat(5),note:'Invented note '.repeat(5)}]));await refreshLabels();},
   apply,saved(){return JSON.parse(JSON.stringify({...app.project,grainatlas_ui:{...app.project.grainatlas_ui,grains:app.grains,spots:app.spots,...labelUI(app.printLabels)}}));},
   screen(){return baseline?{report:sheets.registration.spot_labels?.[0]}:JSON.parse(new TextDecoder().decode(session.print_task(sheets.job_id,'screen',pageIdx)));},
   close(){if(!closed){closed=true;session.free();}},
   output(){if(!sheets)throw Error('Missing sheets');${`
    const id=sheets.job_id;if(!baseline)session.print_task(id,'accept',0);
    for(let page=0;page<sheets.pages.length;page++)session.print_task(id,'quality',page);
    const full=JSON.parse(new TextDecoder().decode(session.print_task(id,'full',0)));
    return {plan:full.plan,registration:full.registration,pages:full.pages};`}}
  };
 `);
 return new Function(...Object.keys(bindings),code)(...Object.values(bindings));
}

export const DIFFERENTIAL_SEQUENCES=[
 'details + Make','details, spots, sheets, Make','templates + Make','margin, paper, scale + Make',
 'spot names and numbers','Arrange nudge and transform','crop, hide, undo, redo, unplace',
 'edits, details, Make','edits, template, Make','label pin and size, spots, sheets, Make',
 'added text, details, Make','page design sizes, fit and zone + Make',
];
export async function runSequence(d,index) {
 await d.make();
 const first=()=>d.result.plan.strips.find(s=>!s.hidden);
 const label=()=>({op:'label',strip:first().key,text:'Invented saved strip'});
 if(index===0){await d.details();await d.make();}
 if(index===1){await d.details();await d.style('spots');await d.style('sheets');await d.make();}
 if(index===2){for(const template of ['header','side','strip']){d.app.project.print_items={...d.app.project.print_items,template};d.sheet.template=template;await d.make();}}
 if(index===3){Object.assign(d.sheet,{margin_mm:11,paper:'a4',um_per_mm:5});await d.make();}
 if(index===4||index===5){for(const [k,v] of [['spots','none'],['spots','placed'],['spot_names','short'],['spot_names','full'],['grain_labels',true]])await d.display(k,v);}
 if(index===5){const s=first();await d.apply([{op:'arrange'},{op:'transform',pieces:[{strip:s.key,sheet:s.sheet,origin_mm:[s.origin_mm[0]+1,s.origin_mm[1]],scale:1,rotation_deg:0}]}],true);const t=first();await d.apply([...d.edits,{op:'transform',pieces:[{strip:t.key,sheet:t.sheet,origin_mm:[t.origin_mm[0],t.origin_mm[1]+5],scale:.9,rotation_deg:5}]}],true);}
 if(index===6){const s=first(),b=s.bands[0],rect=b.mosaic_rect_um;const crop={op:'crop',band:b.key,mosaic_rect_um:[rect[0]+1,...rect.slice(1)]};await d.apply([crop]);await d.apply([crop,{op:'hide',strip:s.key}]);await d.apply([crop]);await d.apply([crop,{op:'hide',strip:s.key}]);const t=first();await d.apply([...d.edits,{op:'unplace_grains',area:t.area,grains:[t.bands[0].grains[0]]}]);}
 if(index===7){await d.apply([label()]);await d.details();await d.make();}
 if(index===8){await d.apply([label()]);d.app.project.print_items={...d.app.project.print_items,template:'header'};d.sheet.template='header';await d.make();}
 if(index===9){await d.style('spots');d.app.printLabels={size_mm:3,pins:{}};const frame=d.screen(),report=frame.spot_page?.report??frame.report??frame.spots?.report,l=report?.labels[0];if(!l)throw Error('Invented spots fixture has no label');d.app.printLabels.pins[`${l.spot_id}/${l.occurrence}`]=[2,3];await d.style('sheets');await d.make();}
 if(index===10){d.app.project.print_items={...d.app.project.print_items,added:[{id:'added.ops11',kind:'text',scope:'all',x:100,y:12,w:45,h:8,runs:[{text:'Invented added text'}]}]};await d.details();await d.make();}
 if(index===11){d.app.project.print_items={...d.app.project.print_items,all:{printed:{w:50,h:8,style:{size_mm:3}}},fit_grains_around_items:true,zone:{positions:{strip:{rect_mm:[8,50,423.8,260]}}}};await d.make();}
}

export function sevenSampleSpotsFixture(source,sevenSamplePrintFixture) {
 const {record}=sevenSamplePrintFixture(source);
 record.grainatlas_ui.spots=record.areas.flatMap((a,n)=>record.grainatlas_ui.grains[a.id].slice(0,4).map((g,i)=>({
  id:`50000000-0000-4000-8000-${String(n*100+i+1).padStart(12,'0')}`,area_id:a.id,name:`Invented spot ${n}-${i}`,sample:a.sample,
  grain_id:g.id,grain_number:g.number,n:1,x_um:g.centroid_um[0],y_um:g.centroid_um[1],diameter_um:25,
 })));
 return record;
}
export async function runR2(d) {
 await d.make();
 for(const [k,v] of [['spot_names','short'],['spot_names','full'],['spots','none'],['spots','placed'],['grain_labels',true]])await d.display(k,v);
 const s=d.result.plan.strips[0];
 await d.apply([{op:'arrange'},{op:'transform',pieces:[{strip:s.key,sheet:s.sheet,origin_mm:[s.origin_mm[0]+1,s.origin_mm[1]],scale:1,rotation_deg:0}]}],true);
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import '../../../scripts/perf/store-loader.mjs';
const {preparationKey}=await import('./print-ahead.ts');
const {defaultPrintSheet,printFileParams}=await import('./print-defaults.ts');
const {printFingerprint,printCache}=await import('./print-cache.ts');
const {neutralTone}=await import('./bundle-tone.ts');
const layout=readFileSync(new URL('../screens/Layout.svelte',import.meta.url),'utf8');
const canvas=readFileSync(new URL('../screens/Canvas.svelte',import.meta.url),'utf8');
const ast=ts.createSourceFile('layout.ts',layout.split('</script>')[0].replace('<script lang="ts">',''),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const declaration=name=>ast.statements.find(s=>ts.isVariableStatement(s)&&s.declarationList.declarations.some(d=>d.name.getText(ast)===name)).getText(ast);
const fn=name=>ast.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text===name).getText(ast);
const js=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;

test('export gating rejects changed controls synchronously before any effect runs',()=>{
 const run=new Function('key',js(`const $derived=x=>x;const viewportReady=true;let madeWith='old',stale=false,pending=false,presentationReason='',itemEnginePending=false,openingState={busy:false},app={busy:null},sheets=null;const fingerprint=()=>key;${declaration('exportBlocked')}return exportBlocked;`));
 assert.equal(run('old'),false);assert.equal(run('changed'),true);
});
test('result staleness is derived synchronously rather than published by a later effect',()=>{
 const run=new Function('key',js(`const $state=x=>x,$derived=x=>x;let madeWith='old';const fingerprint=()=>key;${declaration('stale')}return stale;`));
 assert.equal(run('old'),false);assert.equal(run('changed'),true);
});
test('warm key and cached fingerprint ignore record property order, preserving every value',()=>{
 const project={uuid:'invented',areas:[],grainatlas_ui:{spots:[]}},grains={a:[]};
 const params=printFileParams(defaultPrintSheet(project),'Invented');
 const reversed=value=>Object.fromEntries(Object.entries(value).reverse());
 const tone=neutralTone();
 assert.equal(preparationKey(project,params,grains,{a:tone}),preparationKey(project,reversed(params),grains,{a:reversed(tone)}));
 assert.notEqual(preparationKey(project,params,grains,{a:tone}),preparationKey(project,params,grains,{a:{...tone,gamma:2}}));
 const input={identity:{a:1,b:2},controls:params,areas:[],tone:{a:tone},grains,edits:[]};
 assert.equal(printFingerprint(input),printFingerprint({...input,identity:{b:2,a:1},tone:{a:reversed(tone)}}));
});
test('foreground never discards a joined plan at a minute boundary',()=>{
 const generate=fn('generateSheets');
 // The timestamp is result metadata. Discarding the ticket here plans twice.
 assert.doesNotMatch(generate,/warmed\s*=\s*null/);
 assert.match(generate,/const retimedBase=\{\.\.\.previous\.base/);
 assert.match(generate,/printPlanRender\(retimedPlan,presentedPrintEdits\(retimedPlan,stored \?\? \[\]/);
});
test('Canvas visit does not prepare a second job while a completed layout is cached',async()=>{
 const component=readFileSync(new URL('../components/PrintAhead.svelte',import.meta.url),'utf8');
 const tree=ts.createSourceFile('PrintAhead.ts',component.split('</script>')[0].replace('<script lang="ts">',''),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const effect=tree.statements.filter(n=>ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(tree)==='prepared') || ts.isExpressionStatement(n)&&(n.expression.expression?.getText(tree)==='onDestroy' || n.expression.expression?.getText(tree)==='$effect'&&n.getText(tree).includes('warmPrintOpening'))).map(n=>n.getText(tree)).join('\n');
 let warms=0;
 const state={id:73,screen:'canvas',project:{uuid:'invented',package:{name:'Invented'},areas:[{id:'a',mosaic:{}}]},grains:{a:[{}]},spots:[],printLabels:{pins:{}},readOnly:false};
 printCache.put('73',73,{},0);
 const run=new Function('current','printCache','printAhead','cancelWarmOpening','printProject','publishedPrintTones','printFileParams','defaultPrintSheet','preparationKey','warmOpeningMatches','warmPrintOpening','window','document',js(`const onDestroy=()=>{},$effect=f=>f(),untrack=f=>f();${effect}`));
 try{run(()=>state,printCache,()=>({clear(){}}),()=>{},()=>state.project,()=>({}),printFileParams,defaultPrintSheet,preparationKey,()=>false,()=>{warms++;},{requestIdleCallback:fn=>{fn();return 1;},addEventListener(){}},new EventTarget());assert.equal(warms,0);}finally{printCache.take('73');}
});
test('legacy PrintPage keeps the same alt attribute and accessible name as main',()=>{
 const page=readFileSync(new URL('../components/PrintPage.svelte',import.meta.url),'utf8');
 assert.match(page,/<div\s[^>]*\{\.\.\.\{alt:label\}\}/);
 assert.match(page,/aria-label=\{label \|\| undefined\}/);
});
test('real AppState filters native and legacy cancellations centrally, retaining real failures',async()=>{
 const {current}=await import('./store.svelte.ts');const app=current();
 for(const error of [new DOMException('Operation superseded','AbortError'),new Error('cancelled'),new Error('signal is aborted without reason'),new DOMException('signal is aborted without reason','AbortError')]) {
   app.error=null;await app.run('Invented export',async()=>{throw error;});assert.equal(app.error,null);
   app.error=String(error);assert.equal(app.error,null);
 }
 app.error='503: Invented tile unavailable';assert.match(app.error,/503/);app.error=null;
});
test('the real Add grain draw handler preserves a geometry-only draw without loading a 400-million-pixel mosaic',async()=>{
 const script=canvas.split('</script>')[0].replace('<script lang="ts">','');const tree=ts.createSourceFile('Canvas.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const method=tree.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text==='makeAddPreview').getText(tree);
 const {detectGrainPreview,emptyAddPreview,previewTransition,namedNewGrain}=await import('./add-grain.ts');let demands=0,preview;
 const run=new Function('detectGrainPreview','emptyAddPreview','previewTransition','namedNewGrain','canvasPixels',js(`return (async()=>{const app={tool:'grain-add',remote:{},project:{uuid:'invented'},settings:{outline_margin_um:0,outline_smooth:false}},current=()=>app,ro=false,isViewer=false,areaId='a',addNeedsPixels=true,addPixelsUnavailable=false,core=null,segParams=null,addSensitivity=50,k=1,detections=[],sample='Invented',patternFor=()=>'{sample}_{n:03}';let addPreview=emptyAddPreview();const clearOutlineProblem=()=>{},outlineProblem=()=>{},$state={snapshot:structuredClone};${method};await makeAddPreview({kind:'draw',points:[[0,0],[20,0],[20,20],[0,20]],free:false});return addPreview;})();`));
 preview=await run(detectGrainPreview,emptyAddPreview,previewTransition,namedNewGrain,async()=>{demands++;throw Error('full area must not be demanded for a manual polygon');});
 assert.equal(demands,0);assert.equal(preview.status,'ready');assert.equal(preview.grain.area_um2,400);
});

test('real Split handler keeps a Shift chord exact after image preparation and retains lineage',async()=>{
 const start=canvas.indexOf('  async function doSplit('),end=canvas.indexOf('  async function ',start+10);
 const method=canvas.slice(start,end);
 const {splitPolygon,polygonGrain,grainForCut}=await import('./polygon-edit.ts');
 const {splitChildren,reassignLineage}=await import('./grain-lineage.ts');
 const grain={...polygonGrain([[0,0],[100,0],[100,100],[0,100]]),id:'invented',number:1,label:'I1'};
 const run=new Function('splitPolygon','polygonGrain','grainForCut','splitChildren','reassignLineage','grain',js(`return(async()=>{let noPixels=true,detections=[grain];const grains=detections,areaId='a',core={splitGrain(){throw Error('A straight cut must not be rasterized');}},app={grains:{a:detections},spots:[],checkpoint(){},persist(){},run:async(_label,f)=>f()},$state={snapshot:structuredClone};const canvasPixels=async()=>{noPixels=false;},outlineProblem=e=>{throw Error(String(e));},setGrainSelection=()=>{},selectAll=ids=>({ids}),clearOutlineProblem=()=>{};let selGrains=[],grainAnchor,spotAnchor;${method};await doSplit([[-10,50],[110,50]]);return app;})();`));
 const app=await run(splitPolygon,polygonGrain,grainForCut,splitChildren,reassignLineage,grain);
 const children=app.grains.a;assert.equal(children.length,2);assert.ok(children.every(g=>g.split_from==='invented'));
 const cut=children.flatMap(g=>g.polygon_um).filter(p=>p[1]>0&&p[1]<100);assert.ok(cut.length);assert.ok(cut.every(p=>p[1]===50));
});

test('choosing Add grain does not allocate a full mosaic before choosing Draw',()=>{
 const method=canvas.slice(canvas.indexOf('  function activateTool('),canvas.indexOf('  function editOutline('));let demands=0;
 const run=new Function('canvasPixels',js(`const ro=false,areaId='a',app={tool:'select'},addPixelsUnavailable=false;let spotAfterGrain,vertexDrag,cursorScreen,snapHint,lastHover,imageTool;const cancelAddPreview=()=>{},clearOutlineProblem=()=>{},hoverFrame={clear(){}},dragFrame={clear(){}};${method};activateTool('grain-add');return app.tool;`));
 assert.equal(run(()=>{demands++;return Promise.resolve();}),'grain-add');assert.equal(demands,0);
});

test('switching between plain and spot sheets retains the last sharp page during its remake',()=>{
 const start=layout.indexOf('  let previewMode ='),end=layout.indexOf('  const previewNotice',start);
 const source=layout.slice(start,end).replace("let previewMode = untrack(()=>`${style}/${sheetMode}`);","let previewMode = 'spots/grains';");
 const run=new Function(js(`const style='sheets',sheetMode='grains',isSheetsStyle=s=>s==='sheets'||s==='spots',untrack=f=>f(),$effect=f=>f();let result={pages:['sharp']},sheets={},whole=null,automaticPlan={},madeWith='old',displayRequest=0,quality=null,screen=null;const stopOpening=()=>{},opening={reset(){}},replacePages=()=>{};${source};return result;`));
 assert.deepEqual(run(),{pages:['sharp']});
});

test('real drag, modifier and release handlers retain a mid-drag Shift chord and restore freehand on key-up',async()=>{
 const tree=ts.createSourceFile('Canvas.ts',canvas.split('</script>')[0].replace('<script lang="ts">',''),ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const method=name=>tree.statements.find(s=>ts.isFunctionDeclaration(s)&&s.name?.text===name).getText(tree);
 const run=new Function(js(`return async(releaseShift)=>{const app={tool:'grain-split'},isViewer=false,umPerPx=1,k=1,CLICK_SLOP=3;let gesture=null,vertexDrag=null,addBox=null,imageDrag=null,rectangle=null,lasso=null,stroke=null,snapHint,lastHover=null,pressScreen=null,dragCrossedSlop=false;let splitStroke={points:[[0,0],[10,7],[20,-4]],end:[20,-4],straight:false},queued={x:30,y:8,ev:{shiftKey:false}};let received;const appendPathPoint=(points,p)=>points.push(p),simplifyPath=p=>p,doSplit=async path=>{received=path;};const dragFrame={push(p){queued=p;},flush(){if(queued){const p=queued;queued=null;dragNow(p);}}};${['drag','dragNow','splitModifier','release'].map(method).join('\n')};splitModifier({key:'Shift',type:'keydown'});if(releaseShift)splitModifier({key:'Shift',type:'keyup'});await release({x:40,y:0,sx:40,sy:0,ev:{shiftKey:!releaseShift}});return received;};`))();
 assert.deepEqual(await run(false),[[0,0],[40,0]]);
 assert.ok((await run(true)).length>2);
});

test('tool press captures Alt, Shift and primary modifiers for brush, outline, selection box and Add draw',()=>{
 const source=canvas.slice(canvas.indexOf('    const boxTool ='),canvas.indexOf("    if (app.tool === 'line'",canvas.indexOf('    const boxTool =')));
 const run=new Function('tool','modifiers',js(`return (()=>{const app={tool},allowBox=true,hitSpot=()=>false,hitLabel=()=>false,p={sx:0,sy:0},x=0,y=0,k=1,tab='grains',effectiveAddMode='draw';const ev={altKey:false,shiftKey:false,ctrlKey:false,metaKey:false,...modifiers};let rectangle,splitStroke,lasso,lassoHover,stroke,addMode;const finishLasso=()=>{};${source};return null;})();`).replaceAll('return true;','return {rectangle,splitStroke,lasso,stroke};'));
 assert.equal(run('grain-brush',{altKey:true}).stroke.op,'cut');
 for(const primary of ['ctrlKey','metaKey'])assert.equal(run('grain-outline',{altKey:true,[primary]:true}).lasso.free,true);
 assert.equal(run('grain-outline',{altKey:true}).lasso.op,'cut');
 assert.equal(run('grain-outline',{shiftKey:true}).lasso.op,'add');
 assert.equal(run('grain-add',{ctrlKey:true}).lasso.free,true);
 assert.equal(run('select',{ctrlKey:true}).rectangle.how,'toggle');
 assert.equal(run('select',{shiftKey:true}).rectangle.how,'add');
});

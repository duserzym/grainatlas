import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import '../../../scripts/perf/store-loader.mjs';
const {EMPTY_PRINT_THUMBNAIL}=await import('./print-opening-pages.ts');
const {bindScreenImages}=await import('./print-screen-images.ts');
const {PrintPageFrame}=await import('./print-page-frame.ts');
const {PrintGesture}=await import('./print-gesture.ts');
const {screenPageMarkup}=await import('./print-screen-markup.ts');
const {preparePrintZoom}=await import('./print-zoom.ts');
const source=readFileSync(new URL('../components/PrintPage.svelte',import.meta.url),'utf8');
const script=source.slice(source.indexOf('>')+1,source.indexOf('</script>'));
const ast=ts.createSourceFile('PrintPage.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
const effect=ast.statements.find(n=>ts.isExpressionStatement(n)&&n.expression.expression?.getText(ast)==='$effect'&&n.getText(ast).includes('root.replaceChildren')).getText(ast);
const run=new Function('host','src','entry','alt','frame','document','window','IntersectionObserver','bindScreenImages','devicePixelRatio','EMPTY_PRINT_THUMBNAIL','gesture','preparePrintZoom','screenPageMarkup',ts.transpileModule(`
  let ready=false,shownSrc='',shownLabel='',releaseMounted=()=>{},mountedMarkup='',mountedScreen,cleanup,effect;
  const untrack=f=>f(),$effect=f=>{effect=f;cleanup=f();};
  ${effect}
  return {get ready(){return ready;},get label(){return shownLabel;},refresh(s,e){cleanup?.();src=s;entry=e;cleanup=effect();},close(){cleanup?.();releaseMounted();}};
`,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText);
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
class Element {
  constructor(markup=''){this.innerHTML=markup;}
  set innerHTML(value){this.markup=value;this.images=[...value.matchAll(/<image\b[^>]*href="([^"]+)"[^>]*\/?\s*>/g)].map(m=>{const attrs=new Map([['href',m[1]]]);return {getAttribute:k=>attrs.get(k)??null,getAttributeNS:(_ns,k)=>attrs.get(k)??null,setAttribute:(k,v)=>attrs.set(k,v),setAttributeNS:(_ns,k,v)=>attrs.set(k,v)};});}
  get innerHTML(){return this.markup;}
  get childNodes(){return [this];}
  querySelectorAll(){return this.images;}
}
function setup(markup='old sharp page') {
  const root={childNodes:markup?[new Element(markup)]:[],swaps:0,querySelectorAll(){return this.childNodes.flatMap(node=>node.images);},replaceChildren(...children){this.swaps++;this.childNodes=children;}};
  const observers=[];
  class Observer {constructor(callback){this.callback=callback;observers.push(this);}observe(){}disconnect(){}show(){this.callback([{isIntersecting:true}]);}}
  const document={createElement:()=>new Element()},window=new EventTarget();
  const host={shadowRoot:root,closest:()=>null,getBoundingClientRect:()=>({width:900,height:650})};
  return {root,document,host,observers,render:(src,entry,alt='Page 2',frame,gesture)=>run(host,src,entry,alt,frame,document,window,Observer,bindScreenImages,1,EMPTY_PRINT_THUMBNAIL,gesture,preparePrintZoom,screenPageMarkup)};
}
function owner(wait) {
  const errors=[];
  return {errors,waitingForZoom:()=>{},resolved:()=>undefined,complete:()=>wait.promise,image:key=>`blob:${key}`,dimensions:()=>[1600,300],retain:()=>undefined,subscribeImages:()=>()=>{},fail:e=>errors.push(e)};
}
const svg=n=>`<svg viewBox="0 0 210 297"><text>Page ${n}</text><image href="grainatlas-band:${n}"/><image href="grainatlas-frame:${n}"/></svg>`;
test('a deferred page is never mounted; rapid page changes atomically install only the last labelled page',async()=>{
  const h=setup(),second=deferred(),third=deferred(),screen2=owner(second),screen3=owner(third);
  const stale=h.render('second',{svg:'<svg data-print-deferred-sheet="2"/>',screen:screen2});
  await flush();assert.equal(h.root.swaps,0);assert.equal(stale.ready,false);
  stale.close();
  const current=h.render('third',{svg:'<svg data-print-deferred-sheet="3"/>',screen:screen3},'Page 3');
  second.resolve(svg(2));await flush();assert.equal(h.root.swaps,0,'late second page cannot replace the displayed first page');
  third.resolve(svg(3));await flush();assert.equal(h.root.swaps,1);assert.equal(current.ready,true);assert.equal(current.label,'Page 3');
  assert.equal(h.root.childNodes[0].images.length,2);assert.match(h.root.childNodes[0].markup,/>Page 3</);assert.doesNotMatch(h.root.childNodes[0].markup,/deferred/);
  assert.ok(h.root.childNodes[0].images.every(i=>i.getAttributeNS('', 'href').startsWith('blob:')));current.close();
});
test('thumbnails also wait for the labelled frame and never paint the original deferred SVG',async()=>{
  const h=setup(),wait=deferred(),screen=owner(wait),view=h.render('thumb',{svg:'<svg data-print-deferred-sheet="4"/>',screen},'');
  h.observers[0].show();await flush();assert.equal(h.root.swaps,0);
  wait.resolve(svg(4));await flush();assert.equal(h.root.swaps,1);assert.equal(view.ready,true);assert.equal(h.root.childNodes[0].images.length,2);assert.doesNotMatch(h.root.childNodes[0].markup,/deferred/);view.close();
});
test('an invalid deferred reply keeps the old picture and reports a visible screen failure',async()=>{
  const h=setup(),wait=deferred(),screen=owner(wait),view=h.render('broken',{svg:'<svg data-print-deferred-sheet="2"/>',screen});
  wait.resolve('<svg data-print-deferred-sheet="2"/>');await flush();assert.equal(h.root.swaps,0);assert.equal(view.ready,false);assert.match(screen.errors[0].message,/labelled print sheet/);view.close();
});
test('Edit layout remount and Add text keep the shared old picture until the new pictures and labels are complete',async()=>{
  const h=setup(''),frame=new PrintPageFrame(),wait=deferred(),screen=owner(wait),previousDocument=globalThis.document;
  globalThis.document=h.document;
  try {
    frame.remember(svg(1),screen,'Page 1');
    const editor=h.render('edit',{svg:svg(1),screen},'Page 1',frame);
    assert.equal(h.root.swaps,1);assert.equal(h.root.childNodes[0].images.length,2,'the first editor turn has the retained pictures');
    assert.equal(editor.ready,false);wait.resolve(svg(1));await flush();assert.equal(editor.ready,true);editor.close();
    const text=deferred(),textScreen=owner(text),add=h.render('add-text',{svg:svg(1),screen:textScreen},'Page 1',frame);
    const before=h.root.swaps;await flush();assert.equal(h.root.swaps,before);assert.equal(h.root.childNodes[0].images.length,2);
    text.resolve(svg(1).replace('</svg>','<text>Invented new text</text></svg>'));await flush();assert.equal(h.root.swaps,before+1);assert.equal(h.root.childNodes[0].images.length,2);assert.match(h.root.childNodes[0].markup,/Invented new text/);add.close();
  } finally {frame.clear();globalThis.document=previousDocument;}
});

test('a retained page cannot be replaced by the empty thumbnail URL while its sharp handle is materialising',async()=>{
  const h=setup(),view=h.render(EMPTY_PRINT_THUMBNAIL,undefined,'Page 5');
  await flush();assert.equal(h.root.swaps,0);assert.equal(view.ready,false);view.close();
});
test('an old editor cleanup cannot clear the new page background',async()=>{
  const component=readFileSync(new URL('../components/StripPage.svelte',import.meta.url),'utf8'),script=component.slice(component.indexOf('>')+1,component.indexOf('</script>'));
  const ast=ts.createSourceFile('StripPage.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS),method=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='background').getText(ast);
  let number=0;
  const model=new Function('createScreenPage',ts.transpileModule(`let page=0,itemBackground=null,lastBackground=null;let screen={};const tick=()=>Promise.resolve(),revokeScreenPage=()=>{};${method};return {background,set owner(value){screen=value;},get value(){return itemBackground;}};`,{compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText)(()=>`page:${++number}`);
  model.background(svg(1),'first');model.background(svg(2),'second');const before=model.value;
  model.background(null,'first');assert.equal(model.value,before);
  model.owner={};model.background(svg(2),'second');assert.notEqual(model.value.url,before.url,'identical markup must bind to the replacement job, not a released screen');
  model.background(null,'second');assert.equal(model.value,null);
});

test('a same-page sharp/label replacement waits through the whole gesture, then swaps once',async()=>{
 const h=setup(),wait=deferred(),screen=owner(wait),gesture=new PrintGesture();gesture.begin();
 const page=h.render('sharper',{svg:svg(1),screen},'Page 1',undefined,gesture);
 wait.resolve(svg(1).replace('</svg>','<text>New labels</text></svg>'));await flush();
 assert.equal(h.root.swaps,0);assert.equal(page.ready,false);
 gesture.end();assert.equal(h.root.swaps,1);assert.equal(page.ready,true);assert.match(h.root.childNodes[0].markup,/New labels/);page.close();
});
test('superseded and destroyed page work cannot reappear when the gesture ends',async()=>{
 const h=setup(),first=deferred(),latest=deferred(),gesture=new PrintGesture();gesture.begin();
 const old=h.render('old',{svg:svg(1),screen:owner(first)},'Page 1',undefined,gesture);
 first.resolve(svg(1));await flush();old.close();
 const next=h.render('next',{svg:svg(2),screen:owner(latest)},'Page 2',undefined,gesture);
 latest.resolve(svg(2));await flush();assert.equal(h.root.swaps,0);
 gesture.end();assert.equal(h.root.swaps,1);assert.match(h.root.childNodes[0].markup,/>Page 2</);next.close();
});
test('real page effect: equivalent late frames and replacement jobs never rewrite the completed page',async t=>{
 const operations=['Arrange opening','corner resize','Position x','Position y','Height','Piece rotation','Auto-arrange','Arrange drag','item resize','Re-pack the others','label size','scale','grain select','Remove empty page'];
 const h=setup(''),wait=deferred(),screen=owner(wait),view=h.render('first',{svg:svg(1),screen},'Page 1');
 wait.resolve(svg(1));await flush();assert.equal(h.root.swaps,1);
 for(const operation of operations){
  const before=h.root.swaps;
  view.refresh(`${operation}: labelled handle`,{svg:svg(1),screen});await flush();
  const next=owner({promise:Promise.resolve(svg(1))});
  view.refresh(`${operation}: equivalent new job`,{svg:svg(1),screen:next});await flush();
  assert.equal(h.root.swaps,before,operation);
  t.diagnostic(JSON.stringify({operation,late_page_writes:h.root.swaps-before,cause:'PrintPage install equality; image bindings transferred in place'}));
 }
 view.close();
});

import {it,expect,vi} from 'vitest';
import {bindScreenImages} from './print-screen-images';
import {createScreenPage,revokeScreenPage,screenPage} from './print-page-urls';
import type {PrintScreen} from './print-screen';
it('inline Arrange and shadow pages resolve images and mutate only the arriving band',()=>{
  const node=(key:string)=>{
    const attrs=new Map([['href',key]]);
    return {attrs,getAttribute:(key:string)=>attrs.get(key)??null,getAttributeNS:(_ns:string,key:string)=>attrs.get(key)??null,setAttribute:vi.fn((k:string,v:string)=>attrs.set(k,v)),removeAttribute:(k:string)=>attrs.delete(k),setAttributeNS:vi.fn((_ns:string,k:string,v:string)=>attrs.set(k,v))};
  };
  const nodes=[node('grainatlas-band:0'),node('grainatlas-frame:0'),node('grainatlas-band:1'),node('data:image/png,static')];
  let arrive!:(key:string)=>void;
  let generation=0;
  const screen={image:(key:string)=>`blob:${key}${generation ? ":next" : ""}`,subscribeImages:(fn:typeof arrive)=>{arrive=fn;return ()=>{};}} as unknown as PrintScreen;
  const root={querySelectorAll:()=>nodes} as unknown as ParentNode;
  const release=bindScreenImages(root,screen);
  expect(nodes[0].attrs.get('href')).toBe('blob:grainatlas-band:0');
  for(const n of nodes)n.setAttributeNS.mockClear();
  generation++;arrive('grainatlas-band:1');
  expect(nodes.map(n=>n.setAttributeNS.mock.calls.length)).toEqual([0,0,1,0]);release();
  bindScreenImages(root,screen); // Same inline DOM survives a transform and rebind.
  expect(nodes[0].attrs.get('href')).toBe('blob:grainatlas-band:0:next');
});
it('screen pages share synthetic handles without SVG blobs; legacy pages retain real URLs',()=>{
  const create=vi.spyOn(URL,'createObjectURL');
  const owner={} as PrintScreen;
  const key=createScreenPage('<svg><image href="grainatlas-frame:0"/></svg>',owner);
  expect(key).toMatch(/^grainatlas-page:/);expect(create).not.toHaveBeenCalled();expect(screenPage(key)?.screen).toBe(owner);
  revokeScreenPage(key);expect(screenPage(key)).toBeUndefined();
  const deferred=createScreenPage('<svg data-print-deferred-sheet="2"/>',owner);
  expect(deferred).toMatch(/^grainatlas-page:/);expect(create).not.toHaveBeenCalled();
  expect(screenPage(deferred)?.screen).toBe(owner);revokeScreenPage(deferred);
  const old=createScreenPage('<svg/>');expect(old).toMatch(/^blob:/);revokeScreenPage(old);create.mockRestore();
});

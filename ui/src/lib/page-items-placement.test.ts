import { expect, it } from 'vitest';
import { addItem, emptyItems } from './page-items/model';
import { freeItemPosition, textToolbarPosition } from './page-items/geometry';

it('new items use the largest fitting white rectangle and prefer its visible centre', () => {
  const band={x:8,y:35,w:194,h:120};
  const placement=freeItemPosition([210,297],8,[60,12],[{x:8,y:8,w:80,h:22}],[band],[150,220]);
  expect(placement).toEqual({box:{x:120,y:214,w:60,h:12},dark:false});
  for(const kind of ['text','line','rect'] as const) {
    const item=addItem(emptyItems(),kind,'sheet:1','all','added.invented',placement).added[0];
    expect(item.positions?.strip).toEqual(placement.box);
    expect(kind==='text'?item.style?.color:item.stroke).toBe('#111111');
  }
});

it('occupied white pockets never receive a new item, and unavoidable dark bands get white ink',()=>{
  const bands=[{x:8,y:8,w:194,h:281}];
  const placement=freeItemPosition([210,297],8,[60,12],[],bands,[100,150]);
  expect(placement.dark).toBe(true);
  for(const kind of ['text','line','rect'] as const) {
    const item=addItem(emptyItems(),kind,'sheet:1','sheet','added.invented',placement).added[0];
    expect(kind==='text'?item.style?.color:item.stroke).toBe('#ffffff');
    expect(item.scope).toBe('sheet:1');
  }
  const white=freeItemPosition([210,297],8,[60,12],[{x:8,y:156,w:194,h:133}],[{x:8,y:8,w:194,h:80}],[100,250]);
  expect(white.box.y+white.box.h).toBeLessThanOrEqual(154.5);
  expect(white.box.y).toBeGreaterThanOrEqual(89.5);
});

for(const viewport of [{width:1280,height:800},{width:1440,height:900}]) {
  for(const top of [8,60,250,viewport.height-40]) {
    it(`toolbar clears text at ${top}px in ${viewport.width} by ${viewport.height}`,()=>{
      const item={left:viewport.width-180,right:viewport.width-20,top,bottom:top+25};
      const toolbar={width:600,height:118};
      const p=textToolbarPosition(item,toolbar,viewport);
      expect(p.x).toBeGreaterThanOrEqual(8);
      expect(p.x+toolbar.width).toBeLessThanOrEqual(viewport.width-8);
      expect(p.y).toBeGreaterThanOrEqual(8);
      expect(p.y+toolbar.height).toBeLessThanOrEqual(viewport.height-8);
      expect(p.y+toolbar.height<=item.top-10 || p.y>=item.bottom+10).toBe(true);
    });
  }
}

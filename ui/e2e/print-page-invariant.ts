import {expect,type Page} from '@playwright/test';
import {canonicalPrintPage} from '../src/lib/print-page-canonical';
import {readDisplayedPageSvg} from './displayed-page';
import type {PrintOraclePage} from '../src/lib/print-oracle-engine';
/** Call only after timing has settled. The independent worker and comparison
 * are outside the operation's measured interval and never touch its job. */
export async function assertPrintPageInvariant(page:Page){
 await expect(page.getByTestId('layout-view')).toHaveAttribute('data-print-ready','true');
 const fresh:PrintOraclePage=await page.evaluate(async()=>{
  const verify=(window as unknown as {__freshPrintPage?:()=>Promise<PrintOraclePage>}).__freshPrintPage;
  if(!verify)throw Error('Print invariants require a VITE_FREEZE_ROWS=1 build');
  return verify();
 });
 // While arranging, the editor paints the movable pieces above the header and
 // map. Every primitive must still match exactly; only paint order is ignored.
 const arranging=await page.getByTestId('arrange-toolbar').count()>0;
 const canonical=(svg:string)=>{
  const text=canonicalPrintPage(svg);if(!arranging)return text;
  const value=JSON.parse(text);value.primitives=value.primitives.map((part:unknown)=>JSON.stringify(part)).sort();return JSON.stringify(value);
 };
 const shown=canonical(await readDisplayedPageSvg(page,false)),expected=canonical(fresh.svg);
 if(shown!==expected){
  let at=0;while(shown[at]===expected[at])at++;
  expect({at,shown:shown.slice(Math.max(0,at-160),at+350)},'displayed text, geometry, labels, marks and picture frames equal a fresh engine render').toEqual({at,shown:expected.slice(Math.max(0,at-160),at+350)});
 }
 const shownPaper=await page.getByTestId('page').evaluate(host=>(host.localName==='svg'?host:host.shadowRoot?.querySelector('svg'))?.getAttribute('viewBox'));
 const expectedPaper=fresh.svg.match(/viewBox="([^"]+)"/)?.[1];
 if(shownPaper)expect(shownPaper,'displayed paper size').toBe(expectedPaper);
 const boxes=await page.locator('[data-page-items-overlay] [data-testid="page-item"]').evaluateAll(nodes=>nodes.map(node=>({id:node.getAttribute('data-item-id'),box:['x','y','width','height'].map(key=>Number(node.getAttribute(key))),rotation:(node.parentElement?.getAttribute('transform')??'').match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g)?.map(Number)})));
 if(await page.locator('[data-page-items-overlay]').count()){
  const round=(value:number)=>Number(value.toFixed(9));
  const actual=boxes.map(value=>({...value,box:value.box.map(round),rotation:value.rotation?.map(round)})).sort((a,b)=>a.id!.localeCompare(b.id!));
  const items=(fresh.items?.items??[]).filter(item=>!item.hidden).map(item=>({id:item.id,box:[item.x,item.y,Math.max(.5,item.w),Math.max(.5,item.h)].map(round),rotation:[item.rotation??0,item.x,item.y].map(round)})).sort((a,b)=>a.id.localeCompare(b.id));
  expect(actual,'displayed item boxes equal fresh engine measurements').toEqual(items);
 }
}

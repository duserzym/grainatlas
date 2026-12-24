import assert from 'node:assert/strict';
import {pieceRect} from './arrange.ts';
const rect=s=>{const r=pieceRect(s);if(!s.transform && !s.labelled)r[0]-=1.25;return r;};

// Check final paper rectangles, including changed neighbours outside the
// selection. A supplied prior result preserves defects in untouched geometry.
export function assertPageGeometry(r, before) {
 const plan=before?.plan,oldProblems=new Set((before?.problems??[]).map(p=>JSON.stringify(p)));
 assert.ok(!(r.problems??[]).some(p=>['outside_body','overlap'].includes(p.kind) && !oldProblems.has(JSON.stringify(p))),JSON.stringify(r.problems));
 const previous=new Map((plan?.strips??[]).map(s=>[JSON.stringify(s.key),s]));
 const changed=s=>!before || JSON.stringify(s)!==JSON.stringify(previous.get(JSON.stringify(s.key)));
 const visible=r.plan.strips.filter(s=>!s.hidden);
 for(const [i,a] of visible.entries()){
  const b=r.plan.sheet_bodies[a.sheet].body_rect_mm,[x,y,x1,y1]=rect(a);
  if(changed(a) || JSON.stringify(b)!==JSON.stringify(plan?.sheet_bodies[a.sheet]?.body_rect_mm))
   assert.ok(x>=b[0]-1e-7 && y>=b[1]-1e-7 && x1<=b[2]+1e-7 && y1<=b[3]+1e-7,`page ${a.sheet+1}: outside`);
  for(const c of visible.slice(i+1).filter(s=>s.sheet===a.sheet)){
   const [cx,cy,cx1,cy1]=rect(c);
   if(changed(a) || changed(c))assert.ok(x1<=cx+1e-7 || cx1<=x+1e-7 || y1<=cy+1e-7 || cy1<=y+1e-7,`page ${a.sheet+1}: overlap`);
  }
 }
}

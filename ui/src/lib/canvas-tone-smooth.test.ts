import { expect, test } from 'vitest';
import { TONE_FRAGMENT } from './canvas/tone-gl';
import { framePaint } from './canvas/frame-paint';

// Evaluate the shader's actual scalar interpolation expression against an
// independent map-then-filter reference, including edge clamping and inversion.
test('shader interpolation equals table-then-filter, never filter-then-table', () => {
  const expression = TONE_FRAGMENT.match(/v=(mix\([^;]+);/)![1];
  const blend = new Function('a','b','c','d','f','mix', `return ${expression};`) as
    (a:number,b:number,c:number,d:number,f:{x:number;y:number},mix:(a:number,b:number,t:number)=>number)=>number;
  expect(TONE_FRAGMENT).toContain('tex*vec2(size)-.5');
  expect(TONE_FRAGMENT).toContain('clamp(p,ivec2(0),size-1)');
  expect(TONE_FRAGMENT).toContain('floor(r*255.+.5)');
  expect(TONE_FRAGMENT).toContain('floor(tex*vec2(size))');
  const pixels = [0,64,180,255], mix = (a:number,b:number,t:number) => a*(1-t)+b*t;
  for (const gamma of [.35,1,2.2]) for (const invert of [false,true]) {
    const lut = Uint8Array.from({length:256},(_,i) => Math.round(255*(invert ? 1-(i/255)**gamma : (i/255)**gamma)));
    for (const x of [-.5,0,.13,.5,.99,1,1.5]) for (const y of [-.5,0,.37,.5,1,1.5]) {
      const ix=Math.floor(x), iy=Math.floor(y), fx=x-ix, fy=y-iy;
      const texel=(a:number,b:number) => pixels[Math.max(0,Math.min(1,b))*2+Math.max(0,Math.min(1,a))];
      const mapped=[texel(ix,iy),texel(ix+1,iy),texel(ix,iy+1),texel(ix+1,iy+1)].map(v=>lut[v]/255);
      const actual=blend(mapped[0],mapped[1],mapped[2],mapped[3],{x:fx,y:fy},mix);
      const reference=mapped[0]*(1-fx)*(1-fy)+mapped[1]*fx*(1-fy)+mapped[2]*(1-fx)*fy+mapped[3]*fx*fy;
      expect(actual).toBeCloseTo(reference,12);
    }
  }
});

test('60 slider events before a frame publish only the latest tone in one draw', () => {
  let lut=0, id=0;
  const draws:number[]=[], callbacks=new Map<number,FrameRequestCallback>();
  const frames=framePaint(()=>[lut],()=>draws.push(lut), cb=>{callbacks.set(++id,cb);return id;}, key=>{callbacks.delete(key);});
  for(let value=1;value<=60;value++){lut=value;frames.schedule();}
  expect(callbacks.size).toBe(1);
  callbacks.values().next().value!(0);
  expect(draws).toEqual([60]);
  frames.schedule(); expect(draws).toEqual([60]); frames.dispose();
});

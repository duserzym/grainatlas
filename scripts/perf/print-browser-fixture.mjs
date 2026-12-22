// Use the browser suite's Rust-generated, entirely procedural project and pixels.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
const root = new URL('../../', import.meta.url);
let record;
function fresh() {
  try {
    const time = p => statSync(new URL(p, root)).mtimeMs;
    const input = Math.max(...['crates/grainatlas-core/examples/support/mod.rs', 'crates/grainatlas-core/examples/print_edit_bundle.rs'].map(time));
    return ['project.json', 'source.png'].every(p => time('target/print-edit-bundle/' + p) >= input);
  } catch { return false; /* A clean checkout needs its first generated fixture. */ }
}
/** An atomically created folder is the lock; one left by a killed run expires after ten minutes. */
function lock() {
  mkdirSync(new URL('target/', root), { recursive: true });
  const dir = new URL('target/print-edit-bundle.lock', root), pause = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try { mkdirSync(dir); return () => rmSync(dir, { recursive: true, force: true }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    try { if (Date.now() - statSync(dir).mtimeMs > 600_000) rmSync(dir, { recursive: true, force: true }); } catch { /* just released */ }
    Atomics.wait(pause, 0, 0, 200);
  }
}
export function printBrowserFixture() {
  if (!record) {
    // Reuse the browser generator's output when its procedural source is current.
    // Node runs test files in parallel, so one process builds and the others wait:
    // on a clean checkout they would otherwise read a half-written picture.
    const release = lock();
    try {
      if (!fresh()) execFileSync('cargo', ['run', '-p', 'grainatlas-core', '--example', 'print_edit_bundle'], { cwd: root, stdio: 'pipe' });
    } finally { release(); }
    record = JSON.parse(readFileSync(new URL('target/print-edit-bundle/project.json', root)));
  }
  return { project: structuredClone(record), pixels: decodeGray(readFileSync(new URL('target/print-edit-bundle/source.png', root))) };
}
export function decodeGray(bytes) {
  const png=Buffer.from(bytes),w=png.readUInt32BE(16),h=png.readUInt32BE(20);
  const channels=({0:1,2:3,6:4})[png[25]],parts=[];
  if(png[24]!==8 || !channels)throw Error('Expected 8-bit PNG');
  for(let at=8;at<png.length;) {const n=png.readUInt32BE(at);if(png.toString('ascii',at+4,at+8)==='IDAT')parts.push(png.subarray(at+8,at+8+n));at+=n+12;}
  const raw=inflateSync(Buffer.concat(parts)),stride=w*channels,out=Buffer.alloc(stride*h);
  const paeth=(a,b,c)=>{const p=a+b-c,da=Math.abs(p-a),db=Math.abs(p-b),dc=Math.abs(p-c);return da<=db&&da<=dc?a:db<=dc?b:c;};
  for(let y=0;y<h;y++)for(let x=0;x<stride;x++) {
    const i=y*stride+x,a=x>=channels?out[i-channels]:0,b=y?out[i-stride]:0,c=y&&x>=channels?out[i-stride-channels]:0;
    const predictor=[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][raw[y*(stride+1)]];
    if(predictor===undefined)throw Error('Unknown PNG filter');
    out[i]=(raw[y*(stride+1)+x+1]+predictor)&255;
  }
  return Uint8Array.from({length:w*h},(_,i)=>out[i*channels]);
}

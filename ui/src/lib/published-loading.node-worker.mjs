// Invented codec for Node's offline timing harness; assembly and transfer are real.
import { parentPort } from 'node:worker_threads';
import { publishedAssemblyHost } from './published-assembly-host.ts';
globalThis.createImageBitmap = async blob => {
  const [width, height] = new Uint16Array(await blob.arrayBuffer());
  return { width, height, close() {} };
};
globalThis.OffscreenCanvas = class {
  getContext() { return { clearRect() {}, drawImage() {}, getImageData(_x, _y, w, h) {
    const data = new Uint8Array(w * h * 4); data.fill(42); return { data };
  } }; }
};
const handle = publishedAssemblyHost((value, transfer = []) => {
  const pixels = value.op === 'area' ? value.pixels.buffer : null;
  parentPort.postMessage(value, transfer);
  if (pixels && pixels.byteLength !== 0) throw new Error('Full pixels must be transferred, not cloned');
});
parentPort.on('message', handle);

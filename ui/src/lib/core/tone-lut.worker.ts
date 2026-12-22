// The same Rust LUT used by exports, isolated from the session's processing queue.
import init, { tone_lut } from './pkg/grainatlas.js';
let ready: ReturnType<typeof init>;
self.onmessage = async ({ data: request }) => {
  if (request.op === 'init') {
    ready = init({ module_or_path: request.module });
    return;
  }
  try {
    await ready;
    const value = tone_lut(JSON.stringify(request.args.tone)).slice();
    self.postMessage({ id: request.id, ok: true, value }, { transfer: [value.buffer] });
  } catch (error) {
    self.postMessage({ id: request.id, ok: false, error: String(error) });
  }
};

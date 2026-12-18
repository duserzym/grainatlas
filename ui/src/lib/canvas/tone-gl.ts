import type { RawImage } from '../core/core';
import { BITMAP_BUDGET } from './tiles';
export type RawTile = RawImage & { width: number; height: number };
type Texture = { raw: WebGLTexture; mapped: WebGLTexture | null; version: number; bytes: number; touched: number; rawFilter: number; mappedFilter: number };

/** Tone is baked into a bounded R8 tile on arrival/LUT change. Camera paints
 * sample that tile once with hardware filtering, just like cached 2D bitmaps.
 * No pixel/vertex uploads, location queries or temporary arrays on that path. */
export class ToneGL {
  readonly gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private toneProgram: WebGLProgram;
  private framebuffer: WebGLFramebuffer;
  private lutTexture: WebGLTexture;
  private locations: Record<string, WebGLUniformLocation | null>;
  private textures = new Map<number, Texture>();
  private identities = new WeakMap<RawImage, number>();
  private nextIdentity = 0;
  private clock = 0;
  private bytes = 0;
  private a = 1; private b = 0; private c = 0; private d = 1; private e = 0; private f = 0;
  private lut = new Uint8Array(256);
  private version = 0;
  private identity = true;
  private preparations = 0;
  private cameraDirty = true;
  private clippingValue: boolean | null = null;
  pending = false;
  uploads = 0;
  lutBytes = 0;
  toneDraws = 0;
  imageSmoothingEnabled = false;
  imageSmoothingQuality = 'high';
  fillStyle = '';
  showClipping = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    // Retain the displayed pixels for contrast, screenshots and bitmap copying.
    const g = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!g) throw new Error('WebGL2 unavailable');
    this.gl = g;
    g.disable(g.DITHER);
    const program = (vertex: string, fragment: string) => {
      const shader = (type: number, source: string) => {
        const s = g.createShader(type)!;
        g.shaderSource(s, source); g.compileShader(s);
        if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) ?? 'Shader failed');
        return s;
      };
      const vs = shader(g.VERTEX_SHADER, vertex), fs = shader(g.FRAGMENT_SHADER, fragment), p = g.createProgram()!;
      g.attachShader(p, vs); g.attachShader(p, fs); g.linkProgram(p);
      g.deleteShader(vs); g.deleteShader(fs);
      if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error('Tile program link failed');
      return p;
    };
    const quad = 'vec2 p=vec2(float(gl_VertexID&1),float(gl_VertexID>>1));';
    this.program = program(`#version 300 es
      uniform vec4 axes; uniform vec2 translation; uniform vec2 resolution;
      uniform vec4 destination; uniform vec4 source; out vec2 tex;
      void main(){${quad}vec2 q=destination.xy+p*destination.zw;
      vec2 screen=vec2(dot(axes.xz,q),dot(axes.yw,q))+translation;
      gl_Position=vec4(screen/resolution*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);tex=source.xy+p*source.zw;}`,
    `#version 300 es
      precision highp float; uniform sampler2D image; uniform bool clipping;
      in vec2 tex; out vec4 colour;
      void main(){float v=texture(image,tex).r;
      colour=clipping&&v==0.?vec4(.1,.3,1.,1.):clipping&&v==1.?vec4(1.,.15,.1,1.):vec4(v,v,v,1.);}`);
    this.toneProgram = program(`#version 300 es
      void main(){${quad}gl_Position=vec4(p*2.-1.,0.,1.);}`,
    `#version 300 es
      precision highp float; uniform sampler2D raw; uniform sampler2D lut; out vec4 colour;
      void main(){float r=texelFetch(raw,ivec2(gl_FragCoord.xy),0).r;
      float v=texelFetch(lut,ivec2(int(floor(r*255.+.5)),0),0).r;colour=vec4(v,0.,0.,1.);}`);
    this.locations = {};
    for (const name of ['axes', 'translation', 'resolution', 'destination', 'source', 'clipping'])
      this.locations[name] = g.getUniformLocation(this.program, name);
    g.useProgram(this.program); g.uniform1i(g.getUniformLocation(this.program, 'image'), 0);
    g.useProgram(this.toneProgram);
    g.uniform1i(g.getUniformLocation(this.toneProgram, 'raw'), 0);
    g.uniform1i(g.getUniformLocation(this.toneProgram, 'lut'), 1);
    this.framebuffer = g.createFramebuffer()!;
    this.lutTexture = this.texture();
    this.warm();
  }

  private warm() {
    const g = this.gl, target = this.texture();
    // Execute both linked programs before the first camera gesture, including
    // both image filtering/clipping variants. Use the real attachment formats
    // (R8 tone target, default image target), with only a 1 px viewport.
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    g.texImage2D(g.TEXTURE_2D, 0, g.R8, 1, 1, 0, g.RED, g.UNSIGNED_BYTE, new Uint8Array(1));
    g.bindFramebuffer(g.FRAMEBUFFER, this.framebuffer);
    g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, target, 0);
    g.viewport(0, 0, 1, 1);
    g.activeTexture(g.TEXTURE0); g.bindTexture(g.TEXTURE_2D, this.lutTexture);
    g.texImage2D(g.TEXTURE_2D, 0, g.R8, 256, 1, 0, g.RED, g.UNSIGNED_BYTE, this.lut);
    g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, this.lutTexture);
    g.useProgram(this.toneProgram); g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
    g.bindFramebuffer(g.FRAMEBUFFER, null);
    g.useProgram(this.program);
    g.uniform4f(this.locations.axes, 1, 0, 0, 1);
    g.uniform2f(this.locations.translation, 0, 0);
    g.uniform2f(this.locations.resolution, 1, 1);
    g.uniform4f(this.locations.destination, 0, 0, 1, 1);
    g.uniform4f(this.locations.source, 0, 0, 1, 1);
    g.activeTexture(g.TEXTURE0);
    for (const filter of [g.NEAREST, g.LINEAR]) {
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, filter);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, filter);
      for (const clipping of [0, 1]) {
        g.uniform1i(this.locations.clipping, clipping);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
      }
    }
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST);
    g.bindFramebuffer(g.FRAMEBUFFER, null);
    g.viewport(0, 0, this.canvas.width, this.canvas.height);
    g.deleteTexture(target);
    // Submit warm-up now; no synchronous GPU wait/readback is needed.
    g.flush();
  }

  private texture() {
    const g = this.gl, t = g.createTexture()!;
    g.bindTexture(g.TEXTURE_2D, t);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    return t;
  }

  setLut(lut: Uint8Array) {
    let same = this.version !== 0, identity = true;
    for (let i = 0; i < 256; i++) {
      if (lut[i] !== this.lut[i]) same = false;
      if (lut[i] !== i) identity = false;
    }
    if (same) return;
    this.lut.set(lut); this.identity = identity; this.version++;
    const g = this.gl;
    g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, this.lutTexture);
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    g.texImage2D(g.TEXTURE_2D, 0, g.R8, 256, 1, 0, g.RED, g.UNSIGNED_BYTE, lut);
    this.lutBytes += 256;
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.a = a; this.b = b; this.c = c; this.d = d; this.e = e; this.f = f;
    this.cameraDirty = true;
  }

  fillRect(_x: number, _y: number, _w: number, _h: number) {
    const g = this.gl;
    this.preparations = 0; this.pending = false; this.cameraDirty = true;
    g.bindFramebuffer(g.FRAMEBUFFER, null);
    g.viewport(0, 0, this.canvas.width, this.canvas.height);
    g.clearColor(.02, .027, .043, 1); g.clear(g.COLOR_BUFFER_BIT);
  }

  /** At most one arriving/retoned tile per paint. Callers can select a cached
   * coarser tile when false; no deferred raw pixels are retained here. */
  prepare(raw: RawTile): boolean {
    const g = this.gl;
    let id = this.identities.get(raw);
    if (id === undefined) { id = this.nextIdentity++; this.identities.set(raw, id); }
    let cached = this.textures.get(id);
    if (cached) {
      cached.touched = ++this.clock;
      if (this.identity || cached.version === this.version) return true;
    }
    if (this.preparations >= 1) { this.pending = true; return false; }
    this.preparations++;
    g.activeTexture(g.TEXTURE0);
    if (!cached) {
      const texture = this.texture();
      g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
      g.texImage2D(g.TEXTURE_2D, 0, g.R8, raw.w, raw.h, 0, g.RED, g.UNSIGNED_BYTE, raw.data);
      cached = { raw: texture, mapped: null, version: 0, bytes: raw.w * raw.h, touched: 0, rawFilter: g.NEAREST, mappedFilter: g.NEAREST };
      this.textures.set(id, cached); this.bytes += cached.bytes; this.uploads++;
    }
    cached.touched = ++this.clock;
    if (!this.identity && cached.version !== this.version) {
      if (!cached.mapped) {
        cached.mapped = this.texture();
        g.texImage2D(g.TEXTURE_2D, 0, g.R8, raw.w, raw.h, 0, g.RED, g.UNSIGNED_BYTE, null);
        this.bytes += raw.w * raw.h; cached.bytes += raw.w * raw.h;
      }
      g.bindFramebuffer(g.FRAMEBUFFER, this.framebuffer);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, cached.mapped, 0);
      g.viewport(0, 0, raw.w, raw.h); g.useProgram(this.toneProgram);
      this.cameraDirty = true;
      g.bindTexture(g.TEXTURE_2D, cached.raw);
      g.activeTexture(g.TEXTURE1); g.bindTexture(g.TEXTURE_2D, this.lutTexture);
      g.drawArrays(g.TRIANGLE_STRIP, 0, 4); this.toneDraws++;
      cached.version = this.version;
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      g.viewport(0, 0, this.canvas.width, this.canvas.height);
    }
    // Eviction runs only when a tile arrives or grows, never churns the LRU map
    // on camera frames. Both raw and tone-mapped GPU storage count in the budget.
    while (this.bytes > BITMAP_BUDGET && this.textures.size > 1) {
      let oldest = id, age = Infinity;
      for (const [key, value] of this.textures) if (value.touched < age) { oldest = key; age = value.touched; }
      const old = this.textures.get(oldest)!;
      g.deleteTexture(old.raw); if (old.mapped) g.deleteTexture(old.mapped);
      this.bytes -= old.bytes; this.textures.delete(oldest);
    }
    return true;
  }

  drawImage(raw: RawTile | ImageBitmap, x: number, y: number, w: number, h: number,
    dx?: number, dy?: number, dw?: number, dh?: number) {
    if (!('data' in raw) || !this.prepare(raw)) return;
    const g = this.gl, cached = this.textures.get(this.identities.get(raw)!)!;
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, this.identity ? cached.raw : cached.mapped);
    const filter = this.imageSmoothingEnabled ? g.LINEAR : g.NEAREST;
    // Reassigning sampler state on every camera tile forces needless driver
    // texture validation. Only change it when the zoom crosses 1:1.
    const filterKey = this.identity ? 'rawFilter' : 'mappedFilter';
    if (cached[filterKey] !== filter) {
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, filter);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, filter);
      cached[filterKey] = filter;
    }
    if (this.cameraDirty) {
      g.useProgram(this.program);
      g.uniform4f(this.locations.axes, this.a, this.b, this.c, this.d);
      g.uniform2f(this.locations.translation, this.e, this.f);
      g.uniform2f(this.locations.resolution, this.canvas.width, this.canvas.height);
      this.cameraDirty = false;
    }
    if (dx === undefined) {
      g.uniform4f(this.locations.destination, x, y, w, h);
      g.uniform4f(this.locations.source, 0, 0, 1, 1);
    } else {
      g.uniform4f(this.locations.destination, dx, dy!, dw!, dh!);
      g.uniform4f(this.locations.source, x / raw.w, y / raw.h, w / raw.w, h / raw.h);
    }
    // The clipping flag belongs to the image program, not to each tile. Keep
    // it across camera paints and tone passes; only a toggle needs a command.
    if (this.clippingValue !== this.showClipping) {
      g.uniform1i(this.locations.clipping, this.showClipping ? 1 : 0);
      this.clippingValue = this.showClipping;
    }
    g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
  }

  read(x: number, y: number, w: number, h: number): ImageData {
    const g = this.gl, bytes = new Uint8Array(w * h * 4);
    g.readPixels(x, this.canvas.height - y - h, w, h, g.RGBA, g.UNSIGNED_BYTE, bytes);
    const data = new Uint8ClampedArray(bytes.length);
    for (let j = 0; j < h; j++) data.set(bytes.subarray((h - j - 1) * w * 4, (h - j) * w * 4), j * w * 4);
    return { data, width: w, height: h, colorSpace: 'srgb' };
  }
  clear() {
    for (const t of this.textures.values()) { this.gl.deleteTexture(t.raw); if (t.mapped) this.gl.deleteTexture(t.mapped); }
    this.textures.clear(); this.identities = new WeakMap(); this.bytes = 0; this.pending = false;
  }
  dispose() {
    this.clear(); this.gl.deleteTexture(this.lutTexture); this.gl.deleteFramebuffer(this.framebuffer);
    this.gl.deleteProgram(this.program); this.gl.deleteProgram(this.toneProgram);
  }
}
export function selectToneRenderer(canvas: HTMLCanvasElement, forceFallback = false): ToneGL | null {
  if (forceFallback) return null;
  try { return new ToneGL(canvas); } catch { return null; }
}

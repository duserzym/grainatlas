export type Contrast = 'dark' | 'light';

/** Reuse exact displayed pixels across overlapping rings and pointer frames.
 * Device-pixel blocks are bounded to 2 MiB per viewer. Clear after every image
 * paint (including late tiles, LUT, preview and camera changes). No SVG pixels
 * or approximated pyramid samples enter the contrast decision. */
export class RingPixels {
  private blocks = new Map<string, ImageData>();
  private limit: number;
  constructor(limit = 128) { this.limit = limit; }
  clear() { this.blocks.clear(); }
  read(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): ImageData {
    return this.readSource((x,y,w,h)=>ctx.getImageData(x,y,w,h),x,y,w,h);
  }
  readSource(read:(x:number,y:number,w:number,h:number)=>ImageData,x:number,y:number,w:number,h:number):ImageData {
    const key = `${x}/${y}/${w}/${h}`;
    let block = this.blocks.get(key);
    if (block) this.blocks.delete(key);
    else block = read(x, y, w, h);
    this.blocks.set(key, block);
    while (this.blocks.size > this.limit) this.blocks.delete(this.blocks.keys().next().value!);
    return block;
  }
}

/** Display luma, with a dead band so a textured edge doesn't flicker. */
export function spotContrast(luma: number | null, previous: Contrast = 'light'): Contrast {
  if (luma == null || !Number.isFinite(luma)) return previous;
  if (luma > 0.55) return 'dark';
  if (luma < 0.45) return 'light';
  return previous;
}

/** Mean displayed RGB luma in a circumference ±2 CSS px (a disc for tiny rings).
 * Read only intersecting, canvas-clamped boxes, each at most 64×64 device pixels.
 * No SVG overlays are included. Null means the ring is entirely off canvas.
 */
export function ringLuminance(canvas: HTMLCanvasElement, sx: number, sy: number, r: number, dpr: number, pixels?: RingPixels, read?: (x:number,y:number,w:number,h:number)=>ImageData): number | null {
  if (![sx, sy, r, dpr].every(Number.isFinite) || r < 0 || dpr <= 0) return null;
  const ctx = read ? null : canvas.getContext('2d');
  if (!ctx && !read) return null;
  const cx = sx * dpr, cy = sy * dpr;
  const inner2 = Math.max(0, (r - 2) * dpr) ** 2, outer = (r + 2) * dpr, outer2 = outer ** 2;
  const x0 = Math.max(0, Math.floor(cx - outer)), x1 = Math.min(canvas.width, Math.ceil(cx + outer));
  const y0 = Math.max(0, Math.floor(cy - outer)), y1 = Math.min(canvas.height, Math.ceil(cy + outer));
  let sum = 0, count = 0;
  try {
    for (let y = Math.floor(y0 / 64) * 64; y < y1; y += 64) for (let x = Math.floor(x0 / 64) * 64; x < x1; x += 64) {
      const w = Math.min(64, canvas.width - x), h = Math.min(64, canvas.height - y);
      const near2 = Math.max(x - cx, 0, cx - (x + w)) ** 2 + Math.max(y - cy, 0, cy - (y + h)) ** 2;
      const far2 = Math.max(Math.abs(x - cx), Math.abs(x + w - cx)) ** 2 + Math.max(Math.abs(y - cy), Math.abs(y + h - cy)) ** 2;
      if (near2 > outer2 || far2 < inner2) continue;
      const { data } = read ? (pixels?pixels.readSource(read,x,y,w,h):read(x,y,w,h)) : pixels ? pixels.read(ctx!, x, y, w, h) : ctx!.getImageData(x, y, w, h);
      for (let j = Math.max(0, y0 - y); j < Math.min(h, y1 - y); j++) for (let i = Math.max(0, x0 - x); i < Math.min(w, x1 - x); i++) {
        const d2 = (x + i + 0.5 - cx) ** 2 + (y + j + 0.5 - cy) ** 2;
        if (d2 < inner2 || d2 > outer2) continue;
        const p = (j * w + i) * 4;
        sum += (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2]) / 255;
        count++;
      }
    }
  } catch {
    // A tainted or unavailable canvas must never interrupt a placement gesture.
    return null;
  }
  return count ? sum / count : null;
}

/** Cache displayed-ring samples, including the hysteresis colour. Geometry is
 * in screen pixels; a new image draw invalidates samples without losing colours. */
export class RingContrasts {
  private samples = new Map<string, { x: number; y: number; r: number; scene: number; colour: Contrast }>();
  update(rings: { id: string; x: number; y: number; r: number }[], scene: number, sample: (x: number, y: number, r: number) => number | null): Record<string, Contrast> {
    const next = new Map<string, { x: number; y: number; r: number; scene: number; colour: Contrast }>();
    const colours: Record<string, Contrast> = {};
    for (const ring of rings) {
      const previous = this.samples.get(ring.id);
      const same = previous && previous.x === ring.x && previous.y === ring.y && previous.r === ring.r && previous.scene === scene;
      const colour = same ? previous.colour : spotContrast(sample(ring.x, ring.y, ring.r), previous?.colour);
      next.set(ring.id, { ...ring, scene, colour });
      colours[ring.id] = colour;
    }
    this.samples = next;
    return colours;
  }
}

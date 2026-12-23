/** Bounded exact metrics for the current font; invalidate after web fonts load. */
export class TextWidths {
  private font = '';
  private values = new Map<string, number>();
  private measure: (text: string) => number;
  private cap: number;
  constructor(measure: (text: string) => number, cap = 256) { this.measure = measure; this.cap = cap; }
  setFont(font: string) { if (font !== this.font) { this.font = font; this.clear(); } }
  clear() { this.values.clear(); }
  width(text: string) {
    let width = this.values.get(text);
    if (width === undefined) {
      width = this.measure(text);
      if (this.values.size >= this.cap) this.values.delete(this.values.keys().next().value!);
      this.values.set(text, width);
    }
    return width;
  }
}

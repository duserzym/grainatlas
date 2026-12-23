/** Hold complete frame replacements until the current pointer gesture ends.
 * Each consumer keeps only its latest replacement; cleanup removes its slot. */
export class PrintGesture {
  active = false;
  private pending = new Map<object, () => void>();
  begin() { this.active = true; }
  defer(owner: object, install: () => void) {
    if (this.active) this.pending.set(owner, install);
    else install();
  }
  forget(owner: object) { this.pending.delete(owner); }
  end() {
    this.active = false;
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const install of pending) install();
  }
}

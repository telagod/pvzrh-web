/**
 * Preserve the logical lawn and the DOM at full size. Step the WebGL backing
 * store down on sustained overload, and only raise it after a long recovery.
 * Watch real display time, independent of pause, slow motion or game speed.
 */
export class BattleResolution {
  private elapsed = 0;
  private frames = 0;
  private fastWindows = 0;
  private slowWindows = 0;
  private upgradeBlocked = false;
  private lastUpgrade = false;

  constructor(public maximum: number, public current = maximum) {}

  setMaximum(maximum: number): void {
    if (maximum === this.maximum) return;
    // Resizing should not undo a reduction made under sustained load.
    const throttled = this.current < this.maximum;
    this.current = throttled ? Math.min(this.current, maximum) : maximum;
    this.maximum = maximum;
    this.frames = this.elapsed = this.fastWindows = this.slowWindows = 0;
    this.lastUpgrade = this.upgradeBlocked = false;
  }

  sample(elapsedMs: number): boolean {
    if (this.maximum <= 1 || elapsedMs <= 0 || elapsedMs > 250) return false;
    this.elapsed += elapsedMs;
    this.frames++;
    if (this.elapsed < 1500) return false;
    const mean = this.elapsed / this.frames;
    this.frames = this.elapsed = 0;
    this.slowWindows = mean > 30 ? this.slowWindows + 1 : 0;
    this.fastWindows = mean < 18.5 ? this.fastWindows + 1 : 0;
    if (this.slowWindows >= 2 && this.current > 1) {
      if (this.lastUpgrade) this.upgradeBlocked = true;
      this.lastUpgrade = false;
      this.current = Math.max(1, this.current - 0.5);
    } else if (!this.upgradeBlocked && this.fastWindows >= 6 && this.current < this.maximum) {
      this.lastUpgrade = true;
      this.current = Math.min(this.maximum, this.current + 0.5);
    } else return false;
    this.fastWindows = this.slowWindows = 0;
    return true;
  }
}

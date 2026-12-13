import type { Application } from 'pixi.js';
import { isForceLandscape, VIEW_H, VIEW_W } from '../utils/viewport';
import type { BattleResolution } from './BattleResolution';
import { attachPixiRecovery, isContextLost } from './pixiRecovery';

/** Include CSS magnification as well as the device pixel ratio. A 1080p
 * desktop at DPR 1 needs the same backing store as a 540p phone at DPR 2. */
export function backingScale(cssWidth: number, logicalWidth: number, dpr: number): number {
  const pixels = Math.round(cssWidth * dpr);
  return Math.min(2, Math.max(1, pixels / logicalWidth));
}

export function measureCanvas(host: HTMLElement, width = VIEW_W): number {
  const box = host.getBoundingClientRect();
  return backingScale(isForceLandscape() ? box.height : box.width, width, window.devicePixelRatio || 1);
}

export function resizeCanvas(app: Application, scale: number, width = VIEW_W, height = VIEW_H): void {
  if (app.renderer.resolution !== scale) app.renderer.resize(width, height, scale);
  // Pixi autoDensity writes inline pixel dimensions on each resize.
  app.canvas.style.width = '100%';
  app.canvas.style.height = '100%';
}

/** Keep the logical game coordinates unchanged when resizing, including
 * while paused or when the almanac is overlaid on a battle. */
export function mountCanvas(app: Application, host: HTMLElement, options: {
  width?: number;
  height?: number;
  quality?: BattleResolution;
  shouldTick?: () => boolean;
} = {}): () => void {
  const { width = VIEW_W, height = VIEW_H, quality } = options;
  const recover = attachPixiRecovery(app, options.shouldTick);
  const canvas = app.canvas;
  canvas.style.display = 'block';
  resizeCanvas(app, app.renderer.resolution, width, height);
  host.appendChild(canvas);

  let pending = 0;
  const update = () => {
    pending = 0;
    if (isContextLost(app)) return;
    const target = measureCanvas(host, width);
    quality?.setMaximum(target);
    const scale = quality?.current ?? target;
    if (app.renderer.resolution === scale) return;
    resizeCanvas(app, scale, width, height);
    if (!app.ticker.started) app.render();
  };
  const schedule = () => {
    if (!pending) pending = requestAnimationFrame(update);
  };
  // The almanac preview is scaled by an ancestor transform. Its own layout
  // box stays at a fixed size, so watch the stage's content box instead.
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
  observer?.observe(host.closest('#stage-shell') ?? host);
  window.addEventListener('resize', schedule);
  canvas.addEventListener('webglcontextrestored', schedule);
  schedule();
  return () => {
    if (pending) cancelAnimationFrame(pending);
    observer?.disconnect();
    window.removeEventListener('resize', schedule);
    canvas.removeEventListener('webglcontextrestored', schedule);
    recover();
  };
}

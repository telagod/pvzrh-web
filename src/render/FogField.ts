import { Container, Rectangle, Sprite, Texture } from 'pixi.js';
import type { PlantBehavior } from '../types/game';

interface Cloud {
  sprite: Sprite;
  x: number;
  y: number;
  row: number;
  col: number;
  phase: number;
  lit: boolean;
}

type Light = { row: number; col: number; beh: PlantBehavior };

/** A lantern clears 5 rows × 7 columns with clipped corners. */
export function lightsTile(plant: Light, row: number, col: number): boolean {
  const dy = Math.abs(row - plant.row);
  const dx = Math.abs(col - plant.col);
  if (plant.beh.light === 'lantern') return dy <= 2 && dx <= 3 && dx + dy < 5;
  if (plant.beh.light === 'cross') return dx + dy <= 1;
  return plant.beh.kind === 'torch' && dx <= 1 && dy <= 1;
}

/** The bundled 1680 × 190 image is a strip of eight individual clouds. */
export class FogField {
  private readonly frames: Texture[] = [];
  private readonly clouds: Cloud[] = [];
  private elapsed = 0;
  dirty = true;

  constructor(layer: Container, sheet: Texture, rows: number, cols: number,
    originX: number, originY: number, cellW: number, cellH: number) {
    const count = sheet.width === 1680 ? 8 : 1;
    const w = sheet.width / count;
    for (let i = 0; i < count; i++) {
      this.frames.push(new Texture({ source: sheet.source, frame: new Rectangle(w * i, 0, w, sheet.height) }));
    }
    for (let row = 0; row < rows; row++) {
      for (let col = 6; col < cols + 3; col++) {
        const phase = row * 3.3 + col * 2.1;
        const x = originX + (col + 0.5) * cellW + Math.cos(phase) * 11;
        const y = originY + (row + 0.5) * cellH + Math.sin(phase) * 9;
        const sprite = new Sprite(this.frames[(row * 5 + col * 3) % count]);
        sprite.anchor.set(0.5);
        sprite.position.set(x, y);
        sprite.width = cellW * 2.4;
        sprite.height = cellH * 2.35;
        sprite.rotation = Math.sin(phase) * 0.34;
        sprite.tint = row % 2 ? 0xc2d6e7 : 0xdce6f5;
        sprite.alpha = col === 6 ? 0.48 : 0.69;
        layer.addChild(sprite);
        this.clouds.push({ sprite, x, y, row, col, phase, lit: false });
      }
    }
  }

  update(dt: number, plants: readonly Light[], blownAway: boolean): void {
    this.elapsed += dt;
    if (this.dirty) {
      this.dirty = false;
      const lights = plants.filter(p => p.beh.light || p.beh.kind === 'torch');
      for (const cloud of this.clouds) cloud.lit = lights.some(p => lightsTile(p, cloud.row, cloud.col));
    }
    for (const cloud of this.clouds) {
      const { sprite, x, y, phase } = cloud;
      const wave = Math.sin(this.elapsed * 0.42 + phase);
      const opacity = cloud.col === 6 ? 0.48 : 0.69;
      const target = blownAway ? 0 : cloud.lit ? 0.03 : opacity + 0.055 * wave;
      sprite.alpha += (target - sprite.alpha) * Math.min(1, dt * (blownAway ? 5 : 2.4));
      sprite.visible = sprite.alpha > 0.008;
      if (sprite.visible) sprite.position.set(x + wave * 11, y + Math.cos(this.elapsed * 0.33 + phase) * 6);
    }
  }

  destroy(): void {
    for (const { sprite } of this.clouds) sprite.destroy();
    for (const frame of this.frames) frame.destroy(false);
  }
}

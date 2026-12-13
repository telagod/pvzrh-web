import { Sprite, type Container } from 'pixi.js';
import type { UnityRigInstance } from '../render/UnityRigInstance';

export function equipmentSprite(rig: UnityRigInstance | null, part: string, width: number): Sprite | undefined {
  const node = rig?.rig.data.nodes.find(n => n.name === part);
  const texture = node && rig?.rig.spriteTextures[node.sp];
  if (!texture) return;
  const view = new Sprite(texture);
  view.anchor.set(0.5);
  view.scale.set(width / Math.max(1, texture.width));
  return view;
}

type Kind = 'basketball' | 'airship';
interface Flight {
  kind: Kind;
  row: number;
  col: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  age: number;
  duration: number;
  height: number;
  sprite?: Sprite;
  bounced: boolean;
}

/** Hostile throws target a tile. A shot in flight survives its thrower, but
 * a plant moved to safety cannot be hit at its new location. */
export class EnemyProjectiles {
  private readonly flights: Flight[] = [];

  constructor(
    private readonly layer: Container,
    private readonly impact: (kind: Kind, row: number, col: number) => boolean,
  ) {}

  launch(kind: Kind, rig: UnityRigInstance | null, row: number, col: number,
    sx: number, groundY: number, tx: number): void {
    const ball = kind === 'basketball';
    const sprite = ball ? equipmentSprite(rig, 'Zombie_catapult_basketball', 22)
      : equipmentSprite(rig, 'Bomb', 27);
    const x = sx - (ball ? 35 : 0);
    const y = groundY - (ball ? 80 : 109);
    if (sprite) {
      sprite.position.set(x, y);
      this.layer.addChild(sprite);
    }
    const duration = ball ? Math.min(1.35, Math.max(0.7, Math.abs(tx - x) / 460)) : 0.53;
    const height = ball ? Math.min(105, Math.max(18, y - 74)) : 10;
    this.flights.push({ kind, row, col, x, y, tx, ty: groundY - 38, duration, height, sprite, age: 0, bounced: false });
  }

  update(dt: number): void {
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const shot = this.flights[i];
      const t = Math.min(1, (shot.age += dt) / shot.duration);
      if (shot.sprite) {
        const x = shot.x + (shot.tx - shot.x) * t;
        const y = shot.y + (shot.ty - shot.y) * t - 4 * shot.height * t * (1 - t);
        shot.sprite.position.set(x, y);
        shot.sprite.rotation += dt * (shot.kind === 'basketball' ? -8 : 3);
        if (shot.bounced) shot.sprite.alpha = 1 - t;
      }
      if (t < 1) continue;
      if (!shot.bounced && this.impact(shot.kind, shot.row, shot.col) && shot.sprite) {
        shot.bounced = true;
        shot.age = 0;
        shot.duration = 0.5;
        shot.height = 57;
        shot.x = shot.tx;
        shot.y = shot.ty;
        shot.tx += 95;
        shot.ty -= 40;
      } else {
        shot.sprite?.destroy();
        this.flights.splice(i, 1);
      }
    }
  }

  destroy(): void {
    for (const shot of this.flights) shot.sprite?.destroy();
    this.flights.length = 0;
  }
}

import { Sprite, type Container } from 'pixi.js';
import { assets } from '../assets/AssetLoader';

interface Source {
  uid: number;
  plantId: number;
  x: number;
  y: number;
  hp: number;
}
interface Target { uid: number; x: number; y: number; hot?: number }
interface Ball {
  owner: number;
  id: number;
  x: number;
  y: number;
  vy: number;
  wait: number;
  remainder: number;
  baseDamage: number;
  power: number;
  sprite: Sprite;
  seen: Set<number>;
}

/** Big nuts roll straight down a lane. An ultimate sun nut also launches
 * two smaller bouncing nuts. Use the same 20 ms contacts at all game speeds. */
export class EmperorRolls<T extends Target> {
  private readonly balls: Ball[] = [];
  get count(): number { return this.balls.length; }

  constructor(
    private readonly layer: Container,
    private readonly hostile: (z: T) => boolean,
    private readonly hit: (z: T, damage: number, push: number, sun: number) => void,
  ) {}

  private diameter(ball: Ball): number {
    return ball.vy ? 39 : Math.min(124, 78 + 8 * (ball.power - 1));
  }

  private size(ball: Ball): void {
    const frame = ball.sprite.texture;
    ball.sprite.scale.set(this.diameter(ball) / Math.max(1, frame.width, frame.height));
  }

  private create(p: Source, power: number, vy: number, damage: number, wait: number): Ball {
    const id = p.plantId;
    const sprite = new Sprite();
    sprite.anchor.set(0.5);
    const ball: Ball = {
      id, owner: p.uid, power, baseDamage: damage, vy, wait, remainder: 0,
      x: p.x + (wait ? 44 : 0), y: p.y - 32, sprite, seen: new Set(),
    };
    this.balls.push(ball);
    sprite.position.set(ball.x, ball.y);
    this.layer.addChild(sprite);
    const url = assets.getPlantPortraitUrl(id === 968 || id === 969 ? 1235 : id === 255 ? 255 : 251);
    if (url && typeof window !== 'undefined') {
      const fallback = assets.getCachedTexture(assets.getBulletTextureUrl('rollingnut'));
      if (fallback) sprite.texture = fallback;
      void assets.loadTexture(url).then(frame => {
        if (frame && !sprite.destroyed) {
          sprite.texture = frame;
          this.size(ball);
        }
      });
    }
    this.size(ball);
    return ball;
  }

  /** Repeated taps enlarge the waiting nut and restart its one-second fuse. */
  launch(p: Source, damage: number, automatic = false): number {
    if (p.plantId === 251 || p.plantId === 255) {
      this.create(p, 1, 0, damage, 0);
      return 1;
    }
    if (p.plantId === 963 && !automatic) {
      for (const vy of [-310, 310]) this.create(p, 1, vy, p.hp, 0);
    }
    const waiting = this.balls.find(b => b.owner === p.uid && b.wait > 0);
    if (waiting) {
      waiting.power += automatic ? 6 : 1;
      waiting.wait = 1;
      this.size(waiting);
      return waiting.power;
    }
    return this.create(p, automatic ? 6 : 1, 0, damage, automatic ? 0 : 1).power;
  }

  update(dt: number, enemies: readonly T[], top: number, bottom: number, right: number): void {
    for (let i = this.balls.length - 1; i >= 0; i--) {
      const ball = this.balls[i];
      const wait = Math.min(ball.wait, dt);
      ball.wait -= wait;
      ball.remainder += dt - wait;
      const radius = this.diameter(ball) * 0.5;
      while (ball.remainder + 1e-9 >= 0.02) {
        ball.remainder -= 0.02;
        ball.x += 6.2;
        if (ball.vy) {
          ball.y += ball.vy * 0.02;
          if (ball.y < top || ball.y > bottom) {
            ball.y = Math.max(top, Math.min(bottom, ball.y));
            ball.vy = -ball.vy;
          }
        }
        for (const z of enemies) {
          if (Math.abs(z.x - ball.x) > radius + 16 || Math.abs(z.y - 32 - ball.y) > (ball.vy ? 35 : 28) || !this.hostile(z)) continue;
          const first = !ball.seen.has(z.uid);
          if (ball.vy && !first) continue;
          if (first) ball.seen.add(z.uid);
          const fire = ball.id === 968 || ball.id === 969;
          const damage = ball.baseDamage * ball.power * (fire && z.hot ? 2 : 1);
          const sun = first && ball.id === 963 ? ball.vy ? 5 * ball.seen.size : 15 : 0;
          const push = ball.vy ? 0 : ball.id === 969 ? 3 : ball.id === 963 ? Math.min(3, ball.power) : 0;
          this.hit(z, damage, push, sun);
          if (ball.vy) ball.vy = -ball.vy;
        }
      }
      ball.sprite.position.set(ball.x, ball.y);
      ball.sprite.rotation += 310 * (dt - wait) / radius;
      if (ball.x > right + radius) {
        ball.sprite.destroy();
        this.balls.splice(i, 1);
      }
    }
  }

  destroy(): void {
    for (const ball of this.balls) ball.sprite.destroy();
    this.balls.length = 0;
  }
}

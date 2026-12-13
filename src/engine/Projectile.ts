import type { BulletKind, RigClip } from '../types/game';

const timing = new WeakMap<RigClip, number[]>();

/** The animation supplies release times only. One gameplay volley owns all shots. */
export function releaseTimes(clip?: RigClip): readonly number[] {
  if (!clip) return [];
  const cached = timing.get(clip);
  if (cached) return cached;
  const times = clip.events.filter(([, name]) => name === 'AnimShoot' || name === 'AnimShoot2').map(([t]) => t);
  timing.set(clip, times);
  return times;
}

export function projectileSize(kind: BulletKind): number {
  switch (kind) {
    case 'cob':
    case 'firecob':
    case 'icecob': return 64;
    case 'wintermelon':
    case 'melon': return 35;
    case 'rollingnut':
    case 'debris': return 32;
    case 'firepea':
    case 'sunspark':
    case 'doompea': return 34;
    case 'kernel':
    case 'puff': return 19;
    case 'cactus':
    case 'lightspike':
    case 'frostspike': return 28;
    case 'blazepea':
    case 'quickice':
    case 'quicklight': return 38;
    default: return 24;
  }
}

/** Earliest contact along the entire frame segment, including a stationary shot.
 * A 3x frame can cover over 70 px, wider than a target. */
export function contactFraction(x: number, y: number, dx: number, dy: number, zx: number, zy: number): number {
  const rx = zx - x;
  const ry = zy - 45 - y;
  if (Math.abs(rx) > 28 + Math.abs(dx) || Math.abs(ry) > 58 + Math.abs(dy)) return Infinity;
  let enter = 0;
  let exit = 1;
  if (dx !== 0) {
    const near = dx > 0 ? -28 : 28;
    enter = Math.max(enter, (rx + near) / dx);
    exit = Math.min(exit, (rx - near) / dx);
  }
  if (dy !== 0) {
    const near = dy > 0 ? -58 : 58;
    enter = Math.max(enter, (ry + near) / dy);
    exit = Math.min(exit, (ry - near) / dy);
  }
  return enter <= exit ? enter : Infinity;
}

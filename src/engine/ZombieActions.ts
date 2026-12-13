import type { UnityAnimator } from '../render/UnityAnimator';

/** Keep the gameplay clock independent of asset loading. These fallbacks
 * match the authored release events, including the full recovery period. */
const ACTIONS = {
  crush: { clip: 'attack', event: 'AnimCrash', hit: 1.8333, duration: 2.8333 },
  toss: { clip: 'throw', event: 'AnimThrow', hit: 2.25, duration: 2.8333 },
  basketball: { clip: 'shoot', event: 'AnimShoot', hit: 1.0667, duration: 2.0167 },
  ladder: { clip: 'set', event: 'AnimSetLadder', hit: 0.5, duration: 0.5 },
} as const;

export type ZombieAction = ReturnType<typeof beginZombieAction>;

export function beginZombieAction(kind: keyof typeof ACTIONS, animator: UnityAnimator | null, target = -1) {
  const spec = ACTIONS[kind];
  const clip = animator?.clips[spec.clip];
  const hit = clip?.events.find(([, event]) => event === spec.event)?.[0] ?? spec.hit;
  if (clip) animator?.playBaseOneShot(spec.clip, kind === 'basketball' ? 'rest' : 'walk');
  return { kind, target, age: 0, hit, duration: Math.max(hit, clip?.dur ?? spec.duration) };
}

/** Exactly one release even if a fast frame crosses both release and recovery. */
export function advanceZombieAction(action: ZombieAction, dt: number): boolean {
  const before = action.age < action.hit;
  action.age += dt;
  return before && action.age >= action.hit;
}

export const DOLL_INNER = new Map([[21, 22], [22, 23], [23, 2]]);

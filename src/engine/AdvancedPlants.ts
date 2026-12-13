/** A summoned ally is chosen when the mushroom acts, before its art starts loading. */
export function royalAlly(id: number, water: boolean): number {
  if (water) return 14;
  if (id === 917) return 104;
  return [104, 118, 15, 35][Math.floor(Math.random() * 4)];
}

export function isRoyalMushroom(id: number): boolean {
  return id === 900 || id === 917;
}

export function isPhoenix(id: number): boolean {
  return id === 919 || id === 962 || id === 999;
}

export function isEmperorNut(id: number): boolean {
  return id === 905 || id === 963 || id === 968 || id === 969;
}

/**
 * Each quick light spike contributes its own three-second bonus. Group hits
 * on the same tick so one projectile piercing a crowd needs only one entry.
 * Battle time stops on pause. Small pickups retain fractional bonus sun.
 */
export class LightReserve {
  private boosts: { until: number; hits: number }[] = [];
  private remainder = 0;
  private hits = 0;
  private sources = 0;

  track(id: number, delta: 1 | -1): void {
    if (id === 929 || id === 988 || id === 934) this.sources += delta;
  }

  addHit(now: number): void {
    this.expire(now);
    const last = this.boosts[this.boosts.length - 1];
    if (last && last.until === now + 3) last.hits++;
    else this.boosts.push({ until: now + 3, hits: 1 });
    this.hits++;
  }

  private expire(now: number): void {
    while (this.boosts.length && this.boosts[0].until <= now) this.hits -= this.boosts.shift()!.hits;
  }

  collect(now: number, sun: number, value: number): number {
    this.expire(now);
    // The third hit of a light spike spends sun above 15,000. A light
    // producer must let players reach that threshold, even without boosts.
    const cap = (this.sources ? 20000 : 9990) + 100 * this.hits;
    if (sun >= cap) return sun;
    const hundredths = value * this.hits + this.remainder;
    this.remainder = hundredths % 100;
    return Math.min(cap, sun + value + Math.floor(hundredths / 100));
  }
}

import { s16 } from './rail';

export const PAKKUN_RANGE = 2000;
export const PAKKUN_RECOVERY = 60;

// pal 80774a00, 80774a84 and 80774cb0. the timed path has no kart to aim at.
export function pakkunClip(frame: number, setting: number, attackLength: number, manualFrame?: number) {
  const idle = s16(setting);
  const elapsed = Math.max(0, Math.floor(frame));
  const hold = attackLength + PAKKUN_RECOVERY;
  const manual = manualFrame !== undefined && manualFrame >= 0 && manualFrame < hold;
  if (!manual && (idle <= 0 || elapsed < idle))
    return { name: 'wait', frame: elapsed };
  const t = manual ? manualFrame : (elapsed - idle) % (idle + hold);
  return t < attackLength ? { name: 'attack', frame: t } : { name: 'wait', frame: t - attackLength };
}

// pal 80775108 interpolates the collision sphere independently of the jaw joint
export function pakkunHead(frame: number) {
  const t = Math.max(0, 1 - Math.abs(frame - 20) / 10);
  return { y: 620 - 460 * t, z: 70 + 480 * t };
}

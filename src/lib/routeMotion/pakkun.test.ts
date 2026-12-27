import { describe, expect, it } from 'vitest';
import { objectPlacementSettings } from '../kmp';
import { pakkunClip, pakkunHead } from './pakkun';

describe('pakkun attack preview', () => {
  it('uses the placed idle time and the loaded clip length, including the recovery period', () => {
    const [idle] = objectPlacementSettings(0x194);
    expect(idle).toBe(360);
    const sample = (frame: number) => pakkunClip(frame, idle, 41);
    expect(sample(359)).toEqual({ name: 'wait', frame: 359 });
    expect(sample(360)).toEqual({ name: 'attack', frame: 0 });
    expect(sample(400)).toEqual({ name: 'attack', frame: 40 });
    expect(sample(401)).toEqual({ name: 'wait', frame: 0 });
    expect(sample(820)).toEqual({ name: 'wait', frame: 419 });
    expect(sample(821)).toEqual({ name: 'attack', frame: 0 });
    expect(sample(367)).toEqual({ name: 'attack', frame: 7 });
  });

  it('can show an attack manually on an idle plant without changing its timeline', () => {
    expect(pakkunClip(400, 0, 40)).toEqual({ name: 'wait', frame: 400 });
    expect(pakkunClip(65535, 0xffff, 40)).toEqual({ name: 'wait', frame: 65535 });
    expect(pakkunClip(400, 0, 40, 20)).toEqual({ name: 'attack', frame: 20 });
    expect(pakkunClip(400, 0, 40, 40)).toEqual({ name: 'wait', frame: 0 });
    expect(pakkunClip(400, 0, 40, 100)).toEqual({ name: 'wait', frame: 400 });
  });

  it('interpolates the head collision at the attack midpoint and returns to idle', () => {
    expect(pakkunHead(10)).toEqual({ y: 620, z: 70 });
    expect(pakkunHead(15)).toEqual({ y: 390, z: 310 });
    expect(pakkunHead(20)).toEqual({ y: 160, z: 550 });
    expect(pakkunHead(25)).toEqual(pakkunHead(15));
    expect(pakkunHead(30)).toEqual(pakkunHead(0));
  });
});

import { expect, it, vi } from 'vitest';
import { auroraHeight, fireballCount, FireSnakeController, RotorController } from './factory';
import { MotionRandom } from './flocks';
import type { FloorProbe } from './floor';
import { identityBasis } from './objects';
import { PressController } from './press';

const floor: FloorProbe = (_x, y, _z, r) =>
  y <= r ? { offset: [0, r - y, 0], normal: [0, 1, 0], mask: 1 } : null;

function advance(controller: { step(): void }, frames: number) {
  for (let i = 0; i < frames; i++) controller.step();
}

it('bounds the initial search over a hole and leaves the press editable at its placement', () => {
  const gap = vi.fn(() => null);
  const press = new PressController([15, 100, -5], [0, 1, 2], gap, 31);
  advance(press, 300);
  expect(gap).toHaveBeenCalledTimes(2048);
  expect(press.pos).toEqual([15, 100, -5]);
});

it('winds up, falls to the floor, plays the full squash and rises again', () => {
  const timed = new PressController([0, 100, 0], [0, 1, 2], floor, 31);
  const driven = new PressController([0, 100, 0], null, floor, 31);
  advance(driven, 90);
  expect(driven.pos[1]).toBe(100);
  driven.trigger();
  for (const press of [timed, driven]) {
    advance(press, 11);
    expect(press.pos[1]).toBe(200);
    advance(press, 12);
    expect(press.pos[1]).toBe(0);
    advance(press, 15);
    expect(press.animation).toBe(31);
    advance(press, 25);
    expect(press.animation).toBe(0);
    expect(press.pos[1]).toBe(100);
  }
  advance(timed, 3);
  advance(driven, 3);
  expect(timed.pos[1]).toBe(110);
  expect(driven.pos[1]).toBe(100);
});

it('moves all firebar arms at signed angular speed and pulses the ring radius', () => {
  const bar = new RotorController(false, [0, 0, 0], identityBasis(), [2, 90, 2, 2]);
  expect(bar.position(0)[0]).toBeCloseTo(200);
  expect(bar.position(1)[0]).toBeCloseTo(-200);
  expect(bar.position(2)[0]).toBeCloseTo(400);
  advance(bar, 60);
  expect(bar.position(0)[1]).toBeCloseTo(200);
  const ring = new RotorController(true, [0, 0, 0], identityBasis(), [4, 0x10000 - 60, 5, 2]);
  advance(ring, 90);
  expect(ring.position(0)[1]).toBeCloseTo(-300);
  expect(ring.position(1)[0]).toBeCloseTo(300);
  expect(fireballCount(false, [65535, 0, 0, 65535])).toBe(256);
  expect(fireballCount(true, [0, 0, 0, 0])).toBe(1);
});

it('delays the pipe launch and trails the head by ten frames per segment even with no repeat', () => {
  const snake = new FireSnakeController(true, [0, 0, 0], identityBasis(), [2, 0, 1400], floor, new MotionRandom());
  advance(snake, 2);
  expect(snake.visible).toBe(false);
  snake.step();
  expect(snake.pos).toEqual([10, 120, 0]);
  expect(snake.child(0)).toBeUndefined();
  advance(snake, 10);
  expect(snake.child(0)?.pos).toEqual([10, 120, 0]);
  expect(snake.child(1)).toBeUndefined();
  advance(snake, 10);
  expect(snake.child(1)?.pos).toEqual([10, 120, 0]);
});

it('evaluates the aurora at a fixed race frame, including after a rewind', () => {
  const start = auroraHeight(3750, 0);
  expect(auroraHeight(3750, 1800)).toBeCloseTo(40 * Math.PI);
  expect(start).not.toBeCloseTo(40 * Math.PI);
  expect(auroraHeight(3750, 0)).toBe(start);
});

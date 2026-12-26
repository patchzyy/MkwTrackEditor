/**
 * What the playtest HUD shows, derived from a `PlaytestRaceState` / `PlaytestKartState`.
 *
 * Pure and string-only, so the overlay component can compare two of these and re-render only
 * when something the user can actually see has changed.
 */

import type {
  PlaytestKartState,
  PlaytestMiniTurbo,
  PlaytestMiniTurboKind,
  PlaytestRaceState,
  PlaytestStage,
} from '../../lib/playtest/types';

/**
 * The frame the flag drops: Mario Kart Wii's 172-frame intro plus its 240-frame countdown.
 * Only the centred countdown text needs it, and both runtimes use the retail timing.
 */
export const PLAYTEST_RACE_START_FRAME = 412;

export interface PlaytestHudView {
  stage: PlaytestStage;
  /** `"1/3"`. */
  lap: string;
  /** `"0:00.000"`. */
  time: string;
  /** `"128 km/h"`. */
  speed: string;
  /** Big centred text during the intro and countdown; empty once the race is under way. */
  centerText: string;
  /** Set once the race is over. */
  finalTime: string | null;
  /** Mini-turbo charge bar under the speed, or `null` when nothing is charging. */
  charge: PlaytestHudCharge | null;
  /** Mushrooms left in the item slot, or `"∞"` when the slot is kept topped up. */
  mushrooms: number | '∞';
  held?: string;
  active?: string;
}

export interface PlaytestHudCharge {
  /** `"Stand-still mini-turbo"`, `"Release to boost!"`, `"Mini-turbo ready"`, ... */
  label: string;
  /** 0..100, whole percent. */
  percent: number;
  /** 0 charging towards blue, 1 blue ready (charging towards orange), 2 orange ready. */
  level: 0 | 1 | 2;
  kind: PlaytestMiniTurboKind;
}

/** What the charge bar says for a given mini-turbo state. */
export function playtestHudCharge(miniTurbo: PlaytestMiniTurbo): PlaytestHudCharge | null {
  if (miniTurbo.kind === 'none') return null;
  const percent = Math.round(Math.min(1, Math.max(0, miniTurbo.charge)) * 100);
  if (miniTurbo.kind === 'standstill') {
    return {
      kind: 'standstill',
      level: miniTurbo.level >= 1 ? 1 : 0,
      percent: miniTurbo.level >= 1 ? 100 : percent,
      label: miniTurbo.level >= 1 ? 'Release to boost!' : 'Stand-still mini-turbo',
    };
  }
  if (miniTurbo.level >= 2) return { kind: 'drift', level: 2, percent: 100, label: 'Super mini-turbo ready' };
  if (miniTurbo.level === 1) return { kind: 'drift', level: 1, percent, label: 'Mini-turbo ready' };
  return { kind: 'drift', level: 0, percent, label: 'Mini-turbo' };
}

/** `mm:ss.mmm`, the format the game's own timer uses. */
export function formatPlaytestTime(timeMs: number): string {
  const total = Number.isFinite(timeMs) && timeMs > 0 ? Math.floor(timeMs) : 0;
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const millis = total % 1000;
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

/**
 * Speed as the game's speedometers show it. Mario Kart Wii has no speedometer of its own; the
 * community ones (MKW-SP, Pulsar, CTGP) print `KartMove::speed()` directly with a "km/h" label,
 * so a Flame Runner tops out around 84, a mushroom pushes it past 100 and the hard cap is 120.
 */
export function formatPlaytestSpeed(speedUnitsPerFrame: number): string {
  const value = Number.isFinite(speedUnitsPerFrame) ? Math.abs(speedUnitsPerFrame) : 0;
  return `${Math.round(value)} km/h`;
}

/**
 * The big centred word. The countdown is the last three seconds before the flag; everything
 * earlier in the intro just says the track is getting ready.
 */
export function playtestCenterText(
  race: Pick<PlaytestRaceState, 'stage' | 'frame' | 'timeMs'>,
  raceStartFrame: number = PLAYTEST_RACE_START_FRAME,
): string {
  if (race.stage === 'finished') return 'Finished';
  if (race.stage === 'race') return race.timeMs < 1000 ? 'Go!' : '';
  const remaining = raceStartFrame - race.frame;
  if (race.stage === 'countdown' && remaining <= 180) return String(Math.max(1, Math.ceil(remaining / 60)));
  return 'Get ready';
}

export function buildPlaytestHudView(
  race: PlaytestRaceState,
  kart: Pick<PlaytestKartState, 'speed'> & Partial<Pick<PlaytestKartState, 'miniTurbo' | 'mushrooms' | 'item'>>,
  raceStartFrame: number = PLAYTEST_RACE_START_FRAME,
  infiniteMushrooms = false,
): PlaytestHudView {
  const { item } = kart;
  const held = item && item.count > 0 ? itemNames[item.id] : undefined;
  const active = item && item.frames > 0 ? itemNames[item.activeId] : undefined;
  return {
    stage: race.stage,
    lap: `${Math.max(1, race.lap)}/${Math.max(1, race.maxLap)}`,
    time: formatPlaytestTime(race.timeMs),
    speed: formatPlaytestSpeed(kart.speed),
    centerText: playtestCenterText(race, raceStartFrame),
    finalTime: race.stage === 'finished' ? formatPlaytestTime(race.timeMs) : null,
    charge: kart.miniTurbo ? playtestHudCharge(kart.miniTurbo) : null,
    mushrooms: infiniteMushrooms ? '∞' : Math.max(0, kart.mushrooms ?? 0),
    ...(held && item ? { held: held + (item.count > 1 ? ' ×' + item.count : '') } : {}),
    ...(active && item ? { active: active + ' ' + Math.ceil(item.frames / 60) + 's' } : {}),
  };
}

const itemNames: Record<number, string> = {
  0: 'Green shell', 1: 'Red shell', 2: 'Banana', 6: 'Bob-omb', 9: 'Star',
  11: 'Mega Mushroom', 14: 'Thunder Cloud', 16: 'Green shell',
};

function chargesEqual(a: PlaytestHudCharge | null, b: PlaytestHudCharge | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.label === b.label && a.percent === b.percent && a.level === b.level && a.kind === b.kind;
}

export function playtestHudViewsEqual(a: PlaytestHudView | null, b: PlaytestHudView | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.stage === b.stage &&
    a.lap === b.lap &&
    a.time === b.time &&
    a.speed === b.speed &&
    a.centerText === b.centerText &&
    a.finalTime === b.finalTime &&
    a.mushrooms === b.mushrooms &&
    a.held === b.held && a.active === b.active &&
    chargesEqual(a.charge, b.charge)
  );
}

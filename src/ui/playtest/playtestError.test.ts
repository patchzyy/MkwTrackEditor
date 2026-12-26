import { describe, expect, it } from 'vitest';
import { PlaytestError } from '../../lib/playtest/types';
import { describePlaytestError } from './usePlaytestSession';

describe('describePlaytestError', () => {
  it('turns an engine trap while loading into one sentence about the track', () => {
    const error = new PlaytestError('Kinoko trapped while trying to load the course.\n[KINOKO] ASSERT FAILED\nat RailSpline');
    expect(describePlaytestError(error)).toBe(
      'The game physics could not load this track: it uses route or object data the playtest does not support yet.',
    );
  });

  it('says the race stopped when the trap happens while driving', () => {
    const error = new PlaytestError('Kinoko trapped while trying to step the race.\nsome log');
    expect(describePlaytestError(error)).toMatch(/^The game physics stopped on /);
  });

  it('keeps only the first line of any other error', () => {
    expect(describePlaytestError(new Error('Could not load the shared game data.\nstack'))).toBe('Could not load the shared game data.');
    expect(describePlaytestError('plain text')).toBe('plain text');
  });
});

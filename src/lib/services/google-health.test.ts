import { describe, expect, it } from 'vitest';
import {
  GOOGLE_HEALTH_SCOPES,
  buildAuthUrl,
  dailyRollUpBody,
  durationToMinutes,
  nextDate,
  parseHeartRateZones,
  parseRestingHeartRate,
  parseSleep,
  parseSteps,
  parseTotalCalories,
  restingHeartRateFilter,
  sleepFilter
} from './google-health';

describe('dates and request bodies', () => {
  it('nextDate crosses month and year ends', () => {
    expect(nextDate('2026-12-05')).toBe('2026-12-06');
    expect(nextDate('2026-02-28')).toBe('2026-03-01');
    expect(nextDate('2026-12-31')).toBe('2027-01-01');
  });

  it('dailyRollUpBody covers exactly one civil day', () => {
    expect(dailyRollUpBody('2026-11-30')).toEqual({
      range: {
        start: { date: { year: 2026, month: 11, day: 30 }, time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } },
        end: { date: { year: 2026, month: 12, day: 1 }, time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } }
      },
      windowSizeDays: 1
    });
  });

  it('filters use the documented field names', () => {
    expect(sleepFilter('2026-12-05')).toBe(
      'sleep.interval.civil_end_time >= "2026-12-05" AND sleep.interval.civil_end_time < "2026-12-06"'
    );
    expect(restingHeartRateFilter('2026-12-05')).toBe(
      'daily_resting_heart_rate.date >= "2026-12-05" AND daily_resting_heart_rate.date < "2026-12-06"'
    );
  });

  it('auth URL asks for offline access, consent and all three scopes', () => {
    const url = new URL(buildAuthUrl('cid', 'https://ghostdash.dev/api/fitbit/callback', 'st'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('state')).toBe('st');
    expect(url.searchParams.get('redirect_uri')).toBe('https://ghostdash.dev/api/fitbit/callback');
    expect(url.searchParams.get('scope')?.split(' ')).toEqual(GOOGLE_HEALTH_SCOPES);
  });
});

describe('durationToMinutes', () => {
  it('parses protobuf durations', () => {
    expect(durationToMinutes('3600s')).toBe(60);
    expect(durationToMinutes('89.9s')).toBe(1);
    expect(durationToMinutes(undefined)).toBe(0);
    expect(durationToMinutes('garbage')).toBe(0);
  });
});

describe('parsers', () => {
  it('maps heart-rate zone durations to minutes', () => {
    const zones = parseHeartRateZones({
      rollupDataPoints: [{
        timeInHeartRateZone: {
          timeInHeartRateZones: [
            { heartRateZone: 'LIGHT', duration: '7200s' },
            { heartRateZone: 'MODERATE', duration: '1800s' },
            { heartRateZone: 'VIGOROUS', duration: '600s' },
            { heartRateZone: 'PEAK', duration: '120s' }
          ]
        }
      }]
    });
    expect(zones).toEqual({ light: 120, moderate: 30, vigorous: 10, peak: 2 });
  });

  it('returns null zones when nothing was recorded', () => {
    expect(parseHeartRateZones({})).toBeNull();
    expect(parseHeartRateZones({ rollupDataPoints: [{}] })).toBeNull();
  });

  it('reads resting HR, calories and steps (int64 as strings)', () => {
    expect(parseRestingHeartRate({ dataPoints: [{ dailyRestingHeartRate: { beatsPerMinute: '58' } }] })).toBe(58);
    expect(parseRestingHeartRate({})).toBeNull();
    expect(parseTotalCalories({ rollupDataPoints: [{ totalCalories: { kcalSum: 2417.6 } }] })).toBe(2418);
    expect(parseTotalCalories({ rollupDataPoints: [] })).toBeNull();
    expect(parseSteps({ rollupDataPoints: [{ steps: { countSum: '8430' } }] })).toBe(8430);
    expect(parseSteps({})).toBeNull();
  });

  it('picks the main sleep and sums stages', () => {
    const sleep = parseSleep({
      dataPoints: [
        {
          sleep: {
            type: 'CLASSIC',
            metadata: { mainSleep: false, nap: true },
            summary: { minutesInSleepPeriod: '40', minutesAsleep: '35', minutesAwake: '5' }
          }
        },
        {
          sleep: {
            type: 'STAGES',
            metadata: { mainSleep: true },
            summary: {
              minutesInSleepPeriod: '480',
              minutesAsleep: '432',
              minutesAwake: '48',
              stagesSummary: [
                { type: 'AWAKE', minutes: '48', count: '12' },
                { type: 'LIGHT', minutes: '250', count: '20' },
                { type: 'DEEP', minutes: '80', count: '4' },
                { type: 'REM', minutes: '102', count: '5' }
              ]
            }
          }
        }
      ]
    });
    expect(sleep).toEqual({ duration: 480, efficiency: 90, deep: 80, light: 250, rem: 102, awake: 48 });
  });

  it('falls back to the longest non-nap sleep without a mainSleep flag', () => {
    const sleep = parseSleep({
      dataPoints: [
        { sleep: { metadata: { nap: true }, summary: { minutesInSleepPeriod: '500', minutesAsleep: '500' } } },
        { sleep: { summary: { minutesInSleepPeriod: '300', minutesAsleep: '270', stagesSummary: [{ type: 'ASLEEP', minutes: '270' }, { type: 'RESTLESS', minutes: '30' }] } } }
      ]
    });
    expect(sleep).toEqual({ duration: 300, efficiency: 90, deep: 0, light: 270, rem: 0, awake: 30 });
  });

  it('returns null when there is no sleep', () => {
    expect(parseSleep({})).toBeNull();
    expect(parseSleep({ dataPoints: [] })).toBeNull();
  });
});

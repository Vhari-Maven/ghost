/**
 * Google Health API (v4) helpers — pure functions, no database or env access, so they can be unit tested.
 *
 * The legacy Fitbit Web API was shut down on 2026-10-30; Pixel Watch / Fitbit data now comes from
 * https://health.googleapis.com/v4 with ordinary Google OAuth 2.0.
 * Schemas: https://health.googleapis.com/$discovery/rest?version=v4
 */

export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_HEALTH_API_BASE = 'https://health.googleapis.com/v4/users/me';

/** Provider key for the oauth_tokens row. */
export const GOOGLE_HEALTH_PROVIDER = 'google_health';

export const GOOGLE_HEALTH_SCOPES = [
  // time-in-heart-rate-zone, total-calories, steps (and users/me/identity)
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  // daily-resting-heart-rate
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  // sleep
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly'
];

// ============================================
// API response shapes (subset of the discovery doc)
// ============================================

interface GoogleDate { year: number; month: number; day: number }

interface CivilDateTime {
  date: GoogleDate;
  time?: { hours?: number; minutes?: number; seconds?: number; nanos?: number };
}

type HeartRateZoneType = 'HEART_RATE_ZONE_TYPE_UNSPECIFIED' | 'LIGHT' | 'MODERATE' | 'VIGOROUS' | 'PEAK';

export interface DailyRollupDataPoint {
  civilStartTime?: CivilDateTime;
  civilEndTime?: CivilDateTime;
  timeInHeartRateZone?: {
    timeInHeartRateZones?: Array<{ heartRateZone?: HeartRateZoneType; duration?: string }>;
  };
  totalCalories?: { kcalSum?: number };
  steps?: { countSum?: string };
}

export interface DailyRollUpResponse {
  rollupDataPoints?: DailyRollupDataPoint[];
  nextPageToken?: string;
}

type SleepStageType = 'SLEEP_STAGE_TYPE_UNSPECIFIED' | 'AWAKE' | 'LIGHT' | 'DEEP' | 'REM' | 'ASLEEP' | 'RESTLESS';

export interface SleepDataPoint {
  sleep?: {
    type?: 'SLEEP_TYPE_UNSPECIFIED' | 'CLASSIC' | 'STAGES';
    interval?: { startTime?: string; endTime?: string };
    metadata?: { mainSleep?: boolean; nap?: boolean };
    summary?: {
      minutesInSleepPeriod?: string;
      minutesAsleep?: string;
      minutesAwake?: string;
      stagesSummary?: Array<{ type?: SleepStageType; minutes?: string; count?: string }>;
    };
  };
}

export interface DataPointsResponse<T> {
  dataPoints?: T[];
  nextPageToken?: string;
}

export interface RestingHeartRateDataPoint {
  dailyRestingHeartRate?: { date?: GoogleDate; beatsPerMinute?: string };
}

export interface GoogleTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string; // only on the first grant (and with prompt=consent); refreshes reuse the old one
  scope: string;
  token_type: string;
  id_token?: string;
}

// ============================================
// Request builders
// ============================================

/** Next calendar day of a YYYY-MM-DD string (no time zone involved). */
export function nextDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return next.toISOString().slice(0, 10);
}

function toGoogleDate(date: string): GoogleDate {
  const [year, month, day] = date.split('-').map(Number);
  return { year, month, day };
}

/** dailyRollUp body for exactly one civil (local) day: [date 00:00, date+1 00:00). */
export function dailyRollUpBody(date: string) {
  const midnight = { hours: 0, minutes: 0, seconds: 0, nanos: 0 };
  return {
    range: {
      start: { date: toGoogleDate(date), time: midnight },
      end: { date: toGoogleDate(nextDate(date)), time: midnight }
    },
    windowSizeDays: 1
  };
}

/** Sleep "belongs" to the day it ends on (same as Fitbit's dateOfSleep). */
export function sleepFilter(date: string): string {
  return `sleep.interval.civil_end_time >= "${date}" AND sleep.interval.civil_end_time < "${nextDate(date)}"`;
}

export function restingHeartRateFilter(date: string): string {
  return `daily_resting_heart_rate.date >= "${date}" AND daily_resting_heart_rate.date < "${nextDate(date)}"`;
}

export function buildAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: GOOGLE_HEALTH_SCOPES.join(' '),
    access_type: 'offline', // get a refresh token
    prompt: 'consent', // always re-issue the refresh token on reconnect
    include_granted_scopes: 'true',
    state
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

// ============================================
// Parsers
// ============================================

/** Parse a protobuf JSON Duration ("3600s", "90.5s") into whole minutes. */
export function durationToMinutes(duration: string | undefined): number {
  if (!duration) return 0;
  const seconds = parseFloat(duration.replace(/s$/, ''));
  return Number.isFinite(seconds) ? Math.round(seconds / 60) : 0;
}

function toInt(value: string | number | undefined): number {
  if (value === undefined || value === null) return 0;
  const n = typeof value === 'number' ? value : parseInt(value, 10);
  return Number.isFinite(n) ? n : 0;
}

/** Minutes per heart-rate zone for one day; null when the watch recorded nothing. */
export function parseHeartRateZones(res: DailyRollUpResponse): {
  light: number;
  moderate: number;
  vigorous: number;
  peak: number;
} | null {
  const zones = res.rollupDataPoints?.[0]?.timeInHeartRateZone?.timeInHeartRateZones;
  if (!zones) return null;

  const result = { light: 0, moderate: 0, vigorous: 0, peak: 0 };
  for (const z of zones) {
    const minutes = durationToMinutes(z.duration);
    switch (z.heartRateZone) {
      case 'LIGHT': result.light += minutes; break;
      case 'MODERATE': result.moderate += minutes; break;
      case 'VIGOROUS': result.vigorous += minutes; break;
      case 'PEAK': result.peak += minutes; break;
    }
  }
  return result;
}

export function parseRestingHeartRate(res: DataPointsResponse<RestingHeartRateDataPoint>): number | null {
  const bpm = res.dataPoints?.find(p => p.dailyRestingHeartRate?.beatsPerMinute)?.dailyRestingHeartRate?.beatsPerMinute;
  return bpm ? toInt(bpm) : null;
}

export function parseTotalCalories(res: DailyRollUpResponse): number | null {
  const kcal = res.rollupDataPoints?.[0]?.totalCalories?.kcalSum;
  return kcal === undefined ? null : Math.round(kcal);
}

export function parseSteps(res: DailyRollUpResponse): number | null {
  const count = res.rollupDataPoints?.[0]?.steps?.countSum;
  return count === undefined ? null : toInt(count);
}

/** Main sleep of the day with stage minutes; null when there is none. */
export function parseSleep(res: DataPointsResponse<SleepDataPoint>): {
  duration: number; // minutes in the sleep period (bedtime to wake)
  efficiency: number; // minutes asleep / minutes in period, 0-100
  deep: number;
  light: number;
  rem: number;
  awake: number;
} | null {
  const sleeps = (res.dataPoints ?? []).map(p => p.sleep).filter(s => s !== undefined);
  if (sleeps.length === 0) return null;

  const main =
    sleeps.find(s => s.metadata?.mainSleep) ??
    // Fall back to the longest non-nap sleep
    [...sleeps]
      .filter(s => !s.metadata?.nap)
      .sort((a, b) => toInt(b.summary?.minutesInSleepPeriod) - toInt(a.summary?.minutesInSleepPeriod))[0];
  if (!main?.summary) return null;

  const stages: Record<string, number> = {};
  for (const st of main.summary.stagesSummary ?? []) {
    if (st.type) stages[st.type] = (stages[st.type] ?? 0) + toInt(st.minutes);
  }

  const inPeriod = toInt(main.summary.minutesInSleepPeriod);
  const asleep = toInt(main.summary.minutesAsleep);

  return {
    duration: inPeriod,
    efficiency: inPeriod > 0 ? Math.round((asleep / inPeriod) * 100) : 0,
    deep: stages.DEEP ?? 0,
    // Classic (no-stages) sleeps only report ASLEEP/RESTLESS; count ASLEEP as light
    light: (stages.LIGHT ?? 0) + (stages.ASLEEP ?? 0),
    rem: stages.REM ?? 0,
    awake: toInt(main.summary.minutesAwake) || (stages.AWAKE ?? 0) + (stages.RESTLESS ?? 0)
  };
}

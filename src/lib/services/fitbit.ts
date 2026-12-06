/**
 * Pixel Watch / Fitbit health data via the Google Health API.
 *
 * The legacy Fitbit Web API (api.fitbit.com) was decommissioned on 2026-10-30. This service keeps its
 * old name and exports so the scheduler, settings and analytics code didn't have to move, but it now
 * talks to https://health.googleapis.com/v4 with Google OAuth. Pure request/response helpers live in
 * ./google-health.ts.
 */
import { db } from '$lib/db';
import { oauthTokens, fitbitDailyData } from '$lib/db/schema';
import type { FitbitDailyData, NewFitbitDailyData } from '$lib/db/schema';
import { desc, eq, inArray } from 'drizzle-orm';
import { env } from '$env/dynamic/private';
import { getLocalDateString } from '$lib/utils/date';
import {
  GOOGLE_HEALTH_API_BASE,
  GOOGLE_HEALTH_PROVIDER,
  GOOGLE_REVOKE_URL,
  GOOGLE_TOKEN_URL,
  dailyRollUpBody,
  parseHeartRateZones,
  parseRestingHeartRate,
  parseSleep,
  parseSteps,
  parseTotalCalories,
  restingHeartRateFilter,
  sleepFilter,
  type DailyRollUpResponse,
  type DataPointsResponse,
  type GoogleTokenResponse,
  type RestingHeartRateDataPoint,
  type SleepDataPoint
} from './google-health';

// ============================================
// Constants
// ============================================

// Token expiration buffer (refresh 5 minutes before expiry)
const TOKEN_EXPIRY_BUFFER_MS = 5 * 60 * 1000;

// Delay between days during a backfill. Google Health allows 300 requests/user/minute;
// each day makes 6 calls, so this keeps us well under.
const API_RATE_LIMIT_DELAY_MS = 500;

// Old Fitbit Web API token rows: dead since 2026-10-30, removed on connect/disconnect.
const LEGACY_PROVIDER = 'fitbit';

// ============================================
// Types
// ============================================

export interface FitbitTokenData {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  userId: string | null;
  scope: string | null;
}

export interface SyncResult {
  date: string;
  success: boolean;
  error?: string;
  data?: Partial<NewFitbitDailyData>;
}

export function isGoogleHealthConfigured(): boolean {
  return !!env.GOOGLE_HEALTH_CLIENT_ID && !!env.GOOGLE_HEALTH_CLIENT_SECRET;
}

// ============================================
// Token Management
// ============================================

async function getTokenRow() {
  return db
    .select()
    .from(oauthTokens)
    .where(eq(oauthTokens.provider, GOOGLE_HEALTH_PROVIDER))
    .get();
}

/**
 * Check if Google Health is connected (has stored tokens)
 */
export async function isFitbitConnected(): Promise<boolean> {
  return (await getTokenRow()) !== undefined;
}

/**
 * Get token data (without refreshing)
 */
export async function getFitbitTokenData(): Promise<FitbitTokenData | null> {
  const token = await getTokenRow();
  if (!token) return null;

  return {
    accessToken: token.accessToken,
    refreshToken: token.refreshToken,
    expiresAt: token.expiresAt,
    userId: token.userId,
    scope: token.scope
  };
}

// Share one in-flight refresh between concurrent callers
let refreshInFlight: Promise<FitbitTokenData | null> | null = null;

/**
 * Get a valid access token, refreshing if necessary
 */
export async function getFitbitAccessToken(): Promise<string | null> {
  const tokenData = await getFitbitTokenData();
  if (!tokenData) return null;

  if (tokenData.expiresAt - TOKEN_EXPIRY_BUFFER_MS <= Date.now()) {
    console.log('[Google Health] Token expired, refreshing...');
    refreshInFlight ??= refreshToken(tokenData.refreshToken).finally(() => {
      refreshInFlight = null;
    });
    const refreshed = await refreshInFlight;
    if (!refreshed) {
      console.error('[Google Health] Failed to refresh token');
      return null;
    }
    return refreshed.accessToken;
  }

  return tokenData.accessToken;
}

/**
 * Exchange an authorization code or refresh token at Google's token endpoint
 */
export async function requestGoogleToken(params: Record<string, string>): Promise<GoogleTokenResponse> {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_HEALTH_CLIENT_ID || '',
      client_secret: env.GOOGLE_HEALTH_CLIENT_SECRET || '',
      ...params
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Google token request failed: ${response.status} ${errorText}`);
  }

  return response.json();
}

async function refreshToken(refreshToken: string): Promise<FitbitTokenData | null> {
  try {
    const data = await requestGoogleToken({
      grant_type: 'refresh_token',
      refresh_token: refreshToken
    });
    const expiresAt = Date.now() + data.expires_in * 1000;
    // Google normally keeps the same refresh token; store a new one if it sends one
    const newRefreshToken = data.refresh_token ?? refreshToken;

    await db
      .update(oauthTokens)
      .set({
        accessToken: data.access_token,
        refreshToken: newRefreshToken,
        expiresAt,
        scope: data.scope,
        updatedAt: new Date().toISOString()
      })
      .where(eq(oauthTokens.provider, GOOGLE_HEALTH_PROVIDER));

    console.log('[Google Health] Token refreshed successfully');

    const row = await getTokenRow();
    return {
      accessToken: data.access_token,
      refreshToken: newRefreshToken,
      expiresAt,
      userId: row?.userId ?? null,
      scope: data.scope
    };
  } catch (error) {
    // invalid_grant here means the refresh token was revoked or expired
    // (7 days while the OAuth consent screen is in "Testing"): reconnect in Settings.
    console.error('[Google Health] Token refresh error:', error);
    return null;
  }
}

/**
 * Fetch the Google Health user id (numeric healthUserId) for display
 */
export async function fetchHealthUserId(accessToken: string): Promise<string | null> {
  try {
    const response = await fetch(`${GOOGLE_HEALTH_API_BASE}/identity`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!response.ok) {
      console.error('[Google Health] Identity fetch failed:', response.status, await response.text());
      return null;
    }
    const data: { healthUserId?: string; legacyUserId?: string } = await response.json();
    return data.healthUserId ?? data.legacyUserId ?? null;
  } catch (error) {
    console.error('[Google Health] Identity fetch error:', error);
    return null;
  }
}

/**
 * Store new tokens after the OAuth callback
 */
export async function storeFitbitToken(
  accessToken: string,
  refreshToken: string,
  expiresIn: number,
  userId: string | null,
  scope: string
): Promise<void> {
  const expiresAt = Date.now() + expiresIn * 1000;
  const now = new Date().toISOString();

  const existing = await getTokenRow();

  if (existing) {
    await db
      .update(oauthTokens)
      .set({ accessToken, refreshToken, expiresAt, userId, scope, updatedAt: now })
      .where(eq(oauthTokens.provider, GOOGLE_HEALTH_PROVIDER));
  } else {
    await db.insert(oauthTokens).values({
      provider: GOOGLE_HEALTH_PROVIDER,
      accessToken,
      refreshToken,
      expiresAt,
      userId,
      scope,
      createdAt: now,
      updatedAt: now
    });
  }

  // The legacy Fitbit tokens can't be used any more
  await db.delete(oauthTokens).where(eq(oauthTokens.provider, LEGACY_PROVIDER));

  console.log('[Google Health] Token stored successfully');
}

/**
 * Revoke and delete tokens (disconnect)
 */
export async function deleteFitbitToken(): Promise<void> {
  const token = await getTokenRow();
  if (token) {
    try {
      await fetch(GOOGLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: token.refreshToken })
      });
    } catch (error) {
      console.error('[Google Health] Token revoke failed (deleting locally anyway):', error);
    }
  }

  await db
    .delete(oauthTokens)
    .where(inArray(oauthTokens.provider, [GOOGLE_HEALTH_PROVIDER, LEGACY_PROVIDER]));

  console.log('[Google Health] Token deleted (disconnected)');
}

// ============================================
// API Calls
// ============================================

async function healthGet<T>(path: string, params: Record<string, string>, token: string): Promise<T | null> {
  const url = `${GOOGLE_HEALTH_API_BASE}/${path}?${new URLSearchParams(params).toString()}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    console.error(`[Google Health] GET ${path} failed:`, response.status, await response.text());
    return null;
  }
  return response.json();
}

async function dailyRollUp(dataType: string, date: string, token: string): Promise<DailyRollUpResponse | null> {
  const response = await fetch(`${GOOGLE_HEALTH_API_BASE}/dataTypes/${dataType}/dataPoints:dailyRollUp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(dailyRollUpBody(date))
  });
  if (!response.ok) {
    console.error(`[Google Health] ${dataType} dailyRollUp failed:`, response.status, await response.text());
    return null;
  }
  return response.json();
}

/**
 * Fetch heart rate zone minutes and resting heart rate for a date
 * @param date - YYYY-MM-DD (local civil date)
 * @param token - Optional pre-fetched access token (avoids racing refreshes when called in parallel)
 */
export async function fetchHeartRate(date: string, token?: string): Promise<{
  zones: { light: number; fatBurn: number; cardio: number; peak: number } | null;
  restingHeartRate: number | null;
} | null> {
  const accessToken = token ?? await getFitbitAccessToken();
  if (!accessToken) return null;

  try {
    const [zonesRes, restingRes] = await Promise.all([
      dailyRollUp('time-in-heart-rate-zone', date, accessToken),
      healthGet<DataPointsResponse<RestingHeartRateDataPoint>>(
        'dataTypes/daily-resting-heart-rate/dataPoints',
        { filter: restingHeartRateFilter(date) },
        accessToken
      )
    ]);

    const zones = zonesRes ? parseHeartRateZones(zonesRes) : null;
    const restingHeartRate = restingRes ? parseRestingHeartRate(restingRes) : null;
    if (!zones && restingHeartRate === null) return null;

    return {
      zones: zones && {
        light: zones.light,
        fatBurn: zones.moderate,
        cardio: zones.vigorous,
        peak: zones.peak
      },
      restingHeartRate
    };
  } catch (error) {
    console.error('[Google Health] Heart rate fetch error:', error);
    return null;
  }
}

/**
 * Fetch the main sleep that ended on a date
 * @param date - YYYY-MM-DD (local civil date)
 * @param token - Optional pre-fetched access token
 */
export async function fetchSleep(date: string, token?: string): Promise<{
  duration: number; // minutes
  efficiency: number; // percentage
  deep: number;
  light: number;
  rem: number;
  awake: number;
} | null> {
  const accessToken = token ?? await getFitbitAccessToken();
  if (!accessToken) return null;

  try {
    // Sleep must use :reconcile (merged across sources) and filter on end time
    const data = await healthGet<DataPointsResponse<SleepDataPoint>>(
      'dataTypes/sleep/dataPoints:reconcile',
      { filter: sleepFilter(date), pageSize: '25' },
      accessToken
    );
    return data ? parseSleep(data) : null;
  } catch (error) {
    console.error('[Google Health] Sleep fetch error:', error);
    return null;
  }
}

/**
 * Fetch total calories and steps for a date
 * @param date - YYYY-MM-DD (local civil date)
 * @param token - Optional pre-fetched access token
 */
export async function fetchActivity(date: string, token?: string): Promise<{
  calories: number | null;
  steps: number | null;
} | null> {
  const accessToken = token ?? await getFitbitAccessToken();
  if (!accessToken) return null;

  try {
    const [caloriesRes, stepsRes] = await Promise.all([
      dailyRollUp('total-calories', date, accessToken),
      dailyRollUp('steps', date, accessToken)
    ]);
    const calories = caloriesRes ? parseTotalCalories(caloriesRes) : null;
    const steps = stepsRes ? parseSteps(stepsRes) : null;
    if (calories === null && steps === null) return null;
    return { calories, steps };
  } catch (error) {
    console.error('[Google Health] Activity fetch error:', error);
    return null;
  }
}

// ============================================
// Sync Operations
// ============================================

/**
 * Sync all health data for a specific date
 */
export async function syncFitbitDate(date: string): Promise<SyncResult> {
  console.log(`[Google Health] Syncing data for ${date}...`);

  try {
    // Get token ONCE before the parallel fetches so they don't each refresh
    const token = await getFitbitAccessToken();
    if (!token) {
      return { date, success: false, error: 'No valid Google Health token — reconnect in Settings' };
    }

    const [heartRate, sleep, activity] = await Promise.all([
      fetchHeartRate(date, token),
      fetchSleep(date, token),
      fetchActivity(date, token)
    ]);

    const dataToStore: NewFitbitDailyData = {
      date,
      zoneOutOfRange: null, // not reported by Google Health
      zoneLight: heartRate?.zones?.light ?? null,
      zoneFatBurn: heartRate?.zones?.fatBurn ?? null,
      zoneCardio: heartRate?.zones?.cardio ?? null,
      zonePeak: heartRate?.zones?.peak ?? null,
      restingHeartRate: heartRate?.restingHeartRate ?? null,
      sleepDuration: sleep?.duration ?? null,
      sleepEfficiency: sleep?.efficiency ?? null,
      sleepDeep: sleep?.deep ?? null,
      sleepLight: sleep?.light ?? null,
      sleepRem: sleep?.rem ?? null,
      sleepAwake: sleep?.awake ?? null,
      caloriesBurned: activity?.calories ?? null,
      steps: activity?.steps ?? null,
      syncedAt: new Date().toISOString()
    };

    await db
      .insert(fitbitDailyData)
      .values(dataToStore)
      .onConflictDoUpdate({ target: fitbitDailyData.date, set: dataToStore });

    console.log(`[Google Health] Synced ${date}: HR zones=${heartRate?.zones ? 'yes' : 'no'}, sleep=${sleep ? 'yes' : 'no'}, calories=${activity?.calories ?? 'no'}, steps=${activity?.steps ?? 'no'}`);

    return { date, success: true, data: dataToStore };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Google Health] Sync failed for ${date}:`, errorMessage);
    return { date, success: false, error: errorMessage };
  }
}

/**
 * Sync today's data
 */
export async function syncFitbitToday(): Promise<SyncResult> {
  return syncFitbitDate(getLocalDateString(new Date()));
}

/**
 * Sync a range of dates (for backfill)
 */
export async function syncFitbitDateRange(startDate: string, endDate: string): Promise<SyncResult[]> {
  const results: SyncResult[] = [];
  const current = new Date(startDate + 'T00:00:00');
  const end = new Date(endDate + 'T00:00:00');

  console.log(`[Google Health] Syncing date range: ${startDate} to ${endDate}`);

  while (current <= end) {
    results.push(await syncFitbitDate(getLocalDateString(current)));
    await new Promise(r => setTimeout(r, API_RATE_LIMIT_DELAY_MS));
    current.setDate(current.getDate() + 1);
  }

  const successful = results.filter(r => r.success).length;
  console.log(`[Google Health] Range sync complete: ${successful}/${results.length} days synced`);

  return results;
}

/**
 * Get the most recent sync timestamp
 */
export async function getLastSyncTime(): Promise<string | null> {
  const latest = await db
    .select({ syncedAt: fitbitDailyData.syncedAt })
    .from(fitbitDailyData)
    .orderBy(desc(fitbitDailyData.syncedAt))
    .limit(1)
    .get();

  return latest?.syncedAt || null;
}

/**
 * Get stored data for a specific date
 */
export async function getFitbitDataForDate(date: string): Promise<FitbitDailyData | null> {
  return db
    .select()
    .from(fitbitDailyData)
    .where(eq(fitbitDailyData.date, date))
    .get() || null;
}

import { db } from '$lib/db';
import { exerciseSessions, exerciseLogs, fitnessEntries, fitbitDailyData } from '$lib/db/schema';
import type { WorkoutType } from '$lib/db/schema';
import { eq, and, gte, desc, sql } from 'drizzle-orm';
import { EXERCISES } from '$lib/data/exercises';
import { getLocalDateString } from '$lib/utils/date';
import { getTargetWeight } from '$lib/services/fitness-goals';

// ============================================
// Types
// ============================================

export interface ExerciseProgressPoint {
  date: string;
  exerciseId: string;
  maxWeight: number | null;
  maxReps: number | null;
  totalVolume: number; // weight × reps summed across sets
  totalSets: number;
}

export interface ExerciseProgressSeries {
  exerciseId: string;
  exerciseName: string;
  category: string;
  dataPoints: ExerciseProgressPoint[];
  trend: 'improving' | 'maintaining' | 'declining' | 'insufficient_data';
  percentChange: number | null;
}

export interface WorkoutConsistencyDay {
  date: string;
  workoutType: WorkoutType | null;
  completed: boolean;
  exerciseCount: number;
  totalSets: number;
}

export interface MonthlySummary {
  month: string; // "2025-01"
  totalWorkouts: number;
  completedWorkouts: number;
  workoutsByType: Record<WorkoutType, number>;
  averageSetsPerWorkout: number;
  topExercises: Array<{
    exerciseId: string;
    exerciseName: string;
    totalVolume: number;
    sessions: number;
  }>;
}

// ============================================
// Constants
// ============================================

const VALID_WORKOUT_TYPES: readonly WorkoutType[] = ['upper_push', 'lower', 'upper_pull', 'recovery'];

// Trend calculation thresholds
const EXERCISE_TREND_THRESHOLD_PERCENT = 5; // For exercise volume trends
const MORNING_TREND_THRESHOLD_PERCENT = 2; // For morning tracker trends (more sensitive)

// Period-aware thresholds for weight (percent change)
const WEIGHT_TREND_THRESHOLDS: Record<number, number> = {
  7: 1,     // 1% threshold for 7 days (~1.8 lbs at 178 lbs)
  14: 1.5,  // 1.5% threshold for 14 days (~2.7 lbs)
  30: 2,    // 2% threshold for 30 days (~3.5 lbs)
  90: 2.5   // 2.5% threshold for 90 days (~4.5 lbs)
};

// Tolerance around target weight to consider "at goal" (in lbs)
const TARGET_WEIGHT_TOLERANCE = 3;

// ============================================
// Validation Utilities
// ============================================

function isValidWorkoutType(value: unknown): value is WorkoutType {
  return typeof value === 'string' && VALID_WORKOUT_TYPES.includes(value as WorkoutType);
}

// ============================================
// Date Utilities
// ============================================

function getDateDaysAgo(daysBack: number): string {
  const date = new Date();
  date.setDate(date.getDate() - daysBack);
  return getLocalDateString(date);
}

function getMonthString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function getMonthDateRange(monthStr: string): { start: string; end: string } {
  const [year, month] = monthStr.split('-').map(Number);
  const start = `${year}-${String(month).padStart(2, '0')}-01`;

  // Get last day of month
  const lastDay = new Date(year, month, 0).getDate();
  const end = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

  return { start, end };
}

// ============================================
// Exercise Progress
// ============================================

export async function getExerciseProgress(
  exerciseId: string,
  daysBack: number = 30
): Promise<ExerciseProgressSeries> {
  const startDate = getDateDaysAgo(daysBack);
  const exercise = EXERCISES[exerciseId];

  const logs = await db
    .select({
      date: exerciseSessions.date,
      weight: exerciseLogs.weight,
      reps: exerciseLogs.reps,
      setNumber: exerciseLogs.setNumber,
      completed: exerciseLogs.completed
    })
    .from(exerciseLogs)
    .innerJoin(exerciseSessions, eq(exerciseLogs.sessionId, exerciseSessions.id))
    .where(and(
      eq(exerciseLogs.exerciseId, exerciseId),
      gte(exerciseSessions.date, startDate)
    ))
    .orderBy(exerciseSessions.date);

  // Group by date and calculate metrics
  const byDate = new Map<string, typeof logs>();
  for (const log of logs) {
    const existing = byDate.get(log.date) || [];
    existing.push(log);
    byDate.set(log.date, existing);
  }

  const dataPoints: ExerciseProgressPoint[] = [];
  for (const [date, dayLogs] of byDate) {
    const weights = dayLogs.filter(l => l.weight != null).map(l => l.weight!);
    const reps = dayLogs.filter(l => l.reps != null).map(l => l.reps!);

    // Calculate volume: sum of (weight × reps) for each set
    let totalVolume = 0;
    for (const log of dayLogs) {
      if (log.weight != null && log.reps != null) {
        totalVolume += log.weight * log.reps;
      }
    }

    dataPoints.push({
      date,
      exerciseId,
      maxWeight: weights.length > 0 ? Math.max(...weights) : null,
      maxReps: reps.length > 0 ? Math.max(...reps) : null,
      totalVolume,
      totalSets: dayLogs.length
    });
  }

  // Sort by date ascending
  dataPoints.sort((a, b) => a.date.localeCompare(b.date));

  const { trend, percentChange } = calculateTrend(dataPoints);

  return {
    exerciseId,
    exerciseName: exercise?.name || exerciseId,
    category: exercise?.category || 'unknown',
    dataPoints,
    trend,
    percentChange
  };
}

export async function getAllExerciseProgress(
  daysBack: number = 30
): Promise<ExerciseProgressSeries[]> {
  const startDate = getDateDaysAgo(daysBack);

  // Get all unique exercise IDs that have logs in the period
  const exerciseIds = await db
    .selectDistinct({ exerciseId: exerciseLogs.exerciseId })
    .from(exerciseLogs)
    .innerJoin(exerciseSessions, eq(exerciseLogs.sessionId, exerciseSessions.id))
    .where(gte(exerciseSessions.date, startDate));

  const results: ExerciseProgressSeries[] = [];
  for (const { exerciseId } of exerciseIds) {
    const progress = await getExerciseProgress(exerciseId, daysBack);
    // Only include exercises with actual data points
    if (progress.dataPoints.length > 0) {
      results.push(progress);
    }
  }

  // Sort by exercise name
  results.sort((a, b) => a.exerciseName.localeCompare(b.exerciseName));

  return results;
}

// ============================================
// Workout Consistency
// ============================================

export async function getWorkoutConsistency(
  daysBack: number = 30
): Promise<WorkoutConsistencyDay[]> {
  const startDate = getDateDaysAgo(daysBack);
  const today = getLocalDateString(new Date());

  // Get all sessions in the period
  const sessions = await db
    .select({
      date: exerciseSessions.date,
      workoutType: exerciseSessions.workoutType,
      completedAt: exerciseSessions.completedAt,
      sessionId: exerciseSessions.id
    })
    .from(exerciseSessions)
    .where(gte(exerciseSessions.date, startDate))
    .orderBy(exerciseSessions.date);

  // Get exercise counts per session
  const logCounts = await db
    .select({
      sessionId: exerciseLogs.sessionId,
      exerciseCount: sql<number>`count(distinct ${exerciseLogs.exerciseId})`,
      setCount: sql<number>`count(*)`
    })
    .from(exerciseLogs)
    .groupBy(exerciseLogs.sessionId);

  const countMap = new Map(logCounts.map(c => [c.sessionId, c]));

  // Build array for each day in the range
  const result: WorkoutConsistencyDay[] = [];
  const current = new Date(startDate + 'T00:00:00');
  const endDate = new Date(today + 'T00:00:00');

  while (current <= endDate) {
    const dateStr = getLocalDateString(current);
    const session = sessions.find(s => s.date === dateStr);

    if (session) {
      const counts = countMap.get(session.sessionId);
      // Validate workout type with fallback to null if invalid
      const workoutType = isValidWorkoutType(session.workoutType) ? session.workoutType : null;
      result.push({
        date: dateStr,
        workoutType,
        completed: session.completedAt != null,
        exerciseCount: counts?.exerciseCount || 0,
        totalSets: counts?.setCount || 0
      });
    } else {
      result.push({
        date: dateStr,
        workoutType: null,
        completed: false,
        exerciseCount: 0,
        totalSets: 0
      });
    }

    current.setDate(current.getDate() + 1);
  }

  return result;
}

// ============================================
// Period Summary
// ============================================

export async function getPeriodSummary(
  daysBack: number = 30
): Promise<MonthlySummary> {
  const startDate = getDateDaysAgo(daysBack);
  const today = getLocalDateString(new Date());

  // Get all sessions in the period
  const sessions = await db
    .select()
    .from(exerciseSessions)
    .where(and(
      gte(exerciseSessions.date, startDate),
      sql`${exerciseSessions.date} <= ${today}`
    ));

  const sessionIds = sessions.map(s => s.id);
  let totalSets = 0;
  let exerciseVolumes: Map<string, { volume: number; sessions: Set<number> }> = new Map();
  let sessionsWithLogs = new Set<number>();

  if (sessionIds.length > 0) {
    const logs = await db
      .select()
      .from(exerciseLogs)
      .where(sql`${exerciseLogs.sessionId} in ${sessionIds}`);

    totalSets = logs.length;

    // Calculate volume per exercise and track which sessions have logs
    for (const log of logs) {
      sessionsWithLogs.add(log.sessionId);
      const existing = exerciseVolumes.get(log.exerciseId) || { volume: 0, sessions: new Set() };
      if (log.weight != null && log.reps != null) {
        existing.volume += log.weight * log.reps;
      }
      existing.sessions.add(log.sessionId);
      exerciseVolumes.set(log.exerciseId, existing);
    }
  }

  // Only count sessions that have logged sets as "workouts"
  const activeSessionIds = Array.from(sessionsWithLogs);
  const activeSessions = sessions.filter(s => sessionsWithLogs.has(s.id));
  const totalWorkouts = activeSessions.length;
  const completedWorkouts = activeSessions.filter(s => s.completedAt != null).length;

  // Count by workout type (only for sessions with logs)
  const workoutsByType: Record<WorkoutType, number> = {
    upper_push: 0,
    lower: 0,
    upper_pull: 0,
    recovery: 0
  };
  for (const session of activeSessions) {
    // Only count valid workout types
    if (isValidWorkoutType(session.workoutType)) {
      workoutsByType[session.workoutType] = (workoutsByType[session.workoutType] || 0) + 1;
    }
  }

  // Get top 5 exercises by volume
  const topExercises = Array.from(exerciseVolumes.entries())
    .map(([exerciseId, data]) => {
      const exercise = EXERCISES[exerciseId];
      return {
        exerciseId,
        exerciseName: exercise?.name || exerciseId,
        totalVolume: Math.round(data.volume),
        sessions: data.sessions.size
      };
    })
    .sort((a, b) => b.totalVolume - a.totalVolume)
    .slice(0, 5);

  return {
    month: `${daysBack} days`,
    totalWorkouts,
    completedWorkouts,
    workoutsByType,
    averageSetsPerWorkout: totalWorkouts > 0 ? Math.round(totalSets / totalWorkouts) : 0,
    topExercises
  };
}

// ============================================
// Trend Calculation
// ============================================

export function calculateTrend(
  dataPoints: ExerciseProgressPoint[]
): { trend: 'improving' | 'maintaining' | 'declining' | 'insufficient_data'; percentChange: number | null } {
  // Need at least 2 data points to calculate trend
  if (dataPoints.length < 2) {
    return { trend: 'insufficient_data', percentChange: null };
  }

  // Compare first third vs last third of data points (by volume)
  const third = Math.max(1, Math.floor(dataPoints.length / 3));
  const firstPoints = dataPoints.slice(0, third);
  const lastPoints = dataPoints.slice(-third);

  const avgFirst = firstPoints.reduce((sum, p) => sum + p.totalVolume, 0) / firstPoints.length;
  const avgLast = lastPoints.reduce((sum, p) => sum + p.totalVolume, 0) / lastPoints.length;

  // Handle case where there's no volume data
  if (avgFirst === 0 && avgLast === 0) {
    return { trend: 'insufficient_data', percentChange: null };
  }

  // Calculate percent change
  let percentChange: number;
  if (avgFirst === 0) {
    percentChange = 100; // Went from nothing to something
  } else {
    percentChange = Math.round(((avgLast - avgFirst) / avgFirst) * 100);
  }

  // Determine trend using threshold
  let trend: 'improving' | 'maintaining' | 'declining';
  if (percentChange > EXERCISE_TREND_THRESHOLD_PERCENT) {
    trend = 'improving';
  } else if (percentChange < -EXERCISE_TREND_THRESHOLD_PERCENT) {
    trend = 'declining';
  } else {
    trend = 'maintaining';
  }

  return { trend, percentChange };
}

// ============================================
// Morning Tracker Stats
// ============================================

export interface MorningTrackerStats {
  avgWeight: number | null;
  totalMiles: number;
  daysWithWeight: number;
  daysWithWalk: number;
}

export async function getMorningTrackerStats(
  daysBack: number = 30
): Promise<MorningTrackerStats> {
  const startDate = getDateDaysAgo(daysBack);

  const entries = await db
    .select({
      weight: fitnessEntries.weight,
      walkDistance: fitnessEntries.walkDistance
    })
    .from(fitnessEntries)
    .where(gte(fitnessEntries.date, startDate));

  const weights = entries.filter(e => e.weight != null).map(e => e.weight!);
  const walks = entries.filter(e => e.walkDistance != null).map(e => e.walkDistance!);

  const avgWeight = weights.length > 0
    ? Math.round(weights.reduce((a, b) => a + b, 0) / weights.length * 10) / 10
    : null;

  const totalMiles = walks.reduce((a, b) => a + b, 0);

  return {
    avgWeight,
    totalMiles: Math.round(totalMiles * 100) / 100,
    daysWithWeight: weights.length,
    daysWithWalk: walks.length
  };
}

// ============================================
// Walking Progress (for charts)
// ============================================

export interface MorningProgressPoint {
  date: string;
  value: number | null;
  cumulative: number;
  movingAvg7Day?: number; // 7-day moving average (for weight)
}

export interface MorningProgressSeries {
  id: string;
  name: string;
  unit: string;
  dataPoints: MorningProgressPoint[];
  trend: 'improving' | 'maintaining' | 'declining' | 'insufficient_data';
  percentChange: number | null;
  periodTotal: number;
  periodAverage: number | null;
  movingAverage7Day?: number; // Latest 7-day moving average (for weight)
}

export async function getWalkingProgress(
  daysBack: number = 30
): Promise<MorningProgressSeries> {
  const startDate = getDateDaysAgo(daysBack);

  const entries = await db
    .select({
      date: fitnessEntries.date,
      walkDistance: fitnessEntries.walkDistance
    })
    .from(fitnessEntries)
    .where(gte(fitnessEntries.date, startDate))
    .orderBy(fitnessEntries.date);

  let cumulative = 0;
  const dataPoints: MorningProgressPoint[] = entries
    .filter(e => e.walkDistance != null)
    .map(e => {
      cumulative += e.walkDistance!;
      return {
        date: e.date,
        value: e.walkDistance,
        cumulative: Math.round(cumulative * 100) / 100
      };
    });

  // Calculate trend based on daily values
  const values = dataPoints.map(p => p.value).filter((v): v is number => v !== null);
  const { trend, percentChange } = calculateMorningTrend(values);

  const periodTotal = cumulative;
  const periodAverage = values.length > 0
    ? Math.round(values.reduce((a, b) => a + b, 0) / values.length * 100) / 100
    : null;

  return {
    id: 'walking',
    name: 'Walking',
    unit: 'miles',
    dataPoints,
    trend,
    percentChange,
    periodTotal: Math.round(periodTotal * 100) / 100,
    periodAverage
  };
}

// ============================================
// Weight Progress (for charts)
// ============================================

export async function getWeightProgress(
  daysBack: number = 30
): Promise<MorningProgressSeries> {
  const startDate = getDateDaysAgo(daysBack);

  const entries = await db
    .select({
      date: fitnessEntries.date,
      weight: fitnessEntries.weight
    })
    .from(fitnessEntries)
    .where(gte(fitnessEntries.date, startDate))
    .orderBy(fitnessEntries.date);

  const filteredEntries = entries.filter(e => e.weight != null);

  // Calculate 7-day moving average for each point
  const dataPoints: MorningProgressPoint[] = filteredEntries.map((e, index) => {
    // Get up to last 7 readings (including current)
    const windowStart = Math.max(0, index - 6);
    const window = filteredEntries.slice(windowStart, index + 1);
    const windowValues = window.map(w => w.weight!);
    const movingAvg = windowValues.reduce((a, b) => a + b, 0) / windowValues.length;

    return {
      date: e.date,
      value: e.weight,
      cumulative: e.weight!, // For weight, cumulative doesn't make sense, so just use current
      movingAvg7Day: Math.round(movingAvg * 10) / 10
    };
  });

  // Calculate goal-aware trend for weight
  const values = dataPoints.map(p => p.value).filter((v): v is number => v !== null);
  const targetWeight = await getTargetWeight();
  const { trend, percentChange } = calculateWeightTrend(values, daysBack, targetWeight);

  const periodAverage = values.length > 0
    ? Math.round(values.reduce((a, b) => a + b, 0) / values.length * 10) / 10
    : null;

  // Latest 7-day moving average
  const movingAverage7Day = dataPoints.length > 0
    ? dataPoints[dataPoints.length - 1].movingAvg7Day
    : undefined;

  return {
    id: 'weight',
    name: 'Body Weight',
    unit: 'lbs',
    dataPoints,
    trend,
    percentChange,
    periodTotal: 0, // Not applicable for weight
    periodAverage,
    movingAverage7Day
  };
}

// Helper for morning tracker trends
function calculateMorningTrend(
  values: number[]
): { trend: 'improving' | 'maintaining' | 'declining' | 'insufficient_data'; percentChange: number | null } {
  if (values.length < 2) {
    return { trend: 'insufficient_data', percentChange: null };
  }

  const third = Math.max(1, Math.floor(values.length / 3));
  const firstValues = values.slice(0, third);
  const lastValues = values.slice(-third);

  const avgFirst = firstValues.reduce((a, b) => a + b, 0) / firstValues.length;
  const avgLast = lastValues.reduce((a, b) => a + b, 0) / lastValues.length;

  if (avgFirst === 0) {
    return { trend: 'insufficient_data', percentChange: null };
  }

  const percentChange = Math.round(((avgLast - avgFirst) / avgFirst) * 100);

  let trend: 'improving' | 'maintaining' | 'declining';
  if (Math.abs(percentChange) <= MORNING_TREND_THRESHOLD_PERCENT) {
    trend = 'maintaining';
  } else if (percentChange > 0) {
    trend = 'improving';
  } else {
    trend = 'declining';
  }

  return { trend, percentChange };
}

// Goal-aware weight trend calculation
// - If above target: losing weight = improving, gaining = declining
// - If at target (±tolerance): maintaining = good
// - If below target: gaining weight = improving, losing = declining
function calculateWeightTrend(
  values: number[],
  daysBack: number,
  targetWeight: number | null
): { trend: 'improving' | 'maintaining' | 'declining' | 'insufficient_data'; percentChange: number | null } {
  if (values.length < 2) {
    return { trend: 'insufficient_data', percentChange: null };
  }

  const third = Math.max(1, Math.floor(values.length / 3));
  const firstValues = values.slice(0, third);
  const lastValues = values.slice(-third);

  const avgFirst = firstValues.reduce((a, b) => a + b, 0) / firstValues.length;
  const avgLast = lastValues.reduce((a, b) => a + b, 0) / lastValues.length;
  const currentWeight = avgLast;

  if (avgFirst === 0) {
    return { trend: 'insufficient_data', percentChange: null };
  }

  const percentChange = Math.round(((avgLast - avgFirst) / avgFirst) * 100);
  const weightChange = avgLast - avgFirst; // Positive = gained weight, negative = lost weight

  // Get period-appropriate threshold
  const threshold = WEIGHT_TREND_THRESHOLDS[daysBack] ?? WEIGHT_TREND_THRESHOLDS[30];

  let trend: 'improving' | 'maintaining' | 'declining';

  // Check if change is within threshold (maintaining)
  if (Math.abs(percentChange) <= threshold) {
    trend = 'maintaining';
  } else if (targetWeight === null) {
    // No target set - use simple logic (losing = improving for weight loss default)
    trend = weightChange < 0 ? 'improving' : 'declining';
  } else {
    // Goal-aware logic
    const atTarget = Math.abs(currentWeight - targetWeight) <= TARGET_WEIGHT_TOLERANCE;
    const aboveTarget = currentWeight > targetWeight + TARGET_WEIGHT_TOLERANCE;
    const belowTarget = currentWeight < targetWeight - TARGET_WEIGHT_TOLERANCE;

    if (atTarget) {
      // At goal - maintaining is good, any significant change needs context
      trend = 'maintaining';
    } else if (aboveTarget) {
      // Above target - losing weight is improving
      trend = weightChange < 0 ? 'improving' : 'declining';
    } else if (belowTarget) {
      // Below target - gaining weight toward goal is improving
      trend = weightChange > 0 ? 'improving' : 'declining';
    } else {
      // Fallback
      trend = 'maintaining';
    }
  }

  return { trend, percentChange };
}

// ============================================
// Fitbit Heart Rate Zones
// ============================================

export interface HeartRateZonesPoint {
  date: string;
  outOfRange: number; // legacy Fitbit Web API rows only
  light: number; // Google Health rows only
  fatBurn: number;
  cardio: number;
  peak: number;
  total: number;
  restingHeartRate: number | null;
}

export interface HeartRateZonesSeries {
  id: string;
  name: string;
  dataPoints: HeartRateZonesPoint[];
  trend: 'improving' | 'maintaining' | 'declining' | 'insufficient_data';
  percentChange: number | null;
  periodAverage: {
    outOfRange: number;
    light: number;
    fatBurn: number;
    cardio: number;
    peak: number;
  };
}

export async function getHeartRateZonesProgress(
  daysBack: number = 30
): Promise<HeartRateZonesSeries> {
  const startDate = getDateDaysAgo(daysBack);

  const entries = await db
    .select({
      date: fitbitDailyData.date,
      outOfRange: fitbitDailyData.zoneOutOfRange,
      light: fitbitDailyData.zoneLight,
      fatBurn: fitbitDailyData.zoneFatBurn,
      cardio: fitbitDailyData.zoneCardio,
      peak: fitbitDailyData.zonePeak,
      restingHeartRate: fitbitDailyData.restingHeartRate
    })
    .from(fitbitDailyData)
    .where(gte(fitbitDailyData.date, startDate))
    .orderBy(fitbitDailyData.date);

  const dataPoints: HeartRateZonesPoint[] = entries
    .filter(e => e.outOfRange != null || e.light != null || e.fatBurn != null || e.cardio != null || e.peak != null)
    .map(e => ({
      date: e.date,
      outOfRange: e.outOfRange || 0,
      light: e.light || 0,
      fatBurn: e.fatBurn || 0,
      cardio: e.cardio || 0,
      peak: e.peak || 0,
      total: (e.outOfRange || 0) + (e.light || 0) + (e.fatBurn || 0) + (e.cardio || 0) + (e.peak || 0),
      restingHeartRate: e.restingHeartRate
    }));

  // Calculate trend based on active minutes (fatBurn + cardio + peak)
  const activeMinutes = dataPoints.map(p => p.fatBurn + p.cardio + p.peak);
  const { trend, percentChange } = calculateMorningTrend(activeMinutes);

  // Calculate period averages
  const avgOutOfRange = dataPoints.length > 0
    ? Math.round(dataPoints.reduce((sum, p) => sum + p.outOfRange, 0) / dataPoints.length)
    : 0;
  const avgLight = dataPoints.length > 0
    ? Math.round(dataPoints.reduce((sum, p) => sum + p.light, 0) / dataPoints.length)
    : 0;
  const avgFatBurn = dataPoints.length > 0
    ? Math.round(dataPoints.reduce((sum, p) => sum + p.fatBurn, 0) / dataPoints.length)
    : 0;
  const avgCardio = dataPoints.length > 0
    ? Math.round(dataPoints.reduce((sum, p) => sum + p.cardio, 0) / dataPoints.length)
    : 0;
  const avgPeak = dataPoints.length > 0
    ? Math.round(dataPoints.reduce((sum, p) => sum + p.peak, 0) / dataPoints.length)
    : 0;

  return {
    id: 'heart-rate-zones',
    name: 'Heart Rate Zones',
    dataPoints,
    trend,
    percentChange,
    periodAverage: {
      outOfRange: avgOutOfRange,
      light: avgLight,
      fatBurn: avgFatBurn,
      cardio: avgCardio,
      peak: avgPeak
    }
  };
}

// ============================================
// Fitbit Sleep Progress
// ============================================

export interface SleepProgressPoint {
  date: string;
  duration: number; // minutes
  efficiency: number | null;
  deep: number;
  light: number;
  rem: number;
  awake: number;
  deepPercent: number;
  movingAvg7Day?: number; // 7-day moving average of duration (minutes)
}

export interface SleepProgressSeries {
  id: string;
  name: string;
  unit: string;
  dataPoints: SleepProgressPoint[];
  trend: 'improving' | 'maintaining' | 'declining' | 'insufficient_data';
  percentChange: number | null;
  periodAverage: {
    duration: number;
    efficiency: number;
    deepPercent: number;
  };
}

export async function getSleepProgress(
  daysBack: number = 30
): Promise<SleepProgressSeries> {
  const startDate = getDateDaysAgo(daysBack);

  const entries = await db
    .select({
      date: fitbitDailyData.date,
      duration: fitbitDailyData.sleepDuration,
      efficiency: fitbitDailyData.sleepEfficiency,
      deep: fitbitDailyData.sleepDeep,
      light: fitbitDailyData.sleepLight,
      rem: fitbitDailyData.sleepRem,
      awake: fitbitDailyData.sleepAwake
    })
    .from(fitbitDailyData)
    .where(gte(fitbitDailyData.date, startDate))
    .orderBy(fitbitDailyData.date);

  const filteredEntries = entries.filter(e => e.duration != null);

  // Calculate 7-day moving average for each point
  const dataPoints: SleepProgressPoint[] = filteredEntries.map((e, index) => {
    const duration = e.duration || 0;
    const deep = e.deep || 0;
    const deepPercent = duration > 0 ? Math.round((deep / duration) * 100) : 0;

    // Get up to last 7 readings (including current) for moving average
    const windowStart = Math.max(0, index - 6);
    const window = filteredEntries.slice(windowStart, index + 1);
    const windowDurations = window.map(w => w.duration || 0);
    const movingAvg = windowDurations.reduce((a, b) => a + b, 0) / windowDurations.length;

    return {
      date: e.date,
      duration,
      efficiency: e.efficiency,
      deep,
      light: e.light || 0,
      rem: e.rem || 0,
      awake: e.awake || 0,
      deepPercent,
      movingAvg7Day: Math.round(movingAvg)
    };
  });

  // Calculate trend based on sleep duration
  const durations = dataPoints.map(p => p.duration);
  const { trend, percentChange } = calculateMorningTrend(durations);

  // Calculate period averages
  const avgDuration = dataPoints.length > 0
    ? Math.round(dataPoints.reduce((sum, p) => sum + p.duration, 0) / dataPoints.length)
    : 0;
  const efficiencies = dataPoints.filter(p => p.efficiency != null).map(p => p.efficiency!);
  const avgEfficiency = efficiencies.length > 0
    ? Math.round(efficiencies.reduce((a, b) => a + b, 0) / efficiencies.length)
    : 0;
  const avgDeepPercent = dataPoints.length > 0
    ? Math.round(dataPoints.reduce((sum, p) => sum + p.deepPercent, 0) / dataPoints.length)
    : 0;

  return {
    id: 'sleep',
    name: 'Sleep',
    unit: 'hours',
    dataPoints,
    trend,
    percentChange,
    periodAverage: {
      duration: avgDuration,
      efficiency: avgEfficiency,
      deepPercent: avgDeepPercent
    }
  };
}

// ============================================
// Fitbit Calories Progress
// ============================================

export async function getCaloriesProgress(
  daysBack: number = 30
): Promise<MorningProgressSeries> {
  const startDate = getDateDaysAgo(daysBack);

  const entries = await db
    .select({
      date: fitbitDailyData.date,
      calories: fitbitDailyData.caloriesBurned
    })
    .from(fitbitDailyData)
    .where(gte(fitbitDailyData.date, startDate))
    .orderBy(fitbitDailyData.date);

  let cumulative = 0;
  const dataPoints: MorningProgressPoint[] = entries
    .filter(e => e.calories != null)
    .map(e => {
      cumulative += e.calories!;
      return {
        date: e.date,
        value: e.calories,
        cumulative
      };
    });

  // Calculate trend
  const values = dataPoints.map(p => p.value).filter((v): v is number => v !== null);
  const { trend, percentChange } = calculateMorningTrend(values);

  const periodTotal = cumulative;
  const periodAverage = values.length > 0
    ? Math.round(values.reduce((a, b) => a + b, 0) / values.length)
    : null;

  return {
    id: 'calories',
    name: 'Calories Burned',
    unit: 'cal',
    dataPoints,
    trend,
    percentChange,
    periodTotal,
    periodAverage
  };
}

// ============================================
// Fitbit Steps Progress
// ============================================

export async function getStepsProgress(
  daysBack: number = 30
): Promise<MorningProgressSeries> {
  const startDate = getDateDaysAgo(daysBack);

  const entries = await db
    .select({
      date: fitbitDailyData.date,
      steps: fitbitDailyData.steps
    })
    .from(fitbitDailyData)
    .where(gte(fitbitDailyData.date, startDate))
    .orderBy(fitbitDailyData.date);

  let cumulative = 0;
  const dataPoints: MorningProgressPoint[] = entries
    .filter(e => e.steps != null)
    .map(e => {
      cumulative += e.steps!;
      return {
        date: e.date,
        value: e.steps,
        cumulative
      };
    });

  // Calculate trend
  const values = dataPoints.map(p => p.value).filter((v): v is number => v !== null);
  const { trend, percentChange } = calculateMorningTrend(values);

  const periodTotal = cumulative;
  const periodAverage = values.length > 0
    ? Math.round(values.reduce((a, b) => a + b, 0) / values.length)
    : null;

  return {
    id: 'steps',
    name: 'Steps',
    unit: 'steps',
    dataPoints,
    trend,
    percentChange,
    periodTotal,
    periodAverage
  };
}

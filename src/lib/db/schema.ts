import { sqliteTable, text, real, integer, index } from 'drizzle-orm/sqlite-core';

export const fitnessEntries = sqliteTable('fitness_entries', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  date: text('date').notNull().unique(), // ISO format: '2025-12-14'
  weight: real('weight'),
  walkDistance: real('walk_distance'),
  walkIncline: real('walk_incline'),
  breakfast: integer('breakfast', { mode: 'boolean' }).notNull().default(false),
  brush: integer('brush', { mode: 'boolean' }).notNull().default(false),
  floss: integer('floss', { mode: 'boolean' }).notNull().default(false),
  shower: integer('shower', { mode: 'boolean' }).notNull().default(false),
  shake: integer('shake', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString())
});

export type FitnessEntry = typeof fitnessEntries.$inferSelect;
export type NewFitnessEntry = typeof fitnessEntries.$inferInsert;

// ============================================
// Task Tracker Tables
// ============================================

export const TASK_STATUSES = ['todo', 'in_progress', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const tasks = sqliteTable('tasks', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  description: text('description'),
  status: text('status').notNull().default('todo'), // 'todo' | 'in_progress' | 'done'
  sortOrder: integer('sort_order').notNull().default(0),
  completedAt: text('completed_at'), // Set when moved to done
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
});

export const taskLabels = sqliteTable('task_labels', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  color: text('color').notNull(), // Hex color like '#3b82f6'
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
});

export const taskLabelAssignments = sqliteTable('task_label_assignments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  taskId: integer('task_id').notNull().references(() => tasks.id, { onDelete: 'cascade' }),
  labelId: integer('label_id').notNull().references(() => taskLabels.id, { onDelete: 'cascade' }),
});

export type Task = typeof tasks.$inferSelect;
export type NewTask = typeof tasks.$inferInsert;
export type TaskLabel = typeof taskLabels.$inferSelect;
export type NewTaskLabel = typeof taskLabels.$inferInsert;
export type TaskLabelAssignment = typeof taskLabelAssignments.$inferSelect;

// ============================================
// Shopping List Tables
// ============================================

export const SHOPPING_STATUSES = ['to_buy', 'ordered'] as const;
export type ShoppingStatus = (typeof SHOPPING_STATUSES)[number];

export const shoppingItems = sqliteTable('shopping_items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  notes: text('notes'),
  status: text('status').notNull().default('to_buy'), // 'to_buy' | 'ordered'
  sortOrder: integer('sort_order').notNull().default(0),
  orderedAt: text('ordered_at'), // Set when moved to ordered
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
});

export type ShoppingItem = typeof shoppingItems.$inferSelect;
export type NewShoppingItem = typeof shoppingItems.$inferInsert;

// ============================================
// Exercise Tracker Tables
// ============================================

export const WORKOUT_TYPES = ['upper_push', 'lower', 'upper_pull', 'recovery'] as const;
export type WorkoutType = (typeof WORKOUT_TYPES)[number];

// Exercise session - one per day
export const exerciseSessions = sqliteTable('exercise_sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  date: text('date').notNull().unique(),
  workoutType: text('workout_type').notNull(), // 'upper_push' | 'lower' | 'upper_pull' | 'recovery'
  completedAt: text('completed_at'),
  notes: text('notes'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString())
});

// Individual set logs
export const exerciseLogs = sqliteTable('exercise_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sessionId: integer('session_id').notNull().references(() => exerciseSessions.id, { onDelete: 'cascade' }),
  exerciseId: text('exercise_id').notNull(),
  setNumber: integer('set_number').notNull(),
  reps: integer('reps'),
  weight: real('weight'),
  duration: integer('duration'), // for timed exercises (seconds)
  completed: integer('completed', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
});

// Always-do stack completion
export const alwaysDoLogs = sqliteTable('always_do_logs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sessionId: integer('session_id').notNull().references(() => exerciseSessions.id, { onDelete: 'cascade' }),
  exerciseId: text('exercise_id').notNull(),
  completed: integer('completed', { mode: 'boolean' }).notNull().default(false),
  duration: integer('duration'),
  reps: integer('reps'),
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
});

export type ExerciseSession = typeof exerciseSessions.$inferSelect;
export type NewExerciseSession = typeof exerciseSessions.$inferInsert;
export type ExerciseLog = typeof exerciseLogs.$inferSelect;
export type NewExerciseLog = typeof exerciseLogs.$inferInsert;
export type AlwaysDoLog = typeof alwaysDoLogs.$inferSelect;
export type NewAlwaysDoLog = typeof alwaysDoLogs.$inferInsert;

// ============================================
// Meal Prep Settings
// ============================================

export const mealPrepSettings = sqliteTable('meal_prep_settings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  breakfast: integer('breakfast', { mode: 'boolean' }).notNull().default(true),
  salmon: integer('salmon', { mode: 'boolean' }).notNull().default(true),
  beanSoup: integer('bean_soup', { mode: 'boolean' }).notNull().default(true),
  medBowl: integer('med_bowl', { mode: 'boolean' }).notNull().default(true),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString())
});

export type MealPrepSettings = typeof mealPrepSettings.$inferSelect;
export type NewMealPrepSettings = typeof mealPrepSettings.$inferInsert;

// ============================================
// Fitness Goals
// ============================================

export const fitnessGoals = sqliteTable('fitness_goals', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  targetWeight: real('target_weight'), // Target weight in lbs
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString())
});

export type FitnessGoals = typeof fitnessGoals.$inferSelect;
export type NewFitnessGoals = typeof fitnessGoals.$inferInsert;

// ============================================
// Video Games Tables
// ============================================

export const GAME_TIERS = ['S', 'A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C'] as const;
export type GameTier = (typeof GAME_TIERS)[number];

export const videoGames = sqliteTable('video_games', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  genre: text('genre'),
  tier: text('tier').notNull(), // 'S' | 'A+' | 'A' | 'A-' | 'B+' | 'B' | 'B-' | 'C+' | 'C'
  releaseYear: integer('release_year'),
  comment: text('comment'),
  steamAppId: text('steam_app_id'), // For Steam API integration
  coverUrl: text('cover_url'), // Custom cover image URL for non-Steam games
  sortOrder: integer('sort_order').notNull().default(0), // Per-tier ordering
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
});

export type VideoGame = typeof videoGames.$inferSelect;
export type NewVideoGame = typeof videoGames.$inferInsert;

// ============================================
// Media (TV Shows & Movies) Tables
// ============================================

export const MEDIA_TYPES = ['tv', 'movie'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

export const MEDIA_TIERS = ['S', 'A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C'] as const;
export type MediaTier = (typeof MEDIA_TIERS)[number];

export const media = sqliteTable('media', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  mediaType: text('media_type').notNull(), // 'tv' | 'movie'
  tier: text('tier').notNull(), // 'S' | 'A+' | 'A' | 'A-' | 'B+' | 'B' | 'B-' | 'C+' | 'C'
  genre: text('genre'),
  releaseYear: integer('release_year'),
  tmdbId: text('tmdb_id'), // For TMDB API integration
  posterUrl: text('poster_url'), // TMDB poster URL
  comment: text('comment'),
  sortOrder: integer('sort_order').notNull().default(0), // Per-tier ordering (separate per mediaType)
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString()),
});

export type Media = typeof media.$inferSelect;
export type NewMedia = typeof media.$inferInsert;

// ============================================
// OAuth Tokens (for Fitbit, etc.)
// ============================================

export const oauthTokens = sqliteTable('oauth_tokens', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  provider: text('provider').notNull(), // 'google_health' (legacy: 'fitbit')
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token').notNull(),
  expiresAt: integer('expires_at').notNull(), // Unix timestamp in milliseconds
  scope: text('scope'),
  userId: text('user_id'), // Provider's user ID
  createdAt: text('created_at').notNull().$defaultFn(() => new Date().toISOString()),
  updatedAt: text('updated_at').notNull().$defaultFn(() => new Date().toISOString())
}, (table) => ({
  providerIdx: index('oauth_tokens_provider_idx').on(table.provider)
}));

export type OAuthToken = typeof oauthTokens.$inferSelect;
export type NewOAuthToken = typeof oauthTokens.$inferInsert;

// ============================================
// Fitbit Daily Data
// ============================================

export const fitbitDailyData = sqliteTable('fitbit_daily_data', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  date: text('date').notNull().unique(),
  // Heart rate zones (minutes in each)
  // Legacy Fitbit Web API only (time below fat burn); null from Google Health syncs
  zoneOutOfRange: integer('zone_out_of_range'),
  // Google Health "LIGHT" zone (below moderate); null for legacy Fitbit rows
  zoneLight: integer('zone_light'),
  zoneFatBurn: integer('zone_fat_burn'), // Google Health MODERATE
  zoneCardio: integer('zone_cardio'), // Google Health VIGOROUS
  zonePeak: integer('zone_peak'), // Google Health PEAK
  restingHeartRate: integer('resting_heart_rate'),
  // Sleep
  sleepDuration: integer('sleep_duration'), // total minutes
  sleepEfficiency: integer('sleep_efficiency'), // percentage 0-100
  sleepDeep: integer('sleep_deep'), // minutes
  sleepLight: integer('sleep_light'), // minutes
  sleepRem: integer('sleep_rem'), // minutes
  sleepAwake: integer('sleep_awake'), // minutes
  // Activity
  caloriesBurned: integer('calories_burned'),
  steps: integer('steps'),
  // Metadata
  syncedAt: text('synced_at').notNull().$defaultFn(() => new Date().toISOString())
});

export type FitbitDailyData = typeof fitbitDailyData.$inferSelect;
export type NewFitbitDailyData = typeof fitbitDailyData.$inferInsert;

// ============================================
// Retirement Planner (argent)
// ============================================

// Single-row table: James's federal job.
export const job = sqliteTable('argent_job', {
  id: integer('id').primaryKey(),
  salaryCents: integer('salary_cents').notNull(),
  // ISO YYYY-MM-DD
  serviceStartDate: text('service_start_date').notNull(),
  // Employee TSP contribution as a fraction of salary, split by destination.
  tspTraditionalPct: real('tsp_traditional_pct').notNull(),
  tspRothPct: real('tsp_roth_pct').notNull(),
  // FERS employee contribution rate by hire-date cohort (0.008 / 0.031 / 0.044).
  fersContributionPct: real('fers_contribution_pct').notNull(),
  // Annual employer-paid share of FEHB premium (part of total comp).
  employerHealthCents: integer('employer_health_cents').notNull(),
  // Annual employee-paid FEHB premium (pre-tax).
  employeeHealthCents: integer('employee_health_cents').notNull()
});

export const ACCOUNT_KINDS = [
  'tsp-traditional',
  'tsp-roth',
  'ira-traditional',
  'ira-roth',
  'taxable',
  'cash'
] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export const accounts = sqliteTable('argent_accounts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  kind: text('kind', { enum: ACCOUNT_KINDS }).notNull(),
  balanceCents: integer('balance_cents').notNull(),
  // Roth kinds only: cumulative contribution basis (withdrawable any time).
  rothBasisCents: integer('roth_basis_cents'),
  // Taxable kind only: cost basis for capital-gains tax. NULL = assume
  // fully basis (no embedded gains) until entered. Cash counts in full.
  costBasisCents: integer('cost_basis_cents')
});

export const EXPENSE_APPLIES = ['always', 'working', 'retirement'] as const;
export type ExpenseApplies = (typeof EXPENSE_APPLIES)[number];

export const expenses = sqliteTable('argent_expenses', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  // Today's dollars; inflated by the plan inflation rate.
  annualCents: integer('annual_cents').notNull(),
  // Whether the cost exists while working, in retirement, or both.
  applies: text('applies', { enum: EXPENSE_APPLIES }).notNull().default('always')
});

// SSA covered-earnings record, one row per year worked.
export const earningsHistory = sqliteTable('argent_earnings_history', {
  year: integer('year').primaryKey(),
  earningsCents: integer('earnings_cents').notNull()
});

// Single-row table: plan-level knobs.
export const assumptions = sqliteTable('argent_assumptions', {
  id: integer('id').primaryKey(),
  // ISO YYYY-MM-DD
  birthDate: text('birth_date').notNull(),
  inflationPct: real('inflation_pct').notNull(),
  nominalReturnPct: real('nominal_return_pct').notNull(),
  // NULL = wage growth tracks the inflation assumption (pay-cap baseline).
  wageGrowthPct: real('wage_growth_pct'),
  retirementAge: integer('retirement_age').notNull(),
  ssClaimingAge: integer('ss_claiming_age').notNull(),
  stateTaxPct: real('state_tax_pct').notNull(),
  endAge: integer('end_age').notNull()
});

export type Job = typeof job.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Expense = typeof expenses.$inferSelect;
export type EarningsYear = typeof earningsHistory.$inferSelect;
export type Assumptions = typeof assumptions.$inferSelect;

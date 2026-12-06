import { redirect, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { buildAuthUrl } from '$lib/services/google-health';

// Starts the Google OAuth flow for the Google Health API (replaced the Fitbit Web API on 2026-10-30).
// The route keeps its /api/fitbit path, so the OAuth client's redirect URI is <origin>/api/fitbit/callback.
export const GET: RequestHandler = async ({ url, cookies }) => {
  if (!env.GOOGLE_HEALTH_CLIENT_ID || !env.GOOGLE_HEALTH_CLIENT_SECRET) {
    throw error(500, 'GOOGLE_HEALTH_CLIENT_ID / GOOGLE_HEALTH_CLIENT_SECRET are not set');
  }

  const redirectUri = `${url.origin}/api/fitbit/callback`;
  const state = crypto.randomUUID();

  cookies.set('google_health_oauth_state', state, {
    path: '/api/fitbit',
    httpOnly: true,
    sameSite: 'lax',
    secure: url.protocol === 'https:',
    maxAge: 600
  });

  console.log('[Google Health OAuth] Redirect URI:', redirectUri);

  throw redirect(302, buildAuthUrl(env.GOOGLE_HEALTH_CLIENT_ID, redirectUri, state));
};

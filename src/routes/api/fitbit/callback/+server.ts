import { redirect, error, isRedirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { fetchHealthUserId, requestGoogleToken, storeFitbitToken } from '$lib/services/fitbit';

const settingsError = (message: string) => `/settings?error=${encodeURIComponent(message)}`;

export const GET: RequestHandler = async ({ url, cookies }) => {
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const errorParam = url.searchParams.get('error');

  const expectedState = cookies.get('google_health_oauth_state');
  cookies.delete('google_health_oauth_state', { path: '/api/fitbit' });

  if (errorParam) {
    console.error('[Google Health OAuth] Error:', errorParam, url.searchParams.get('error_description'));
    throw redirect(302, settingsError(url.searchParams.get('error_description') || errorParam));
  }

  if (!code) {
    throw error(400, 'Missing authorization code');
  }

  if (!state || state !== expectedState) {
    throw redirect(302, settingsError('OAuth state mismatch — please try connecting again'));
  }

  try {
    const data = await requestGoogleToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: `${url.origin}/api/fitbit/callback`
    });

    if (!data.refresh_token) {
      // Only happens if Google skipped the consent screen; authorize always sends prompt=consent
      throw redirect(302, settingsError('Google did not return a refresh token — please try again'));
    }

    const userId = await fetchHealthUserId(data.access_token);
    await storeFitbitToken(data.access_token, data.refresh_token, data.expires_in, userId, data.scope);

    console.log('[Google Health OAuth] Successfully connected!');
  } catch (err) {
    if (isRedirect(err)) throw err;
    console.error('[Google Health OAuth] Callback error:', err);
    throw redirect(302, settingsError('Failed to exchange authorization code'));
  }

  throw redirect(302, '/settings?success=fitbit_connected');
};

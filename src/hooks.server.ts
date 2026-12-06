import type { Handle } from '@sveltejs/kit';
import { initScheduler } from '$lib/scheduler';
import { env } from '$env/dynamic/private';
import { isCloudflareIp } from '$lib/server/origin';

// Validate environment variables on startup
function validateEnvironment() {
	const warnings: string[] = [];

	// Pixel Watch sync (Google Health API) is optional, but if either credential is set, both must be
	const hasClientId = !!env.GOOGLE_HEALTH_CLIENT_ID;
	const hasClientSecret = !!env.GOOGLE_HEALTH_CLIENT_SECRET;

	if (hasClientId !== hasClientSecret) {
		warnings.push(
			hasClientId
				? 'GOOGLE_HEALTH_CLIENT_ID is set but GOOGLE_HEALTH_CLIENT_SECRET is missing'
				: 'GOOGLE_HEALTH_CLIENT_SECRET is set but GOOGLE_HEALTH_CLIENT_ID is missing'
		);
	}
	if (env.FITBIT_CLIENT_ID || env.FITBIT_CLIENT_SECRET) {
		warnings.push('FITBIT_CLIENT_ID/FITBIT_CLIENT_SECRET are no longer used (Fitbit Web API shut down); unset them');
	}

	if (warnings.length > 0) {
		console.warn('[Environment] Configuration warnings:');
		warnings.forEach(w => console.warn(`  - ${w}`));
	}
	if (hasClientId && hasClientSecret) {
		console.log('[Environment] Google Health (Pixel Watch) integration enabled');
	} else {
		console.warn('[Environment] Google Health (Pixel Watch) integration disabled');
	}
}

// Validate environment and initialize scheduler on server startup
validateEnvironment();
initScheduler();

export const handle: Handle = async ({ event, resolve }) => {
	// In production, only allow requests through Cloudflare (blocks direct fly.dev access).
	// Fly-Client-IP is set by Fly's proxy to the address that really connected, so it can't be faked;
	// it must be a Cloudflare edge address. See src/lib/server/origin.ts.
	if (process.env.NODE_ENV === 'production') {
		const flyClientIp = event.request.headers.get('fly-client-ip');

		if (!isCloudflareIp(flyClientIp)) {
			console.warn(`[access] blocked direct request from ${flyClientIp ?? 'unknown'} to ${event.url.pathname}`);
			return new Response('Access denied', { status: 403 });
		}
	}

	return resolve(event);
};

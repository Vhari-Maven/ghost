/**
 * Decide whether a production request really arrived through Cloudflare.
 *
 * Checking for a `cf-connecting-ip` header is not enough: any client can send that header straight to
 * ghost-dashboard.fly.dev. Instead we look at the address that actually connected to Fly's edge, which
 * Fly's proxy writes into `Fly-Client-IP` (overwriting any value the client sent), and require it to be
 * one of Cloudflare's published ranges.
 *
 * Ranges from https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6 (checked 2026-12-05).
 * Cloudflare changes these rarely; if the site starts returning 403 through Cloudflare, re-check them.
 */
export const CLOUDFLARE_RANGES = [
	'173.245.48.0/20',
	'103.21.244.0/22',
	'103.22.200.0/22',
	'103.31.4.0/22',
	'141.101.64.0/18',
	'108.162.192.0/18',
	'190.93.240.0/20',
	'188.114.96.0/20',
	'197.234.240.0/22',
	'198.41.128.0/17',
	'162.158.0.0/15',
	'104.16.0.0/13',
	'104.24.0.0/14',
	'172.64.0.0/13',
	'131.0.72.0/22',
	'2400:cb00::/32',
	'2606:4700::/32',
	'2803:f800::/32',
	'2405:b500::/32',
	'2405:8100::/32',
	'2a06:98c0::/29',
	'2c0f:f248::/32'
];

/** Parse an IPv4 or IPv6 address into a 32- or 128-bit bigint; null if it is not a valid address. */
export function parseIp(ip: string): { bits: 32 | 128; value: bigint } | null {
	ip = ip.trim();
	// IPv4-mapped IPv6 (::ffff:1.2.3.4) is treated as the IPv4 address.
	const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
	if (mapped) ip = mapped[1];

	if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
		const parts = ip.split('.').map(Number);
		if (parts.some((p) => p > 255)) return null;
		return { bits: 32, value: parts.reduce((acc, p) => (acc << 8n) | BigInt(p), 0n) };
	}

	if (!ip.includes(':') || !/^[0-9a-f:]+$/i.test(ip)) return null;
	const halves = ip.split('::');
	if (halves.length > 2) return null;
	const head = halves[0] ? halves[0].split(':') : [];
	const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
	const missing = 8 - head.length - tail.length;
	if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
	const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
	if (groups.some((g) => g.length === 0 || g.length > 4)) return null;
	return { bits: 128, value: groups.reduce((acc, g) => (acc << 16n) | BigInt(parseInt(g, 16)), 0n) };
}

const parsedRanges = CLOUDFLARE_RANGES.map((cidr) => {
	const [addr, len] = cidr.split('/');
	const parsed = parseIp(addr)!;
	const prefix = BigInt(len);
	const shift = BigInt(parsed.bits) - prefix;
	return { bits: parsed.bits, network: parsed.value >> shift, shift };
});

export function isCloudflareIp(ip: string | null | undefined): boolean {
	if (!ip) return false;
	const parsed = parseIp(ip);
	if (!parsed) return false;
	return parsedRanges.some((r) => r.bits === parsed.bits && parsed.value >> r.shift === r.network);
}

import { describe, expect, it } from 'vitest';
import { isCloudflareIp, parseIp } from './origin';

describe('isCloudflareIp', () => {
	it('accepts Cloudflare IPv4 edge addresses', () => {
		expect(isCloudflareIp('172.64.0.1')).toBe(true);
		expect(isCloudflareIp('172.71.255.255')).toBe(true); // last address of 172.64.0.0/13
		expect(isCloudflareIp('162.158.12.34')).toBe(true);
		expect(isCloudflareIp('::ffff:104.16.1.1')).toBe(true);
	});

	it('accepts Cloudflare IPv6 edge addresses', () => {
		expect(isCloudflareIp('2606:4700::1')).toBe(true);
		expect(isCloudflareIp('2a06:98c7:ffff::1')).toBe(true); // inside 2a06:98c0::/29
		expect(isCloudflareIp('2400:CB00:2049:1::a29f:1804')).toBe(true);
	});

	it('rejects everything else', () => {
		expect(isCloudflareIp('172.72.0.0')).toBe(false); // just past 172.64.0.0/13
		expect(isCloudflareIp('1.2.3.4')).toBe(false);
		expect(isCloudflareIp('2a06:98c8::1')).toBe(false); // just past 2a06:98c0::/29
		expect(isCloudflareIp('2001:db8::1')).toBe(false);
		expect(isCloudflareIp(null)).toBe(false);
		expect(isCloudflareIp('')).toBe(false);
		expect(isCloudflareIp('not-an-ip')).toBe(false);
		expect(isCloudflareIp('104.16.1.1, 1.2.3.4')).toBe(false);
	});
});

describe('parseIp', () => {
	it('rejects malformed addresses', () => {
		expect(parseIp('256.1.1.1')).toBeNull();
		expect(parseIp('1:2:3')).toBeNull();
		expect(parseIp('1::2::3')).toBeNull();
		expect(parseIp('12345::1')).toBeNull();
	});
	it('expands :: correctly', () => {
		expect(parseIp('::1')).toEqual({ bits: 128, value: 1n });
		expect(parseIp('1::')).toEqual({ bits: 128, value: 1n << 112n });
	});
});

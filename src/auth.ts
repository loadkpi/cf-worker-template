const encoder = new TextEncoder();

async function sha256(value: string): Promise<Uint8Array> {
	return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

/** Extracts the token from an `Authorization: Bearer <token>` header, or null. */
export function extractBearer(header: string | null): string | null {
	if (header === null) return null;
	const match = /^Bearer +(\S+)$/i.exec(header);
	return match?.[1] ?? null;
}

/**
 * Timing-safe comparison. Both strings are hashed to fixed-length SHA-256 digests,
 * then compared with crypto.subtle.timingSafeEqual (a Workers runtime extension of
 * Web Crypto), so neither content nor length of the secret leaks through timing.
 */
export async function secretsMatch(provided: string, expected: string): Promise<boolean> {
	const [a, b] = await Promise.all([sha256(provided), sha256(expected)]);
	return crypto.subtle.timingSafeEqual(a, b);
}

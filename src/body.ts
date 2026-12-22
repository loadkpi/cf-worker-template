export class BodyTooLargeError extends Error {
	constructor() {
		super("body too large");
		this.name = "BodyTooLargeError";
	}
}

/**
 * Reads the request body as bytes, never buffering more than `limit` bytes.
 * Content-Length is only a fast path: the stream is counted regardless, because
 * a chunked body has no Content-Length and a client can lie about it.
 */
export async function readBodyLimited(request: Request, limit: number): Promise<Uint8Array> {
	const declared = request.headers.get("content-length");
	if (declared !== null && /^\d+$/.test(declared) && Number(declared) > limit) {
		throw new BodyTooLargeError();
	}
	if (request.body === null) return new Uint8Array(0);

	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > limit) {
			await reader.cancel();
			throw new BodyTooLargeError();
		}
		chunks.push(value);
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		out.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return out;
}

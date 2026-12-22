import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { MAX_BODY_BYTES, MAX_EVENT_ID_LENGTH } from "../src/http";

// WEBHOOK_SECRET comes from vitest.config.ts (miniflare.bindings), a made-up test value.
const SECRET = (env as unknown as { WEBHOOK_SECRET: string }).WEBHOOK_SECRET;
const URL_BASE = "http://example.com";

function post(body: BodyInit | null, headers: Record<string, string> = {}): Promise<Response> {
	return exports.default.fetch(`${URL_BASE}/webhook`, { method: "POST", body, headers });
}
const auth = { authorization: `Bearer ${SECRET}` };
const ok = JSON.stringify({ event_id: "demo-001", command: "/word" });

async function expectError(res: Response, status: number, error: string): Promise<void> {
	expect(res.status).toBe(status);
	expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
	expect(await res.json()).toEqual({ error });
}

describe("GET /healthz", () => {
	it("returns 200 {ok:true} with JSON content type", async () => {
		const res = await exports.default.fetch(`${URL_BASE}/healthz`);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
		expect(await res.text()).toBe('{"ok":true}');
	});

	it("is available even without a secret and leaks nothing about env", async () => {
		const res = await worker.fetch(new Request(`${URL_BASE}/healthz`), {});
		expect(await res.text()).toBe('{"ok":true}');
	});

	it.each(["POST", "HEAD", "PUT"])("%s -> 405 with Allow: GET", async (method) => {
		const res = await exports.default.fetch(`${URL_BASE}/healthz`, { method });
		expect(res.status).toBe(405);
		expect(res.headers.get("allow")).toBe("GET");
	});
});

describe("routing", () => {
	it("unknown path -> 404", async () => {
		await expectError(await exports.default.fetch(`${URL_BASE}/nope`), 404, "not_found");
	});

	it("GET /webhook -> 405 with Allow: POST (no secret needed)", async () => {
		const res = await exports.default.fetch(`${URL_BASE}/webhook`);
		expect(res.status).toBe(405);
		expect(res.headers.get("allow")).toBe("POST");
	});
});

describe("POST /webhook: success", () => {
	it("valid event -> 200 with the contract response", async () => {
		const res = await post(ok, auth);
		expect(res.status).toBe(200);
		expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
		expect(await res.json()).toEqual({ event_id: "demo-001", word: "θάλασσα", translation: "море" });
	});

	it("accepts case-insensitive scheme `bearer`", async () => {
		expect((await post(ok, { authorization: `bearer ${SECRET}` })).status).toBe(200);
	});

	// NOTE: a stateless repeat only shows that the handler is deterministic. It does NOT
	// prove idempotency for a real messenger (duplicate delivery, crash between send and
	// record, retries with the same id). TODO: unique event key in storage
	// (e.g. Cloudflare D1 with a UNIQUE event_id) and a defined retention window before connecting one.
	it("repeating the same event gives an identical response (stateless determinism only)", async () => {
		const first = await post(ok, auth);
		const second = await post(ok, auth);
		expect(second.status).toBe(first.status);
		expect(await second.text()).toBe(await first.text());
	});
});

describe("POST /webhook: closed without secret (503)", () => {
	const request = () =>
		new Request(`${URL_BASE}/webhook`, { method: "POST", body: ok, headers: auth });

	it("secret not set -> 503", async () => {
		await expectError(await worker.fetch(request(), {}), 503, "webhook_disabled");
	});

	it("empty secret -> 503, even for an empty Bearer-like token", async () => {
		await expectError(await worker.fetch(request(), { WEBHOOK_SECRET: "" }), 503, "webhook_disabled");
	});
});

describe("POST /webhook: authorization (401 before body is read)", () => {
	it("no Authorization header -> 401", async () => {
		const res = await post(ok);
		await expectError(res, 401, "unauthorized");
		expect(res.headers.get("www-authenticate")).toBe("Bearer");
	});

	it("wrong token -> 401", async () => {
		await expectError(await post(ok, { authorization: "Bearer wrong" }), 401, "unauthorized");
	});

	it("token that is a prefix / extension of the secret -> 401", async () => {
		await expectError(await post(ok, { authorization: `Bearer ${SECRET}x` }), 401, "unauthorized");
		await expectError(await post(ok, { authorization: `Bearer ${SECRET.slice(0, -1)}` }), 401, "unauthorized");
	});

	it("non-Bearer scheme -> 401", async () => {
		await expectError(await post(ok, { authorization: `Basic ${SECRET}` }), 401, "unauthorized");
		await expectError(await post(ok, { authorization: SECRET }), 401, "unauthorized");
	});

	it("empty Bearer token -> 401", async () => {
		await expectError(await post(ok, { authorization: "Bearer " }), 401, "unauthorized");
	});

	it("oversized body with a wrong token gives 401, not 413 (body not inspected)", async () => {
		const big = "x".repeat(MAX_BODY_BYTES * 4);
		await expectError(
			await post(big, { authorization: "Bearer wrong", "content-length": String(big.length) }),
			401,
			"unauthorized",
		);
	});
});

describe("POST /webhook: body size limit (413 before JSON parsing)", () => {
	// Valid JSON padded past the limit: only the size check can reject it.
	const bigJson = JSON.stringify({ event_id: "e", command: "/word", pad: "x".repeat(MAX_BODY_BYTES) });

	it("body exactly at the limit is accepted", async () => {
		const base = JSON.stringify({ event_id: "e", command: "/word", pad: "" });
		const pad = "x".repeat(MAX_BODY_BYTES - base.length);
		const body = JSON.stringify({ event_id: "e", command: "/word", pad });
		expect(new TextEncoder().encode(body).length).toBe(MAX_BODY_BYTES);
		expect((await post(body, auth)).status).toBe(200);
	});

	it("body one byte over the limit -> 413", async () => {
		const base = JSON.stringify({ event_id: "e", command: "/word", pad: "" });
		const body = JSON.stringify({
			event_id: "e",
			command: "/word",
			pad: "x".repeat(MAX_BODY_BYTES - base.length + 1),
		});
		await expectError(await post(body, auth), 413, "payload_too_large");
	});

	it("honest Content-Length over the limit -> 413", async () => {
		await expectError(await post(bigJson, auth), 413, "payload_too_large");
	});

	it("oversized garbage (not JSON) -> 413, not 400", async () => {
		await expectError(await post("x".repeat(MAX_BODY_BYTES + 1), auth), 413, "payload_too_large");
	});

	it("chunked stream without Content-Length is counted and rejected -> 413", async () => {
		const encoder = new TextEncoder();
		const chunk = encoder.encode("x".repeat(1024));
		// Finite (64 KiB, 16x the limit) on purpose: an endless synchronous stream starves
		// the event loop, so a regressed byte counter would hang instead of failing.
		let sent = 0;
		const stream = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (sent++ < 64) controller.enqueue(chunk);
				else controller.close();
			},
		});
		const request = new Request(`${URL_BASE}/webhook`, {
			method: "POST",
			body: stream,
			headers: auth,
			duplex: "half",
		} as RequestInit);
		expect(request.headers.get("content-length")).toBeNull();
		await expectError(await worker.fetch(request, { WEBHOOK_SECRET: SECRET }), 413, "payload_too_large");
	});

	it("lying small Content-Length does not bypass the stream count -> 413", async () => {
		const request = new Request(`${URL_BASE}/webhook`, {
			method: "POST",
			body: "x".repeat(MAX_BODY_BYTES + 100),
			headers: { ...auth },
		});
		// Simulate a lying client by wrapping headers on an otherwise identical request.
		const lying = new Request(request, { headers: { ...auth, "content-length": "10" } });
		await expectError(await worker.fetch(lying, { WEBHOOK_SECRET: SECRET }), 413, "payload_too_large");
	});
});

describe("POST /webhook: validation (400, fixed messages)", () => {
	it("empty body -> 400", async () => {
		await expectError(await post("", auth), 400, "invalid_json");
	});

	it("invalid JSON -> 400 without echoing input", async () => {
		const res = await post("{not json SECRET-LEAK-CANARY", auth);
		await expectError(res, 400, "invalid_json");
	});

	it.each([["null"], ["[]"], ['"str"'], ["42"]])("non-object JSON %s -> 400", async (body) => {
		await expectError(await post(body, auth), 400, "invalid_json");
	});

	it("invalid UTF-8 -> 400", async () => {
		await expectError(await post(new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]), auth), 400, "invalid_json");
	});

	it.each([
		["missing", { command: "/word" }],
		["empty string", { event_id: "", command: "/word" }],
		["number", { event_id: 1, command: "/word" }],
		["null", { event_id: null, command: "/word" }],
		["object", { event_id: {}, command: "/word" }],
		["too long (129)", { event_id: "a".repeat(MAX_EVENT_ID_LENGTH + 1), command: "/word" }],
	])("bad event_id (%s) -> 400", async (_name, payload) => {
		await expectError(await post(JSON.stringify(payload), auth), 400, "invalid_event_id");
	});

	it("event_id of exactly 128 chars is accepted and echoed back", async () => {
		const id = "a".repeat(MAX_EVENT_ID_LENGTH);
		const res = await post(JSON.stringify({ event_id: id, command: "/word" }), auth);
		expect(res.status).toBe(200);
		expect(((await res.json()) as { event_id: string }).event_id).toBe(id);
	});

	it.each([
		["unknown", { event_id: "e", command: "/nope" }],
		["missing", { event_id: "e" }],
		["not a string", { event_id: "e", command: 7 }],
	])("command %s -> 400 without echoing it", async (_name, payload) => {
		await expectError(await post(JSON.stringify(payload), auth), 400, "unknown_command");
	});
});

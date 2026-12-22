// Transport layer: HTTP routing, authorization, body limit, JSON parsing.
// Knows nothing about vocabulary; delegates to handleCommand().

import { extractBearer, secretsMatch } from "./auth";
import { BodyTooLargeError, readBodyLimited } from "./body";
import { handleCommand } from "./command";

export interface WorkerEnv {
	/** Secret for POST /webhook. Unset or empty => webhook closed (503). */
	WEBHOOK_SECRET?: string;
}

export const MAX_BODY_BYTES = 4096;
export const MAX_EVENT_ID_LENGTH = 128;

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
	});
}

// Fixed messages only: never echo user input or internal errors.
const errors = {
	notFound: () => json({ error: "not_found" }, 404),
	methodNotAllowed: (allow: string) => json({ error: "method_not_allowed" }, 405, { allow }),
	closed: () => json({ error: "webhook_disabled" }, 503),
	unauthorized: () => json({ error: "unauthorized" }, 401, { "www-authenticate": "Bearer" }),
	tooLarge: () => json({ error: "payload_too_large" }, 413),
	invalidJson: () => json({ error: "invalid_json" }, 400),
	invalidEventId: () => json({ error: "invalid_event_id" }, 400),
	unknownCommand: () => json({ error: "unknown_command" }, 400),
};

export async function handleRequest(request: Request, env: WorkerEnv): Promise<Response> {
	const { pathname } = new URL(request.url);

	// HEAD is deliberately not allowed: the contract is GET-only, one less surface.
	if (pathname === "/healthz") {
		return request.method === "GET" ? json({ ok: true }) : errors.methodNotAllowed("GET");
	}
	if (pathname === "/webhook") {
		return request.method === "POST" ? handleWebhook(request, env) : errors.methodNotAllowed("POST");
	}
	return errors.notFound();
}

async function handleWebhook(request: Request, env: WorkerEnv): Promise<Response> {
	// 1. Closed unless a secret is configured.
	const secret = env.WEBHOOK_SECRET;
	if (typeof secret !== "string" || secret === "") return errors.closed();

	// 2. Authorization BEFORE the body is read.
	const token = extractBearer(request.headers.get("authorization"));
	if (token === null || !(await secretsMatch(token, secret))) return errors.unauthorized();

	// 3. Size limit BEFORE JSON parsing.
	let bytes: Uint8Array;
	try {
		bytes = await readBodyLimited(request, MAX_BODY_BYTES);
	} catch (e) {
		if (e instanceof BodyTooLargeError) return errors.tooLarge();
		return errors.invalidJson();
	}

	// 4. Parse and validate.
	let payload: unknown;
	try {
		payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
	} catch {
		return errors.invalidJson();
	}
	if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
		return errors.invalidJson();
	}
	const { event_id: eventId, command } = payload as Record<string, unknown>;
	if (typeof eventId !== "string" || eventId.length === 0 || eventId.length > MAX_EVENT_ID_LENGTH) {
		return errors.invalidEventId();
	}
	if (typeof command !== "string") return errors.unknownCommand();

	// 5. Hand over to the transport-independent command handler.
	const result = handleCommand({ eventId, command });
	if (result.kind === "unknown_command") return errors.unknownCommand();
	return json(result.reply);
}

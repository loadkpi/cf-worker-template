// Smoke test against a running Worker (default: local `pnpm dev`).
//   BASE_URL=http://localhost:8787 WEBHOOK_SECRET=... pnpm smoke
// Needs Node only, no dependencies. Never prints the secret.

const base = (process.env.BASE_URL ?? "http://localhost:8787").replace(/\/+$/, "");
const secret = process.env.WEBHOOK_SECRET;

if (!secret) {
	console.error("smoke: WEBHOOK_SECRET is not set in the environment");
	process.exit(2);
}

let failed = 0;
async function check(name, expectedStatus, path, init, verify) {
	try {
		const res = await fetch(`${base}${path}`, init);
		const text = await res.text();
		let ok = res.status === expectedStatus;
		if (ok && verify) ok = verify(text);
		console.log(`${ok ? "PASS" : "FAIL"} ${name} (HTTP ${res.status}, expected ${expectedStatus})`);
		if (!ok) failed++;
	} catch (e) {
		console.log(`FAIL ${name} (${e instanceof Error ? e.message : "request error"})`);
		failed++;
	}
}

const body = JSON.stringify({ event_id: "smoke-001", command: "/word" });

await check("GET /healthz", 200, "/healthz", undefined, (t) => t === '{"ok":true}');
await check(
	"POST /webhook with token",
	200,
	"/webhook",
	{ method: "POST", body, headers: { authorization: `Bearer ${secret}` } },
	(t) => JSON.parse(t).event_id === "smoke-001",
);
await check("POST /webhook without token", 401, "/webhook", { method: "POST", body });

if (failed > 0) {
	console.error(`smoke: ${failed} check(s) failed`);
	process.exit(1);
}
console.log("smoke: all checks passed");

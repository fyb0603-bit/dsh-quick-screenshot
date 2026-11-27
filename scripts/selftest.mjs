/**
 * Host-side self test: exercises settings validation, route dispatch and the
 * worker-result parser without spawning PowerShell.
 *
 * Run with `node scripts/selftest.mjs`; exits non-zero on the first failure.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const module_ = await import("../lib/index.js");

const checks = [];
const check = (name, fn) => checks.push({ name, fn });

check("capabilities describe the extended mode set", async () => {
	const info = await module_.capabilities();
	assert.equal(info.ok, true);
	assert.equal(info.route, "/api/quick-screenshot");
	assert.ok(info.modes.includes("window"));
});

check("respond answers a settings read", async () => {
	const request = new Request("http://127.0.0.1/api/quick-screenshot?settings=1", { method: "GET" });
	const response = await module_.respond(request);
	assert.equal(response.status, 200);
	const payload = await response.json();
	assert.equal(payload.ok, true);
	assert.equal(typeof payload.settings.fileNamePattern, "string");
	assert.equal("showMagnifier" in payload.settings, false);
	assert.equal("magnifierZoom" in payload.settings, false);
});

check("respond rejects an unknown action", async () => {
	const request = new Request("http://127.0.0.1/api/quick-screenshot", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ action: "definitely-not-an-action" }),
	});
	const response = await module_.respond(request);
	assert.equal(response.status, 400);
	const payload = await response.json();
	assert.equal(payload.code, "BAD_ACTION");
});

check("hotkey events are sequenced", async () => {
	const read = async () => {
		const response = await module_.respond(new Request("http://127.0.0.1/api/quick-screenshot?hotkeyEvent=1"));
		return response.json();
	};
	const before = await read();
	const fired = await module_.respond(
		new Request("http://127.0.0.1/api/quick-screenshot", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ action: "hotkeyFired" }),
		}),
	);
	assert.equal(fired.status, 200);
	const after = await read();
	assert.equal(after.seq, before.seq + 1);
});

check("upload accepts a valid PNG data URL and writes a file", async () => {
	/* 1x1 transparent PNG */
	const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8AAAwAB/AH/8d8QAAAAAElFTkSuQmCC";
	const response = await module_.respond(
		new Request("http://127.0.0.1/api/quick-screenshot", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ action: "upload", dataUrl: png }),
		}),
	);
	assert.equal(response.status, 200);
	const payload = await response.json();
	assert.equal(payload.ok, true);
	assert.equal(payload.width, 1);
	assert.equal(payload.height, 1);
	const info = await stat(payload.path);
	assert.ok(info.size > 0);
	await rm(payload.path, { force: true });
});

check("upload rejects a non-PNG data URL", async () => {
	const response = await module_.respond(
		new Request("http://127.0.0.1/api/quick-screenshot", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ action: "upload", dataUrl: "data:image/png;base64,bm90LWEtcG5n" }),
		}),
	);
	assert.equal(response.status, 400);
	const payload = await response.json();
	assert.match(payload.error, /PNG/);
});

check("record rejects an out-of-range rectangle", async () => {
	const response = await module_.respond(
		new Request("http://127.0.0.1/api/quick-screenshot", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ action: "record", x: 0, y: 0, width: 0, height: 10 }),
		}),
	);
	assert.equal(response.status, 400);
});

let failed = 0;
for (const { name, fn } of checks) {
	try {
		await fn();
		process.stdout.write(`ok   ${name}\n`);
	} catch (error) {
		failed += 1;
		process.stdout.write(`FAIL ${name}\n     ${error instanceof Error ? error.message : String(error)}\n`);
	}
}
process.stdout.write(`\n${String(checks.length - failed)}/${String(checks.length)} passed\n`);
if (failed > 0) process.exitCode = 1;

/* the temp capture directory is owned by the Host; nothing else to clean up here */
void mkdtemp;
void readFile;
void join;
void tmpdir;

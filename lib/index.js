/**
 * `dsh-quick-screenshot` — Host half.
 *
 * Captures the DeepSeek Harness window (or a window / the whole desktop) on the
 * Host machine and serves the PNG over one exact Fetch route, `/api/quick-screenshot`,
 * registered through `ctx.connection.fetch` so the shared `/api` bridge applies
 * Host/Origin validation and browser-cookie authentication before the handler
 * runs.
 *
 * Capture is delegated to the platform's own tooling — Windows PowerShell with
 * `System.Drawing` (`PrintWindow`, then a screen read when the compositor
 * refuses), `screencapture` on macOS, and the first available screenshot tool on
 * Linux. Every shot is written to `<tmpdir>/dsh-screenshot/` and the directory
 * keeps only its newest `MAX_KEEP` files, so the plugin owns no durable state.
 *
 * `capture`, `respond`, and `capabilities` are exported so the route contract and
 * a real capture can be exercised without mounting the plugin:
 *
 *   node -e "import('file:///…/lib/index.js').then(async m => {
 *     const shot = await m.capture({ mode: 'window' });
 *     console.log(shot.meta, shot.bytes.byteLength);
 *   })"
 *
 * @module dsh-quick-screenshot
 */

import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/** Promise-returning `execFile`, used for every platform capture tool. */
const run = promisify(execFile);

/** Stable Cordis plugin name. */
export const name = "screenshot";

/** Services required before the route can be installed. */
export const inject = ["connection", "webServer"];

/** The exact Fetch route this plugin owns. */
export const ROUTE_PATH = "/api/quick-screenshot";

/**
 * Token-free loopback route the resident hotkey helper posts to. The helper runs outside the browser and has
 * no session cookie, so it cannot use the authenticated Fetch route above; this route only bumps a counter
 * that makes the page open its editor, and it refuses any non-loopback Host.
 */
export const HOTKEY_EVENT_PATH = "/api/quick-screenshot/hotkey";

/** Where captures are staged; the plugin prunes this to its newest files. */
export const CAPTURE_DIR = join(tmpdir(), "dsh-screenshot");

/** Where recordings are written: one `<jobId>.<format>` file per `record` job. */
export const RECORD_DIR = join(CAPTURE_DIR, "record");

/** The plugin's one piece of durable state: `~/.dsh/plugins/dsh-quick-screenshot/settings.json`. */
export const SETTINGS_PATH = join(homedir(), ".dsh", "plugins", "dsh-quick-screenshot", "settings.json");

/** The hotkey helper's process-id file (written by `assets/hotkey-helper.ps1`). */
export const HELPER_PID_PATH = join(CAPTURE_DIR, "hotkey-helper.pid");

/** The hotkey helper exits when this file appears. */
export const HELPER_STOP_PATH = join(CAPTURE_DIR, "hotkey-helper.stop");

/** Absolute path of the global-hotkey helper shipped with this package. */
const HOTKEY_HELPER_SCRIPT = fileURLToPath(new URL("../assets/hotkey-helper.ps1", import.meta.url));
/** How long a spawned helper gets to claim the hotkey before it counts as failed. */
const HOTKEY_SETTLE_MS = 1400;

/** How long the Start-Process shim that launches the helper may take. */
const HELPER_LAUNCH_TIMEOUT_MS = 15000;

/** Largest `delayMs` one capture request may ask for. Declared before the tables that clamp to it. */
export const MAX_DELAY_MS = 10000;

/** Settings every install starts from; a stored file is merged over these. */
export const DEFAULT_SETTINGS = Object.freeze({
	defaultMode: "region",
	hideDsh: true,
	delayMs: 0,
	format: "png",
	recordFormat: "mp4",
	saveDir: "",
	copyAfterSave: false,
	fileNamePattern: "DSH-Screenshot-<yyyy><MM><dd>-<HH><mm><ss>",
	autoSnapToWindow: true,
	annotationColor: "#FF3B30",
	annotationSize: 4,
	globalHotkeyEnabled: false,
	globalHotkey: "Shift+Alt+S",
	helperPort: 56942,
});

/** Supported capture targets. */
const MODES = ["window", "active", "screen"];

/** Supported recording containers. */
const RECORD_FORMATS = ["mp4", "gif"];

/** Settings keys whose value must be an integer, with their accepted range. */
const INTEGER_SETTINGS = {
	delayMs: [0, MAX_DELAY_MS],
	annotationSize: [1, 40],
	helperPort: [1, 65535],
};

/** Settings keys whose value must be one of a fixed set. */
const CHOICE_SETTINGS = {
	defaultMode: ["region", "window", "screen"],
	format: ["png", "jpg"],
	recordFormat: ["mp4", "gif"],
};

/** POST body actions served by `respond`. */
const ACTIONS = [
	"upload",
	"ocr",
	"record",
	"recordStop",
	"recordCancel",
	"pin",
	"unpin",
	"save",
	"copy",
	"settings",
	"hotkey",
	"hotkeyFired",
];

/** Window title matched by the default `window` mode (the desktop app's title suffix). */
const DEFAULT_TITLE_PATTERN = "DeepSeek Harness";

/** A request may not widen the title match beyond this many characters. */
const MAX_TITLE_PATTERN = 200;

/** Wall-clock bound for one capture subprocess, before the requested `delayMs` is added. */
const CAPTURE_TIMEOUT_MS = 25000;

/** Wall-clock bound for one window-list subprocess. */
const WINDOW_LIST_TIMEOUT_MS = 10000;

/** Wall-clock bound for `-Bounds` and for `-OcrPath`. */
const BOUNDS_TIMEOUT_MS = 10000;
const OCR_TIMEOUT_MS = 30000;

/** Wall-clock bounds for recording: starting ffmpeg, and waiting for it to exit. */
const RECORD_START_TIMEOUT_MS = 15000;
const RECORD_FINALIZE_TIMEOUT_MS = 25000;

/** Wall-clock bound for pin / unpin / save / copy. */
const ACTION_TIMEOUT_MS = 30000;

/** Largest accepted upload: the decoded PNG, not the data URL. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

/** Accepted `record` ranges. */
const RECORD_FPS_RANGE = [1, 30];
const RECORD_DURATION_RANGE = [0, 300000];

/** Largest stdout a capture worker may produce (the JSON result line). */
const CAPTURE_MAX_OUTPUT = 1024 * 1024;

/** Longest accepted settings string (a directory or a file-name pattern). */
const MAX_SETTINGS_STRING = 1024;

/** The Windows worker's argv prefix; every action goes through the same script. */
const WORKER_PREFIX = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", fileURLToPath(new URL("../assets/capture-windows.ps1", import.meta.url))];

/** The desktop shell used to run the worker. */
function workerShell() {
	return process.env.DSH_SCREENSHOT_POWERSHELL ?? "powershell.exe";
}

/**
 * Run the Windows worker with extra switches and parse its single JSON line.
 * @param extra - switches appended after the fixed prefix.
 * @param options - `timeout` in milliseconds and a `label` for the error text.
 * @returns the worker's parsed result object.
 */
async function runWorker(extra, options = {}) {
	const shell = workerShell();
	const timeout = Number(options.timeout) || ACTION_TIMEOUT_MS;
	const label = typeof options.label === "string" ? options.label : "worker";
	let stdout;
	let stderr;
	let code = 0;
	try {
		const result = await run(shell, [...WORKER_PREFIX, ...extra], {
			windowsHide: true,
			timeout,
			maxBuffer: CAPTURE_MAX_OUTPUT,
			encoding: "utf8",
		});
		stdout = result.stdout;
		stderr = result.stderr;
	} catch (error) {
		stdout = error.stdout ?? "";
		stderr = error.stderr ?? "";
		code = typeof error.code === "number" ? error.code : 1;
		if (error.killed === true) throw new CaptureFailure(`${label} timed out`, 504, "CAPTURE_TIMEOUT");
		if (error.code === "ENOENT") throw new CaptureFailure(`capture shell not found: ${shell}`, 501, "CAPTURE_UNSUPPORTED");
	}
	return parseWorkerResult(stdout, stderr, code);
}

/** How many staged PNGs the capture directory retains. */
const MAX_KEEP = 24;

/** Default cap on the longest image side; 0 keeps the native capture size. */
const DEFAULT_MAX_DIMENSION = 0;

/** Absolute path of the Windows capture worker shipped with this package. */
const WINDOWS_SCRIPT = fileURLToPath(new URL("../assets/capture-windows.ps1", import.meta.url));

/** Linux screenshot tools, in preference order. */
const LINUX_TOOLS = [
	["gnome-screenshot", (out) => ["-f", out]],
	["spectacle", (out) => ["-b", "-n", "-o", out]],
	["grim", (out) => [out]],
	["import", (out) => ["-window", "root", out]],
	["scrot", (out) => ["-o", out]],
];

/** A capture request that cannot be satisfied; `status` is the HTTP status to answer with. */
export class CaptureFailure extends Error {
	/**
	 * @param message - operator-facing explanation.
	 * @param status - HTTP status for the route response.
	 * @param code - stable machine-readable reason.
	 */
	constructor(message, status = 500, code = "CAPTURE_FAILED") {
		super(message);
		this.name = "CaptureFailure";
		this.status = status;
		this.code = code;
	}
}

/** In-flight recordings by job id: `{ jobId, path, format, startedAt }`. */
const records = new Map();

/** Bumped by every `hotkeyFired`; `GET ?hotkeyEvent=1` reports it. */
let hotkeySeq = 0;

/**
 * The WebServer service, captured when the plugin applies. The helper needs the port the host is actually
 * listening on, which is only known after `listen()` binds — so the port is read at helper-launch time
 * rather than cached here.
 */
let webServerRef = null;

/**
 * The port the resident hotkey helper should post to: the host's live listening port, falling back to the
 * configured `helperPort` when the server has not bound yet.
 * @param settings - current settings.
 * @returns a TCP port.
 */
function helperPortFor(settings) {
	const live = webServerRef === null ? 0 : webServerRef.port;
	return typeof live === "number" && live > 0 ? live : settings.helperPort;
}

/** Serializes capture subprocesses so concurrent clicks queue instead of racing. */
let queue = Promise.resolve();

/**
 * Run one task after every previously enqueued task settled.
 * @param task - closure producing the next result.
 * @returns the task's own result.
 */
function enqueue(task) {
	const result = queue.then(task, task);
	queue = result.then(
		() => undefined,
		() => undefined,
	);
	return result;
}

/** Local-time file stamp (`20261016-203045-123`). */
function stamp() {
	const now = new Date();
	const pad = (value, width = 2) => String(value).padStart(width, "0");
	return [
		`${String(now.getFullYear())}${pad(now.getMonth() + 1)}${pad(now.getDate())}`,
		`${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`,
		pad(now.getMilliseconds(), 3),
	].join("-");
}

/** One staged capture path. */
function capturePath() {
	return join(CAPTURE_DIR, `shot-${stamp()}.png`);
}

/** Lower-case hex id of `bytes` random bytes. */
function randomId(bytes = 8) {
	return randomBytes(bytes).toString("hex");
}

/** Whole seconds since the Unix epoch. */
function unixSeconds() {
	return Math.floor(Date.now() / 1000);
}

/** Keep only the newest `MAX_KEEP` captures in the staging directory. */
export async function pruneCaptures() {
	let names;
	try {
		names = await readdir(CAPTURE_DIR);
	} catch {
		return 0;
	}
	const shots = [];
	for (const entry of names) {
		if (!entry.startsWith("shot-") || !entry.endsWith(".png")) continue;
		const path = join(CAPTURE_DIR, entry);
		try {
			const info = await stat(path);
			shots.push({ path, at: info.mtimeMs });
		} catch {
			/* a shot removed underneath us needs no further work */
		}
	}
	shots.sort((left, right) => right.at - left.at);
	let removed = 0;
	for (const shot of shots.slice(MAX_KEEP)) {
		try {
			await unlink(shot.path);
			removed += 1;
		} catch {
			/* already gone */
		}
	}
	return removed;
}

/** Trim a client-supplied title pattern into the accepted form. */
function normalizeTitlePattern(value) {
	if (typeof value !== "string") return DEFAULT_TITLE_PATTERN;
	const trimmed = value.trim();
	if (trimmed === "" || trimmed.length > MAX_TITLE_PATTERN) return DEFAULT_TITLE_PATTERN;
	return trimmed;
}

/** Trim a client-supplied mode into the accepted form. */
function normalizeMode(value) {
	return typeof value === "string" && MODES.includes(value) ? value : "window";
}

/** Trim a client-supplied size cap into the accepted form. */
function normalizeMaxDimension(value) {
	if (!Number.isSafeInteger(value) || value <= 0) return DEFAULT_MAX_DIMENSION;
	return Math.min(value, 8192);
}

/** Normalize a client-supplied window handle; 0 means "resolve it from the mode". */
function normalizeHwnd(value) {
	const handle = typeof value === "string" ? Number(value) : value;
	if (!Number.isSafeInteger(handle) || handle <= 0 || handle > Number.MAX_SAFE_INTEGER) return 0;
	return handle;
}

/** Clamp a client-supplied `delayMs` (0..`MAX_DELAY_MS`); anything non-numeric counts as 0. */
function normalizeDelayMs(value) {
	if (typeof value !== "number" || !Number.isFinite(value)) return 0;
	return Math.min(MAX_DELAY_MS, Math.max(0, Math.round(value)));
}

/** A `true`/`false` literal, or `undefined` for anything else. */
function optionalBool(value) {
	if (value === true || value === false) return value;
	return undefined;
}

/** An integer in `[min, max]`, or `undefined` when absent, non-numeric, or out of range. */
function optionalInt(value, min, max) {
	if (value === undefined || value === null) return undefined;
	const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
	if (!Number.isSafeInteger(number) || number < min || number > max) return undefined;
	return number;
}

/** The action's file argument: one already-staged PNG, never a path the client invented. */
function stagedImagePath(value) {
	if (typeof value !== "string" || value === "") throw new CaptureFailure("path is required", 400, "BAD_PATH");
	const resolved = resolve(value);
	if (!resolved.startsWith(CAPTURE_DIR + sep)) throw new CaptureFailure("path must name a staged capture", 400, "BAD_PATH");
	return resolved;
}

/** Whether `path` ends in `.png`, case-insensitively. */
function isPngPath(path) {
	return /\.png$/iu.test(path);
}

/** One non-empty string of at most `max` characters, or `undefined`. */
function optionalString(value, max = 200) {
	if (typeof value !== "string" || value.trim() === "") return undefined;
	return value.slice(0, max);
}

/** Fail with a 400 unless `condition` holds. */
function requireThat(condition, message, code = "BAD_REQUEST") {
	if (!condition) throw new CaptureFailure(message, 400, code);
}

/** Paint one value as an operator-facing type name. */
function typeName(value) {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	return typeof value;
}

/** Error text for one rejected settings key. */
function settingError(key, value, expected) {
	return `settings.${key} must be ${expected}, got ${typeName(value)}`;
}

/** Read the stored settings over the defaults; unreadable or malformed files fall back to the defaults. */
export async function readSettings() {
	let stored;
	try {
		stored = JSON.parse(await readFile(SETTINGS_PATH, "utf8"));
	} catch {
		return { ...DEFAULT_SETTINGS };
	}
	return normalizeSettings(stored);
}

/** Validate and coerce one settings object; unknown keys and wrong types are dropped, not rejected. */
export function normalizeSettings(value) {
	const input = value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
	const merged = { ...DEFAULT_SETTINGS, ...input };
	const settings = {};
	for (const key of Object.keys(DEFAULT_SETTINGS)) {
		const raw = merged[key];
		const integers = INTEGER_SETTINGS[key];
		const choices = CHOICE_SETTINGS[key];
		if (integers !== undefined) {
			const bounds = integers[0] === 0 && integers[1] === MAX_DELAY_MS ? integers : integers;
			if (Number.isSafeInteger(raw) && raw >= integers[0] && raw <= integers[1]) settings[key] = raw;
		} else if (choices !== undefined) {
			if (choices.includes(raw)) settings[key] = raw;
		} else if (typeof DEFAULT_SETTINGS[key] === "boolean") {
			if (typeof raw === "boolean") settings[key] = raw;
		} else if (typeof raw === "string" && raw.length <= MAX_SETTINGS_STRING) {
			settings[key] = raw;
		}
		/* everything else keeps the default, which the spread below restores */
	}
	return { ...DEFAULT_SETTINGS, ...settings };
}

/** Write `settings.json` atomically: a sibling temp file, then a rename. */
async function writeSettings(settings) {
	await mkdir(dirname(SETTINGS_PATH), { recursive: true });
	const temporary = `${SETTINGS_PATH}.${process.pid}.${randomId(4)}.tmp`;
	await writeFile(temporary, `${JSON.stringify(settings, null, "\t")}\n`, "utf8");
	try {
		await rename(temporary, SETTINGS_PATH);
	} catch (error) {
		await unlink(temporary).catch(() => undefined);
		throw error;
	}
}

/** Merge a client patch over the stored settings, persist it, and return the result. */
export async function saveSettings(patch) {
	const next = normalizeSettings({ ...(await readSettings()), ...(patch ?? {}) });
	await writeSettings(next);
	return next;
}

/** Expand `<yyyy> <MM> <dd> <HH> <mm> <ss> <rand6>` in a file-name pattern. */
export function expandFileNamePattern(pattern, now = new Date()) {
	const pad = (value, width = 2) => String(value).padStart(width, "0");
	const parts = {
		yyyy: String(now.getFullYear()),
		MM: pad(now.getMonth() + 1),
		dd: pad(now.getDate()),
		HH: pad(now.getHours()),
		mm: pad(now.getMinutes()),
		ss: pad(now.getSeconds()),
		rand6: randomId(3),
	};
	return String(pattern).replace(/<(yyyy|MM|dd|HH|mm|ss|rand6)>/gu, (token, key) => parts[key]);
}

/** The extension a saved file gets for `format`. */
function extensionFor(format) {
	return format === "jpg" ? ".jpg" : ".png";
}

/** The client's save target, or the pattern-expanded name under `saveDir`, or `undefined` for the dialog. */
function saveTargetFor(options, settings) {
	if (typeof options.target === "string" && options.target !== "") return options.target;
	if (typeof settings.saveDir !== "string" || settings.saveDir.trim() === "") return undefined;
	return join(settings.saveDir, `${expandFileNamePattern(settings.fileNamePattern)}.${settings.format}`);
}

/** The helper's process id, or 0 when no pid file is readable. */
async function readHelperPid() {
	try {
		const pid = Number((await readFile(HELPER_PID_PATH, "utf8")).trim());
		return Number.isSafeInteger(pid) && pid > 0 ? pid : 0;
	} catch {
		return 0;
	}
}

/** Whether a process is still alive (signal 0); a dead or unknown process reports `false`. */
function isAlive(pid) {
	if (!Number.isSafeInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code === "EPERM";
	}
}

/** Delete a file, ignoring the case where it is already gone. */
async function removeFile(path) {
	try {
		await unlink(path);
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
	}
}

/**
 * Start the global-hotkey helper, replacing any previous one.
 *
 * The child must NOT be spawned with `detached: true`: on Windows that sets DETACHED_PROCESS, and the
 * helper's hidden WinForms message pump then dies within a few hundred milliseconds without writing
 * stderr or a pid file. A plain child with `stdio: "ignore"` survives and keeps its RegisterHotKey, so the
 * liveness check below reads the pid it wrote into the pid file.
 */
async function startHotkeyHelper(settings) {
	const previous = await readHelperPid();
	if (previous > 0 && isAlive(previous)) await stopHelperProcess(previous);
	await mkdir(CAPTURE_DIR, { recursive: true });
	await removeFile(HELPER_PID_PATH);
	await removeFile(HELPER_STOP_PATH);
	const shell = process.env.DSH_SCREENSHOT_POWERSHELL ?? "powershell.exe";
	const child = spawn(
		shell,
		[
			"-NoProfile",
			"-NonInteractive",
			"-ExecutionPolicy",
			"Bypass",
			"-WindowStyle",
			"Hidden",
			"-File",
			HOTKEY_HELPER_SCRIPT,
			"-Port",
			String(helperPortFor(settings)),
			"-Hotkey",
			settings.globalHotkey,
		],
		{ windowsHide: true, stdio: "ignore" },
	);
	const deadline = Date.now() + HOTKEY_SETTLE_MS;
	let pid = 0;
	while (Date.now() < deadline) {
		pid = await readHelperPid();
		if (pid > 0 && isAlive(pid)) return pid;
		if (!isAlive(child.pid) && pid === 0) break;
		await new Promise((settle) => setTimeout(settle, 120));
	}
	if (pid > 0) await stopHelperProcess(pid);
	else if (isAlive(child.pid)) await stopHelperProcess(child.pid);
	throw new CaptureFailure(
		`the global hotkey ${settings.globalHotkey} is already registered by another app; pick a different combination`,
		409,
		"HOTKEY_TAKEN",
	);
}

/** Ask the helper to exit through its stop file, then kill the process if it lingers. */
async function stopHelperProcess(pid) {
	await mkdir(CAPTURE_DIR, { recursive: true });
	await writeFile(HELPER_STOP_PATH, String(unixSeconds()), "utf8");
	if (!(pid > 0 && isAlive(pid))) return;
	await new Promise((resolvePromise) => setTimeout(resolvePromise, 1500));
	if (isAlive(pid)) {
		try {
			process.kill(pid);
		} catch {
			/* already gone */
		}
	}
}

/** Handle `hotkey`: start or stop the helper to match `enabled`. */
async function actionHotkey(options) {
	if (typeof options.enabled !== "boolean") throw new CaptureFailure("enabled must be a boolean", 400, "BAD_REQUEST");
	const settings = await readSettings();
	if (options.enabled) {
		const hotkey = typeof options.hotkey === "string" && options.hotkey.trim() !== "" ? options.hotkey.trim() : settings.globalHotkey;
		const pid = await startHotkeyHelper({ ...settings, globalHotkey: hotkey });
		return { ok: true, enabled: true, pid };
	}
	await stopHelperProcess(await readHelperPid());
	return { ok: true, enabled: false };
}

/** Start one recording: choose the output path, ask the worker to launch ffmpeg, remember the job. */
async function actionRecord(options) {
	const x = optionalInt(options.x, -100000, 100000);
	const y = optionalInt(options.y, -100000, 100000);
	const width = optionalInt(options.width, 1, 100000);
	const height = optionalInt(options.height, 1, 100000);
	requireThat(x !== undefined && y !== undefined, "x and y must be integers");
	requireThat(width !== undefined && height !== undefined, "width and height must be positive integers");
	const fps = optionalInt(options.fps ?? 10, RECORD_FPS_RANGE[0], RECORD_FPS_RANGE[1]);
	requireThat(fps !== undefined, `fps must be an integer in ${RECORD_FPS_RANGE[0]}..${RECORD_FPS_RANGE[1]}`);
	const durationMs = optionalInt(options.durationMs ?? 0, RECORD_DURATION_RANGE[0], RECORD_DURATION_RANGE[1]);
	requireThat(durationMs !== undefined, `durationMs must be an integer in ${RECORD_DURATION_RANGE[0]}..${RECORD_DURATION_RANGE[1]}`);
	const format = options.format ?? "mp4";
	requireThat(RECORD_FORMATS.includes(format), `format must be one of ${RECORD_FORMATS.join(", ")}`);
	// The platform gate sits after the request contract: a malformed request is
	// a 400 on every platform, and only a well-formed one can be an unsupported
	// 501. Otherwise the same bad body reports a different status per OS.
	if (process.platform !== "win32") throw new CaptureFailure("recording needs Windows", 501, "CAPTURE_UNSUPPORTED");
	const jobId = randomId(8);
	const path = join(RECORD_DIR, `${jobId}.${format}`);
	await mkdir(RECORD_DIR, { recursive: true });
	const result = await runWorker(["-RecordPath", path, "-RecordRect", `${x},${y},${width},${height}`, "-RecordFps", String(fps), "-RecordDurationMs", String(durationMs)], {
		timeout: RECORD_START_TIMEOUT_MS,
		label: "record start",
	});
	records.set(jobId, { jobId, path, format, startedAt: Date.now(), ffmpegPid: Number(result.pid) || 0 });
	return { ok: true, jobId, path, pid: Number(result.pid) || 0 };
}

/** The remembered job for `jobId`, or a 404-style failure. */
function lookupRecord(jobId) {
	const record = records.get(jobId);
	if (record === undefined) throw new CaptureFailure("unknown recording job", 404, "RECORD_NOT_FOUND");
	return record;
}

/** Finish one recording and return the worker's description of the file. */
async function actionRecordStop(options) {
	requireThat(typeof options.jobId === "string" && options.jobId !== "", "jobId is required");
	const record = lookupRecord(options.jobId);
	const result = await runWorker(["-RecordFinalizePath", record.path], { timeout: RECORD_FINALIZE_TIMEOUT_MS, label: "record finalize" });
	records.delete(record.jobId);
	return { ok: true, jobId: record.jobId, path: result.path ?? record.path, bytes: Number(result.bytes) || 0, format: result.format ?? record.format, durationMs: Number(result.durationMs) || 0 };
}

/** Abort one recording and discard its file. */
async function actionRecordCancel(options) {
	requireThat(typeof options.jobId === "string" && options.jobId !== "", "jobId is required");
	const record = lookupRecord(options.jobId);
	await runWorker(["-RecordCancelPath", record.path], { timeout: RECORD_FINALIZE_TIMEOUT_MS, label: "record cancel" });
	records.delete(record.jobId);
	return { ok: true };
}

/** Store one client-rendered PNG so later actions can name it by path. */
async function actionUpload(options) {
	const dataUrl = options.dataUrl ?? options.dataURL;
	requireThat(typeof dataUrl === "string" && dataUrl !== "", "dataUrl is required", "BAD_DATA_URL");
	const match = /^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/u.exec(dataUrl.trim());
	requireThat(match !== null, "dataUrl must be a base64 PNG data URL", "BAD_DATA_URL");
	const bytes = Buffer.from(match[1].replace(/\s+/gu, ""), "base64");
	requireThat(bytes.byteLength > 0, "uploaded image is empty", "BAD_DATA_URL");
	requireThat(bytes.byteLength <= MAX_UPLOAD_BYTES, "uploaded image is too large", "UPLOAD_TOO_LARGE");
	requireThat(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47, "dataUrl is not a PNG", "BAD_DATA_URL");
	await mkdir(CAPTURE_DIR, { recursive: true });
	const path = join(CAPTURE_DIR, `upload-${stamp()}-${randomId(3)}.png`);
	await writeFile(path, bytes);
	await pruneCaptures();
	return { ok: true, path, bytes: bytes.byteLength, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** Recognise the text in one staged PNG through the Windows OCR engine. */
async function actionOcr(options) {
	if (process.platform !== "win32") throw new CaptureFailure("OCR needs Windows", 501, "CAPTURE_UNSUPPORTED");
	const path = stagedImagePath(options.path);
	requireThat(isPngPath(path), "ocr needs a PNG", "BAD_PATH");
	const result = await runWorker(["-OcrPath", path], { timeout: OCR_TIMEOUT_MS, label: "ocr" });
	return {
		ok: true,
		path,
		text: typeof result.text === "string" ? result.text : "",
		lines: Array.isArray(result.lines) ? result.lines : [],
		language: typeof result.language === "string" ? result.language : "",
		width: Number(result.width) || 0,
		height: Number(result.height) || 0,
	};
}

/** Show one staged PNG in a borderless always-on-top window. */
async function actionPin(options) {
	if (process.platform !== "win32") throw new CaptureFailure("pinning needs Windows", 501, "CAPTURE_UNSUPPORTED");
	const path = stagedImagePath(options.path);
	requireThat(isPngPath(path), "pin needs a PNG", "BAD_PATH");
	const x = optionalInt(options.x, -100000, 100000);
	const y = optionalInt(options.y, -100000, 100000);
	const scale = typeof options.scale === "number" && Number.isFinite(options.scale) ? Math.min(8, Math.max(0.2, options.scale)) : 1;
	const extra = ["-PinPath", path, "-PinX", String(x ?? -1), "-PinY", String(y ?? -1), "-PinScale", String(scale)];
	const result = await runWorker(extra, { timeout: ACTION_TIMEOUT_MS, label: "pin" });
	return { ok: true, pinId: Number(result.pinId) || 0, path };
}

/** Close one pinned window, or every pinned window when no id is given. */
async function actionUnpin(options) {
	if (process.platform !== "win32") throw new CaptureFailure("pinning needs Windows", 501, "CAPTURE_UNSUPPORTED");
	const pinId = optionalInt(options.pinId, 0, Number.MAX_SAFE_INTEGER) ?? 0;
	await runWorker(["-UnpinId", String(pinId)], { timeout: ACTION_TIMEOUT_MS, label: "unpin" });
	return { ok: true, pinId };
}

/** Write one staged PNG to a chosen file, or open the save dialog. */
async function actionSave(options) {
	if (process.platform !== "win32") throw new CaptureFailure("saving needs Windows", 501, "CAPTURE_UNSUPPORTED");
	const path = stagedImagePath(options.path);
	requireThat(isPngPath(path), "save needs a PNG", "BAD_PATH");
	const settings = await readSettings();
	const target = saveTargetFor(options, settings);
	const extra = ["-SavePath", path];
	if (typeof target === "string" && target !== "") extra.push("-SaveTarget", target);
	const result = await runWorker(extra, { timeout: ACTION_TIMEOUT_MS, label: "save" });
	return { ok: true, path: typeof result.path === "string" ? result.path : target ?? path, bytes: Number(result.bytes) || 0 };
}

/** Put one staged PNG on the system clipboard. */
async function actionCopy(options) {
	if (process.platform !== "win32") throw new CaptureFailure("clipboard copy needs Windows", 501, "CAPTURE_UNSUPPORTED");
	const path = stagedImagePath(options.path);
	requireThat(isPngPath(path), "copy needs a PNG", "BAD_PATH");
	await runWorker(["-CopyPath", path], { timeout: ACTION_TIMEOUT_MS, label: "copy" });
	return { ok: true, path };
}

/** Read or merge the plugin's settings. */
async function actionSettings(options) {
	const patch = options.settings;
	if (patch === undefined || patch === null) return { ok: true, settings: await readSettings() };
	if (typeof patch !== "object" || Array.isArray(patch)) throw new CaptureFailure("settings must be an object", 400, "BAD_REQUEST");
	const next = await saveSettings(patch);
	return { ok: true, settings: next };
}

/** The virtual screen plus every window's physical rectangle, for snapping. */
async function boundsInfo() {
	if (process.platform !== "win32") {
		return { ok: true, virtualScreen: { x: 0, y: 0, width: 0, height: 0 }, scaleFactor: 1, windows: [] };
	}
	const result = await runWorker(["-Bounds"], { timeout: BOUNDS_TIMEOUT_MS, label: "bounds" });
	const screen = result.virtualScreen !== null && typeof result.virtualScreen === "object" ? result.virtualScreen : {};
	const windows = [];
	if (Array.isArray(result.windows)) {
		for (const entry of result.windows) {
			if (entry === null || typeof entry !== "object") continue;
			const width = Number(entry.width);
			const height = Number(entry.height);
			if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) continue;
			windows.push({
				hwnd: Number(entry.hwnd) || 0,
				title: typeof entry.title === "string" ? entry.title.slice(0, MAX_TITLE_PATTERN) : "",
				process: typeof entry.process === "string" ? entry.process : "",
				x: Math.round(Number(entry.x) || 0),
				y: Math.round(Number(entry.y) || 0),
				width: Math.round(width),
				height: Math.round(height),
				minimized: entry.minimized === true,
				dsh: entry.dsh === true,
			});
			if (windows.length >= 100) break;
		}
	}
	return {
		ok: true,
		virtualScreen: {
			x: Math.round(Number(screen.x) || 0),
			y: Math.round(Number(screen.y) || 0),
			width: Math.round(Number(screen.width) || 0),
			height: Math.round(Number(screen.height) || 0),
		},
		scaleFactor: Number(result.scaleFactor) > 0 ? Number(result.scaleFactor) : 1,
		windows,
	};
}

/** Dispatch one POST body action; every branch answers the same JSON envelope. */
async function performAction(action, options) {
	switch (action) {
		case "upload":
			return actionUpload(options);
		case "ocr":
			return actionOcr(options);
		case "record":
			return actionRecord(options);
		case "recordStop":
			return actionRecordStop(options);
		case "recordCancel":
			return actionRecordCancel(options);
		case "pin":
			return actionPin(options);
		case "unpin":
			return actionUnpin(options);
		case "save":
			return actionSave(options);
		case "copy":
			return actionCopy(options);
		case "settings":
			return actionSettings(options);
		case "hotkey":
			return actionHotkey(options);
		case "hotkeyFired":
			hotkeySeq += 1;
			return { ok: true, seq: hotkeySeq };
		default:
			throw new CaptureFailure(`unknown action: ${action}`, 400, "BAD_ACTION");
	}
}

/** Read one `-Mode screen -MaxDimension 0` JSON result from the Windows worker. */
function parseWorkerResult(stdout, stderr, code) {
	const lines = String(stdout).split(/\r?\n/u).filter((line) => line.trim() !== "");
	let result = null;
	for (let index = lines.length - 1; index >= 0; index -= 1) {
		const line = lines[index].trim();
		if (!line.startsWith("{")) continue;
		try {
			result = JSON.parse(line);
			break;
		} catch {
			/* keep looking for the JSON line */
		}
	}
	if (result === null) {
		const detail = String(stderr).trim() || `capture worker exited with code ${String(code)}`;
		throw new CaptureFailure(detail, 500, "CAPTURE_WORKER_FAILED");
	}
	if (result.ok !== true) {
		const message = typeof result.error === "string" && result.error !== "" ? result.error : "capture failed";
		const code = typeof result.code === "string" && result.code !== "" ? result.code : "CAPTURE_FAILED";
		const status = code === "WINDOW_GONE" || code === "WINDOW_NOT_FOUND" ? 404 : 500;
		throw new CaptureFailure(message, status, code);
	}
	return result;
}

/** Capture through the shipped PowerShell worker. */
async function captureWindows(options) {
	const args = [
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy",
		"Bypass",
		"-File",
		WINDOWS_SCRIPT,
		"-Out",
		options.path,
		"-Mode",
		options.mode,
		"-TitlePattern",
		options.titlePattern,
		"-MaxDimension",
		String(options.maxDimension),
	];
	if (options.hwnd > 0) args.push("-Hwnd", String(options.hwnd));
	if (options.hideDsh === true) args.push("-HideDsh");
	const shell = process.env.DSH_SCREENSHOT_POWERSHELL ?? "powershell.exe";
	let stdout;
	let stderr;
	let code = 0;
	try {
		const result = await run(shell, args, {
			windowsHide: true,
			timeout: CAPTURE_TIMEOUT_MS,
			maxBuffer: CAPTURE_MAX_OUTPUT,
			encoding: "utf8",
		});
		stdout = result.stdout;
		stderr = result.stderr;
	} catch (error) {
		stdout = error.stdout ?? "";
		stderr = error.stderr ?? "";
		code = typeof error.code === "number" ? error.code : 1;
		if (error.killed === true) throw new CaptureFailure("capture timed out", 504, "CAPTURE_TIMEOUT");
		if (error.code === "ENOENT") throw new CaptureFailure(`capture shell not found: ${shell}`, 501, "CAPTURE_UNSUPPORTED");
	}
	return parseWorkerResult(stdout, stderr, code);
}

/** Trim the worker's window list into the browser-facing shape. */
function normalizeWindows(value) {
	if (!Array.isArray(value)) return [];
	const windows = [];
	for (const entry of value) {
		if (entry === null || typeof entry !== "object") continue;
		const hwnd = normalizeHwnd(entry.hwnd);
		if (hwnd === 0) continue;
		if (typeof entry.title !== "string" || entry.title.trim() === "") continue;
		const width = Number(entry.width);
		const height = Number(entry.height);
		if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) continue;
		windows.push({
			hwnd,
			title: entry.title.slice(0, MAX_TITLE_PATTERN),
			process: typeof entry.process === "string" ? entry.process : "",
			pid: Number.isSafeInteger(entry.pid) ? entry.pid : 0,
			width: Math.round(width),
			height: Math.round(height),
			minimized: entry.minimized === true,
			dsh: entry.dsh === true,
		});
		if (windows.length >= 100) break;
	}
	return windows;
}

/** List the visible top-level windows a person can choose to capture. */
export async function listWindows() {
	if (process.platform !== "win32") return [];
	const shell = process.env.DSH_SCREENSHOT_POWERSHELL ?? "powershell.exe";
	let stdout;
	let stderr;
	let code = 0;
	try {
		const result = await run(shell, [
			"-NoProfile",
			"-NonInteractive",
			"-ExecutionPolicy",
			"Bypass",
			"-File",
			WINDOWS_SCRIPT,
			"-ListWindows",
		], {
			windowsHide: true,
			timeout: WINDOW_LIST_TIMEOUT_MS,
			maxBuffer: CAPTURE_MAX_OUTPUT,
			encoding: "utf8",
		});
		stdout = result.stdout;
		stderr = result.stderr;
	} catch (error) {
		stdout = error.stdout ?? "";
		stderr = error.stderr ?? "";
		code = typeof error.code === "number" ? error.code : 1;
		if (error.killed === true) throw new CaptureFailure("window list timed out", 504, "CAPTURE_TIMEOUT");
		if (error.code === "ENOENT") throw new CaptureFailure(`capture shell not found: ${shell}`, 501, "CAPTURE_UNSUPPORTED");
	}
	const result = parseWorkerResult(stdout, stderr, code);
	return normalizeWindows(result.windows);
}

/** First installed Linux screenshot tool, or `undefined`. */
async function linuxTool() {
	for (const [tool, args] of LINUX_TOOLS) {
		try {
			await run("sh", ["-c", `command -v ${tool}`], { timeout: 4000 });
			return { tool, args };
		} catch {
			/* try the next candidate */
		}
	}
	return undefined;
}

/** Capture through the platform's own screenshot tool (macOS and Linux). */
async function capturePosix(options) {
	if (process.platform === "darwin") {
		await run("screencapture", ["-x", "-o", options.path], { timeout: CAPTURE_TIMEOUT_MS });
		return { method: "screencapture", window: options.mode === "screen" ? "display" : "active-display", width: 0, height: 0 };
	}
	const candidate = await linuxTool();
	if (candidate === undefined) {
		throw new CaptureFailure(
			`no screenshot tool found; install one of ${LINUX_TOOLS.map(([tool]) => tool).join(", ")}`,
			501,
			"CAPTURE_UNSUPPORTED",
		);
	}
	await run(candidate.tool, candidate.args(options.path), { timeout: CAPTURE_TIMEOUT_MS });
	return { method: candidate.tool, window: "display", width: 0, height: 0 };
}

/** What this Host can capture right now. */
export async function capabilities() {
	const platform = process.platform;
	const common = {
		ok: true,
		route: ROUTE_PATH,
		platform,
		modes: [...MODES],
		defaultTitlePattern: DEFAULT_TITLE_PATTERN,
		maxTitlePattern: MAX_TITLE_PATTERN,
		directory: CAPTURE_DIR,
		keep: MAX_KEEP,
		actions: [
			"upload",
			"ocr",
			"pin",
			"unpin",
			"save",
			"copy",
			"record",
			"recordStop",
			"recordCancel",
			"settings",
			"hotkey",
			"hotkeyFired",
		],
		recordFormats: [...RECORD_FORMATS],
		maxDelayMs: MAX_DELAY_MS,
		settingsPath: SETTINGS_PATH,
	};
	if (platform === "win32") {
		return { ...common, supported: true, tool: process.env.DSH_SCREENSHOT_POWERSHELL ?? "powershell.exe" };
	}
	if (platform === "darwin") return { ...common, supported: true, tool: "screencapture" };
	const candidate = await linuxTool();
	return candidate === undefined
		? { ...common, supported: false, tool: null, reason: `no screenshot tool found; install one of ${LINUX_TOOLS.map(([tool]) => tool).join(", ")}` }
		: { ...common, supported: true, tool: candidate.tool };
}

/**
 * Capture one image and return its bytes with the worker's own description.
 * @param options - requested mode, title pattern and size cap.
 * @returns the staged path, the PNG bytes, and the capture description.
 */
export async function capture(options = {}) {
	const base = {
		mode: normalizeMode(options.mode),
		titlePattern: normalizeTitlePattern(options.titlePattern),
		maxDimension: normalizeMaxDimension(options.maxDimension),
		hwnd: normalizeHwnd(options.hwnd),
		hideDsh: options.hideDsh === true,
	};
	const requestedPath = options.path;
	return enqueue(async () => {
		// The stamp belongs inside the queue: two requests created in the same
		// millisecond must not stage over each other.
		const request = { ...base, path: requestedPath ?? capturePath() };
		await mkdir(CAPTURE_DIR, { recursive: true });
		let meta;
		if (process.platform === "win32") {
			const result = await captureWindows(request);
			meta = { method: result.method, window: result.window, width: result.width, height: result.height, flat: result.flat };
		} else {
			meta = await capturePosix(request);
		}
		let bytes;
		try {
			bytes = await readFile(request.path);
		} catch (error) {
			throw new CaptureFailure(`capture produced no readable file: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (bytes.byteLength === 0) throw new CaptureFailure("capture produced an empty file");
		if (!(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)) {
			throw new CaptureFailure("capture did not produce a PNG");
		}
		let width = Number(meta.width) || 0;
		let height = Number(meta.height) || 0;
		if (width === 0 || height === 0) {
			/* PNG IHDR: width and height are the first two big-endian u32 after the 8-byte signature and 4-byte length. */
			width = bytes.readUInt32BE(16);
			height = bytes.readUInt32BE(20);
		}
		await pruneCaptures();
		return {
			path: request.path,
			bytes,
			meta: {
				ok: true,
				mode: request.mode,
				method: typeof meta.method === "string" ? meta.method : "unknown",
				window: typeof meta.window === "string" ? meta.window : "",
				width,
				height,
				bytes: bytes.byteLength,
				/* The staged file, so a client with nowhere to put the image can still name it. */
				path: request.path,
			},
		};
	});
}

/** Percent-encoded JSON metadata, small enough for one response header. */
function metaHeader(meta) {
	const text = JSON.stringify({ ...meta, window: meta.window.slice(0, MAX_TITLE_PATTERN) });
	return encodeURIComponent(text);
}

/** One PNG response. */
function pngResponse(bytes, meta) {
	return new Response(bytes, {
		headers: {
			"content-type": "image/png",
			"content-length": String(bytes.byteLength),
			"cache-control": "no-store",
			"x-screenshot": metaHeader(meta),
		},
	});
}

/** One JSON response. */
function jsonResponse(value, status = 200) {
	return new Response(JSON.stringify(value), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
		},
	});
}

/**
 * Answer one screenshot request: capabilities on `GET`, a PNG on `POST`.
 * @param request - the admitted Fetch request.
 * @returns the Fetch response for this route.
 */
export async function respond(request) {
	if (request.method === "GET" || request.method === "HEAD") {
		const url = new URL(request.url);
		if (url.searchParams.get("windows") === "1") {
			try {
				return jsonResponse({ ok: true, windows: await listWindows() });
			} catch (error) {
				if (error instanceof CaptureFailure) return jsonResponse({ ok: false, error: error.message, code: error.code, windows: [] }, error.status);
				return jsonResponse({ ok: false, error: error instanceof Error ? error.message : String(error), code: "CAPTURE_FAILED", windows: [] }, 500);
			}
		}
		if (url.searchParams.get("bounds") === "1") {
			try {
				return jsonResponse(await boundsInfo());
			} catch (error) {
				if (error instanceof CaptureFailure) return jsonResponse({ ok: false, error: error.message, code: error.code, virtualScreen: { x: 0, y: 0, width: 0, height: 0 }, scaleFactor: 1, windows: [] }, error.status);
				return jsonResponse({ ok: false, error: error instanceof Error ? error.message : String(error), code: "BOUNDS_FAILED", virtualScreen: { x: 0, y: 0, width: 0, height: 0 }, scaleFactor: 1, windows: [] }, 500);
			}
		}
		if (url.searchParams.get("settings") === "1") {
			try {
				return jsonResponse({ ok: true, settings: await readSettings() });
			} catch (error) {
				return jsonResponse({ ok: false, error: error instanceof Error ? error.message : String(error), code: "SETTINGS_FAILED" }, 500);
			}
		}
		if (url.searchParams.get("hotkeyEvent") === "1") {
			return jsonResponse({ ok: true, seq: hotkeySeq });
		}
		return jsonResponse(await capabilities());
	}
	if (request.method !== "POST") {
		return jsonResponse({ ok: false, error: "method not allowed", code: "METHOD_NOT_ALLOWED" }, 405);
	}
	let body = null;
	try {
		body = await request.json();
	} catch {
		/* an absent or malformed body means "capture the default target" */
	}
	const options = body !== null && typeof body === "object" ? body : {};
	const action = typeof options.action === "string" ? options.action : "";
	if (action !== "") {
		if (!ACTIONS.includes(action)) return jsonResponse({ ok: false, error: `unknown action: ${action}`, code: "BAD_ACTION" }, 400);
		try {
			return jsonResponse(await performAction(action, options));
		} catch (error) {
			if (error instanceof CaptureFailure) return jsonResponse({ ok: false, error: error.message, code: error.code }, error.status);
			return jsonResponse({ ok: false, error: error instanceof Error ? error.message : String(error), code: "ACTION_FAILED" }, 500);
		}
	}
	const delayMs = normalizeDelayMs(options.delayMs);
	try {
		if (delayMs > 0) await new Promise((settle) => setTimeout(settle, delayMs));
		const shot = await capture({
			mode: options.mode,
			titlePattern: options.titlePattern,
			maxDimension: options.maxDimension,
			hwnd: options.hwnd,
			hideDsh: options.hideDsh === true,
		});
		return pngResponse(shot.bytes, shot.meta);
	} catch (error) {
		if (error instanceof CaptureFailure) return jsonResponse({ ok: false, error: error.message, code: error.code }, error.status);
		return jsonResponse({ ok: false, error: error instanceof Error ? error.message : String(error), code: "CAPTURE_FAILED" }, 500);
	}
}

/**
 * True when the request reached us on a loopback Host header. The hotkey event route is the only
 * unauthenticated endpoint this plugin exposes, so it refuses anything that did not come from this machine.
 * @param req - raw node request.
 * @returns whether the Host header names localhost / 127.0.0.1 / ::1 (an absent Host counts as loopback).
 */
export function isLoopbackRequest(req) {
	const host = req && req.headers ? req.headers.host : "";
	if (typeof host !== "string" || host.trim().length === 0) return true;
	let hostname;
	try {
		hostname = new URL("http://" + host).hostname.toLowerCase();
	} catch {
		return false;
	}
	hostname = hostname.replace(/^\[|\]$/g, "");
	return hostname === "localhost" || hostname === "localhost." || hostname === "127.0.0.1" || hostname === "::1";
}

/**
 * Install the screenshot route.
 * @param ctx - plugin context carrying the Connection service.
 */
export function apply(ctx) {
	ctx.effect(
		() =>
			ctx.connection.fetch.register({
				path: ROUTE_PATH,
				methods: ["GET", "POST"],
				requestBody: "buffered",
				fetch: (request) => respond(request),
			}),
		`screenshot: ${ROUTE_PATH}`,
	);
	webServerRef = ctx.webServer ?? null;
	ctx.effect(
		() =>
			ctx.webServer.register({
				kind: "exact",
				path: HOTKEY_EVENT_PATH,
				handler: async (req, res) => {
					if (req.method !== "POST") {
						res.writeHead(405, { "content-type": "application/json", "cache-control": "no-store" });
						res.end(JSON.stringify({ ok: false, code: "METHOD_NOT_ALLOWED" }));
						return;
					}
					if (!isLoopbackRequest(req)) {
						res.writeHead(403, { "content-type": "application/json", "cache-control": "no-store" });
						res.end(JSON.stringify({ ok: false, code: "INVALID_HOST" }));
						return;
					}
					let body = "";
					for await (const chunk of req) {
						body += chunk;
						if (body.length > 4096) break;
					}
					let action = "";
					try {
						action = JSON.parse(body).action;
					} catch {
						action = "";
					}
					if (action !== "hotkeyFired") {
						res.writeHead(400, { "content-type": "application/json", "cache-control": "no-store" });
						res.end(JSON.stringify({ ok: false, code: "BAD_ACTION" }));
						return;
					}
					hotkeySeq += 1;
					res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
					res.end(JSON.stringify({ ok: true, seq: hotkeySeq }));
				},
			}),
		`screenshot: ${HOTKEY_EVENT_PATH}`,
	);
	ctx.effect(
		() => () => {
			void releaseWorkers();
		},
		"screenshot: worker cleanup",
	);
}

/**
 * Release the processes this plugin owns: the global-hotkey helper and any
 * recording still running, so unloading the plugin leaves nothing behind.
 */
async function releaseWorkers() {
	for (const record of [...records.values()]) {
		try {
			await runWorker(["-RecordCancelPath", record.path], { timeout: RECORD_FINALIZE_TIMEOUT_MS, label: "record cancel" });
		} catch {
			/* the worker may already be gone during teardown */
		}
	}
	records.clear();
	try {
		await stopHelperProcess(await readHelperPid());
	} catch {
		/* nothing to stop */
	}
}

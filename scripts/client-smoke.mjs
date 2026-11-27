/**
 * Client-side smoke test: loads lib/client.js in a stubbed browser sandbox and
 * proves the module factory, the export surface and apply() registration paths
 * all run without touching a real DOM.
 *
 * Run with `node scripts/client-smoke.mjs`; exits non-zero on failure.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const clientPath = fileURLToPath(new URL("../lib/client.js", import.meta.url));
const code = readFileSync(clientPath, "utf8");

let factory = null;
const element = () => ({
	style: {},
	dataset: {},
	classList: { add() {}, remove() {}, toggle() {} },
	setAttribute() {},
	appendChild() {},
	append() {},
	addEventListener() {},
	removeEventListener() {},
	remove() {},
	getContext: () => null,
	getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }),
});
const sandbox = {
	window: {
		__ModuleLoader__: {
			load: (spec) => {
				if (spec.id !== "dsh-quick-screenshot") throw new Error(`unexpected module id ${spec.id}`);
				factory = spec.factory;
			},
		},
		addEventListener() {},
		removeEventListener() {},
		location: { origin: "http://127.0.0.1:56942" },
		innerWidth: 1280,
		innerHeight: 800,
		devicePixelRatio: 1,
	},
	document: {
		createElement: element,
		head: { appendChild() {} },
		body: { style: {}, appendChild() {}, append() {} },
		addEventListener() {},
		removeEventListener() {},
		querySelector: () => null,
		querySelectorAll: () => [],
		activeElement: null,
	},
	navigator: { clipboard: { write: async () => {}, writeText: async () => {} }, language: "zh-CN" },
	localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
	fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
	setTimeout,
	clearTimeout,
	URL: { createObjectURL: () => "blob:stub", revokeObjectURL() {} },
	Image: class {},
	Blob: class {},
	File: class {},
	HTMLElement: class {},
	HTMLImageElement: class {},
	MutationObserver: class {
		observe() {}
		disconnect() {}
	},
	Event: class {},
	console,
};
sandbox.globalThis = sandbox;
sandbox.window.document = sandbox.document;
sandbox.window.navigator = sandbox.navigator;

const React = {
	createElement: () => null,
	Fragment: "Fragment",
	useRef: () => ({ current: null }),
	useState: (value) => [value, () => {}],
	useEffect: () => {},
	useMemo: (fn) => fn(),
	useCallback: (fn) => fn(),
};
const ReactDOM = { createPortal: (node) => node };

vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: "client.js" });
if (factory === null) throw new Error("the module factory never registered");

const mod = factory((name) => {
	if (name === "react") return React;
	if (name === "react-dom") return ReactDOM;
	throw new Error(`unexpected require(${name})`);
});

const failures = [];
const expect = (condition, message) => {
	if (!condition) failures.push(message);
};

const expectedExports = [
	"ENTRY_ID", "FLOAT_ID", "ENDPOINT", "ScreenshotButton", "FloatingShot", "captureShot",
	"attachInto", "deliver", "copyShot", "fetchWindows", "selectRegion", "afterPickerClosed",
	"CSS", "WindowPicker", "composerTarget", "pasteIntoComposer", "modeOf", "text", "apply", "inject",
	"deliverEdited", "openEditor", "openEditorManually", "openRecordPicker", "runRecordControl", "recordFlow", "openSettings", "pinLast",
	"startLightboxAnnotate", "annotatePreview", "ScreenshotSettingsSection",
];
const names = Object.keys(mod);
for (const name of expectedExports) expect(names.includes(name), `missing export ${name}`);
expect(mod.ENTRY_ID === "screenshot.capture", "ENTRY_ID changed");
expect(Array.isArray(mod.inject) && mod.inject.includes("shortcuts"), "inject is missing the shortcuts service");
expect(mod.text("zh").edTitle && mod.text("en").edTitle, "editor strings are not localised");

/* apply() without a shortcuts service must fall back to the window listener */
const registerSimple = () => {
	const registered = [];
	const effects = [];
	const ctx = {
		effect: (fn, label) => {
			effects.push(label);
			const dispose = fn();
			return typeof dispose === "function" ? dispose : () => {};
		},
		slots: {
			inject: (_name, fn) => fn(),
			register: (descriptor) => {
				registered.push({ name: descriptor.name, id: descriptor.id, order: descriptor.order });
				return () => {};
			},
		},
		conversation: {},
		locale: undefined,
	};
	mod.apply(ctx);
	return { registered, effects };
};
const fallback = registerSimple();
expect(fallback.registered.length === 3, `expected 3 slot registrations, saw ${String(fallback.registered.length)}`);
expect(
	fallback.registered.some((slot) => slot.name === "settings.section" && slot.id === "screenshot"),
	"the settings section is not registered",
);
expect(fallback.effects.some((label) => /key fallback/u.test(label)), "the key fallback effect never ran");
expect(fallback.effects.some((label) => /hotkey poll/u.test(label)), "the global-hotkey poll effect never ran");
expect(
	fallback.effects.some((label) => /lightbox annotate/u.test(label)),
	"the lightbox annotate effect never ran",
);

/* apply() with a shortcuts service must register the three commands */
const commands = [];
mod.apply({
	effect: (fn) => {
		const dispose = fn();
		return typeof dispose === "function" ? dispose : () => {};
	},
	slots: { inject: (_name, fn) => fn(), register: () => () => {} },
	conversation: {},
	locale: undefined,
	shortcuts: {
		register: (command) => {
			commands.push(command);
			return () => {};
		},
	},
});
const ids = commands.map((command) => command.id).sort();
expect(ids.join(",") === "screenshot.capture,screenshot.pinLast,screenshot.record", `unexpected command ids: ${ids.join(",")}`);
const capture = commands.find((command) => command.id === "screenshot.capture");
expect(capture?.defaults?.["desktop:windows"]?.code === "KeyA", "desktop capture binding is not Shift+Alt+A");
expect(capture?.defaults?.["web:windows"]?.code === "KeyS", "web capture binding is not Ctrl+Shift+S");
for (const command of commands) {
	const hit = command.resolve({ modal: null });
	expect(hit?.status === "handled" && typeof hit.run === "function", `${command.id} does not resolve to a runnable handler`);
}

if (failures.length > 0) {
	process.stdout.write(`${failures.map((line) => `FAIL ${line}`).join("\n")}\n`);
	process.exitCode = 1;
} else {
	process.stdout.write(`ok   client-smoke: ${String(expectedExports.length)} exports, 3 slots, ${String(commands.length)} commands\n`);
}

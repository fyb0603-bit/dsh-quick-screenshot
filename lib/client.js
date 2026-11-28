/**
 * `dsh-quick-screenshot` — Client half.
 *
 * A hand-written module-loader bundle (no build step). It adds two controls that
 * share one capture path:
 *
 *   - `shell.overlay` — a **floating camera button** over the whole window, so a
 *     screenshot works on any page, not only where a composer happens to be;
 *   - `conversation.input.left` — the same control in the composer tool row.
 *
 * Where the image goes depends on what is on screen:
 *
 *   - a composer is mounted → its draft takes the PNG through the shipped
 *     `ctx.conversation.createDrafts` + `inputActions.addAttachments` path (the
 *     one paste and drop use), so the next message carries the image;
 *   - no composer is mounted → the PNG goes to the clipboard, ready to paste
 *     into whatever composer the reader navigates to.
 *
 * A click never steals the keyboard, and `Ctrl+Shift+S` is the same action from
 * the keyboard wherever the reader is.
 */
window.__ModuleLoader__.load({
	id: "dsh-quick-screenshot",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		const React = require("react");
		const ReactDOM = require("react-dom");
		const h = React.createElement;

		/** The route owned by this package's Host half. */
		const ENDPOINT = "/api/quick-screenshot";
		/** Composer tool-row entry id. */
		const ENTRY_ID = "screenshot.capture";
		/** Floating frame-wide entry id. */
		const FLOAT_ID = "screenshot.float";
		/** Order inside the composer's left tool row. */
		const ENTRY_ORDER = 6;
		/** Order inside the frame-wide overlay layer. */
		const FLOAT_ORDER = 60;
		/** The composer editor the fallback paste targets. */
		const EDITOR_SELECTOR = '[data-composer-input="true"]';
		/** The composer card an occurrence belongs to. */
		const CARD_SELECTOR = "[data-composer-card]";
		/** Surfaces the chord must never fire from. */
		const BLOCKED_SELECTOR = '[role="dialog"],[aria-modal="true"],iframe,.xterm,[inert]';
		/** Chord handled wherever the floating control is mounted. */
		const SHORTCUT = { code: "KeyS", control: true, shift: true };
		/** How long a result note stays on screen, in milliseconds. */
		const NOTE_MS = 2600;
		/** How long to let a closing picker leave the framebuffer before capture. */
		const PICKER_SETTLE_MS = 90;
		/** Wall-clock bound for one window-list request. */
		const WINDOW_LIST_TIMEOUT_MS = 12000;
		/** Pointer travel that turns a press on the floating control into a drag. */
		const DRAG_THRESHOLD = 4;
		/** Gap kept between the floating control and the viewport edges. */
		const EDGE_GAP = 10;
		/** Diameter of the floating control. */
		const FAB_SIZE = 36;
		/** Gap between the floating camera and its window-picker caret. */
		const FLOAT_CARET_GAP = 8;
		/** Diameter of the floating window-picker caret. */
		const FLOAT_CARET_SIZE = 22;
		/** Total width the floating control occupies. */
		const FLOAT_WIDTH = FAB_SIZE + FLOAT_CARET_GAP + FLOAT_CARET_SIZE;
		/** Where the floating control remembers its position. */
		const FLOAT_POSITION_KEY = "dsh-quick-screenshot.float.position";
		/** Capture targets selected by the click modifier. */
		const MODE_WINDOW = "window";
		const MODE_ACTIVE = "active";
		const MODE_SCREEN = "screen";

		/** Copy for the two shipped UI languages. */
		const TEXT = {
			zh: {
				action: "截图并放入输入框",
				floatAction: "截图",
				hint: "点击：DSH 窗口 · Shift+点击：整个屏幕并框选 · Alt+点击：当前窗口 · ▾：选择窗口",
				floatHint:
					"任意页面可用：有输入框时直接放进草稿，没有输入框时放进剪贴板。\n点击：DSH 窗口 · Shift+点击：整个屏幕并框选 · Alt+点击：当前窗口 · ▾：选择窗口 · 拖动可移动",
				done: "已放入输入框",
				copied: "已复制到剪贴板",
				copiedHint: "到对话页直接粘贴即可",
				copyFailed: "已截图，但无法写入剪贴板",
				copyFailedHint: "请在对话页用输入框里的相机按钮或 Ctrl+Shift+S 重新截取",
				partial: "已截取，但未能放入输入框",
				unsupported: "此平台暂不支持截图",
				failed: "截图失败",
				cropTitle: "框选截图区域",
				cropHint: "拖动框选；Enter 使用选区，Esc 取消",
				cropFull: "使用整张",
				cropUse: "添加选区",
				cropCancel: "取消",
				cropPick: "拖动框选区域，或直接使用整张图片",
				cropSize: "选区",
				cropFailed: "无法读取这张截图",
				windowPicker: "选择窗口",
				windowHint: "截取其他应用时自动最小化 DSH；最小化窗口会临时恢复，截完还原",
				windowLoading: "正在读取窗口…",
				windowEmpty: "没有可截取的窗口",
				windowFailed: "读取窗口失败",
				windowTimeout: "读取窗口超时，请重试",
				windowGone: "目标窗口已关闭，请重新选择",
				windowNotFound: "找不到可截取的目标窗口",
				windowHostOld: "宿主版本过旧，请重启 DSH 后再试",
				windowRefresh: "刷新",
				windowRetry: "重试",
				windowClose: "关闭",
				windowMinimized: "已最小化",
				windowDsh: "DSH",
				windowSize: "尺寸",
			},
			en: {
				action: "Screenshot into the composer",
				floatAction: "Screenshot",
				hint: "Click: the DSH window · Shift+click: whole desktop, then select an area · Alt+click: the active window · ▾: choose a window",
				floatHint:
					"Works on every page: with a composer the shot lands in the draft, without one it goes to the clipboard.\nClick: the DSH window · Shift+click: whole desktop, then select an area · Alt+click: the active window · ▾: choose a window · drag to move",
				done: "Added to the composer",
				copied: "Copied to the clipboard",
				copiedHint: "paste it into the conversation",
				copyFailed: "Captured, but the clipboard refused it",
				copyFailedHint: "take the shot again from the composer button or with Ctrl+Shift+S",
				partial: "Captured, but could not reach the composer",
				unsupported: "Screenshot capture is unavailable on this platform",
				failed: "Screenshot failed",
				cropTitle: "Select a screenshot area",
				cropHint: "Drag to select; Enter uses the selection, Esc cancels",
				cropFull: "Use full image",
				cropUse: "Add selection",
				cropCancel: "Cancel",
				cropPick: "Drag to select an area, or use the full image",
				cropSize: "Selection",
				cropFailed: "This screenshot could not be read",
				windowPicker: "Choose a window",
				windowHint: "DSH is minimized while another app is captured; a minimized target is restored for the shot and minimized again",
				windowLoading: "Reading windows…",
				windowEmpty: "No capturable windows",
				windowFailed: "Could not read the window list",
				windowTimeout: "Reading the window list timed out; try again",
				windowGone: "The selected window closed; choose another one",
				windowNotFound: "No capturable target window was found",
				windowHostOld: "The Host is out of date; restart DSH and try again",
				windowRefresh: "Refresh",
				windowRetry: "Retry",
				windowClose: "Close",
				windowMinimized: "Minimized",
				windowDsh: "DSH",
				windowSize: "Size",
			},
		};

		const CSS = `
.dsh-shot-btn { appearance:none; box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center;
  flex:none; width:26px; height:26px; padding:0; border:1px solid transparent; border-radius:6px;
  background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; font-family:inherit; }
.dsh-shot-btn:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
.dsh-shot-btn:disabled { cursor:progress; }
.dsh-shot-btn[data-phase="busy"] { opacity:.65; }
.dsh-shot-btn[data-phase="done"] { color:var(--dsw-alias-state-success-primary); }
.dsh-shot-btn[data-phase="error"] { color:var(--dsw-alias-state-error-primary); }
.dsh-shot-note { align-self:center; margin-left:6px; font-size:11px; line-height:16px; max-width:13em;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:var(--dsw-alias-label-secondary); }
.dsh-shot-note[data-phase="done"] { color:var(--dsw-alias-state-success-primary); }
.dsh-shot-note[data-phase="error"] { color:var(--dsw-alias-state-error-primary); }
.dsh-shot-spin { animation:dsh-shot-rotate .9s linear infinite; transform-origin:50% 50%; }
@keyframes dsh-shot-rotate { to { transform:rotate(360deg); } }
.dsh-shot-float { position:fixed; z-index:9990; display:flex; align-items:center; gap:8px;
  -webkit-app-region:no-drag; }
.dsh-shot-fab { appearance:none; box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center;
  flex:none; width:36px; height:36px; padding:0; border-radius:50%; cursor:pointer; font-family:inherit;
  color:var(--dsw-alias-label-secondary); background:var(--dsw-specific-input-major, var(--dsw-alias-bg-layer-1));
  border:1px solid var(--dsw-alias-border-l1); box-shadow:var(--dsw-elevation-soft); touch-action:none; }
.dsh-shot-fab:hover:not(:disabled) { color:var(--dsw-alias-label-primary); border-color:var(--dsw-alias-border-l2); }
.dsh-shot-fab:disabled { opacity:.65; cursor:progress; }
.dsh-shot-fab[data-phase="done"] { color:var(--dsw-alias-state-success-primary); }
.dsh-shot-fab[data-phase="error"] { color:var(--dsw-alias-state-error-primary); }
.dsh-shot-fab.dsh-shot-fab-caret { width:22px; height:22px; font-size:10px; padding:0 0 2px; }
.dsh-shot-bubble { position:absolute; right:calc(100% + 8px); top:50%; transform:translateY(-50%);
  max-width:220px; padding:6px 10px; border-radius:8px; font-size:12px; line-height:18px;
  color:var(--dsw-alias-label-secondary); background:var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1, #fff));
  border:1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.12)); box-shadow:var(--dsw-elevation-prominent);
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; pointer-events:none; }
.dsh-shot-bubble[data-phase="done"] { color:var(--dsw-alias-state-success-primary); }
.dsh-shot-bubble[data-phase="error"] { color:var(--dsw-alias-state-error-primary); }
.dsh-shot-crop { position:fixed; inset:0; z-index:10000; display:flex; flex-direction:column;
  background:rgba(7,9,13,.82); backdrop-filter:blur(3px); color:#f4f6fb; font-family:inherit; user-select:none; }
.dsh-shot-crop-bar { display:flex; align-items:center; gap:10px; padding:10px 16px 12px; flex-wrap:wrap;
  flex:none; border-top:1px solid rgba(255,255,255,.12); }
.dsh-shot-crop-title { font-size:13px; font-weight:600; letter-spacing:.01em; }
.dsh-shot-crop-hint { font-size:12px; opacity:.68; }
.dsh-shot-crop-spacer { flex:1 1 12px; }
.dsh-shot-crop-btn { appearance:none; flex:none; border:1px solid rgba(255,255,255,.18);
  background:rgba(255,255,255,.06); color:inherit; font:inherit; font-size:12px; line-height:1;
  padding:8px 12px; border-radius:7px; cursor:pointer; }
.dsh-shot-crop-btn:hover:not(:disabled) { background:rgba(255,255,255,.13); }
.dsh-shot-crop-btn[data-primary="true"] { background:#3b82f6; border-color:transparent; color:#fff; }
.dsh-shot-crop-btn[data-primary="true"]:hover:not(:disabled) { background:#2f6fdd; }
.dsh-shot-crop-btn:disabled { opacity:.42; cursor:not-allowed; }
.dsh-shot-crop-stage { flex:1; min-height:0; display:flex; align-items:center; justify-content:center;
  padding:14px 16px 4px; overflow:hidden; }
.dsh-shot-crop-frame { position:relative; display:inline-block; flex:none; align-self:center;
  width:max-content; height:max-content; line-height:0; cursor:crosshair;
  touch-action:none; box-shadow:0 24px 70px rgba(0,0,0,.6); }
.dsh-shot-crop-frame img { display:block; width:auto; height:auto; max-width:calc(100vw - 48px);
  max-height:calc(100vh - 158px); -webkit-user-drag:none; user-select:none; }
.dsh-shot-crop-sel { position:absolute; display:none; border:1px solid #fff;
  background:rgba(59,130,246,.18); box-shadow:0 0 0 9999px rgba(0,0,0,.44); pointer-events:none; }
.dsh-shot-crop-sel::before, .dsh-shot-crop-sel::after { content:""; position:absolute; width:5px; height:5px;
  border:1px solid #fff; background:#3b82f6; border-radius:1px; }
.dsh-shot-crop-sel::before { left:-3px; top:-3px; }
.dsh-shot-crop-sel::after { right:-3px; bottom:-3px; }
.dsh-shot-crop-foot { display:flex; align-items:center; gap:10px; padding:6px 16px 0;
  font-size:12px; opacity:.78; flex:none; }
.dsh-shot-crop-size { font-variant-numeric:tabular-nums; }
.dsh-shot-caret { appearance:none; box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center;
  flex:none; width:15px; height:26px; padding:0; border:0; border-radius:5px; background:transparent;
  color:var(--dsw-alias-label-secondary); cursor:pointer; font-family:inherit; font-size:9px; }
.dsh-shot-caret:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
.dsh-shot-caret:disabled { opacity:.5; cursor:progress; }
.dsh-shot-picker { position:fixed; z-index:10001; box-sizing:border-box; width:320px; max-width:calc(100vw - 16px);
  max-height:min(430px, 78vh); display:flex; flex-direction:column; overflow:hidden; border-radius:10px;
  background:var(--dsw-specific-menu, var(--dsw-alias-bg-layer-1, #ffffff)); color:var(--dsw-alias-label-primary, #1d2433);
  border:1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.12));
  box-shadow:var(--dsw-elevation-prominent, 0 16px 48px rgba(0,0,0,.22)); }
.dsh-shot-picker-head { display:flex; align-items:center; gap:8px; padding:9px 10px;
  border-bottom:1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.1)); font-size:12px; flex:none; }
.dsh-shot-picker-title { flex:1; font-weight:600; }
.dsh-shot-picker-count { flex:none; padding:1px 6px; border-radius:999px; font-size:10px; line-height:15px;
  font-variant-numeric:tabular-nums; background:rgba(127,127,127,.16); opacity:.8; }
.dsh-shot-picker-act { appearance:none; box-sizing:border-box; border:0; background:transparent; color:var(--dsw-alias-label-secondary);
  cursor:pointer; font:inherit; font-size:11px; padding:3px 5px; border-radius:4px; }
.dsh-shot-picker-act:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.14)); color:var(--dsw-alias-label-primary); }
.dsh-shot-picker-act:disabled { opacity:.45; cursor:default; }
.dsh-shot-picker-list { overflow:auto; padding:4px; min-height:0; }
.dsh-shot-picker-row { box-sizing:border-box; display:flex; flex-direction:column; gap:2px; width:100%; text-align:left;
  padding:8px 9px; border:0; border-radius:7px; background:transparent; color:inherit; cursor:pointer; font:inherit; }
.dsh-shot-picker-row:hover, .dsh-shot-picker-row:focus-visible { background:var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.14)); outline:none; }
.dsh-shot-picker-row:focus-visible { box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2, rgba(59,130,246,.65)); }
.dsh-shot-picker-row-title { font-size:12px; line-height:17px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-shot-picker-row-meta { display:flex; gap:8px; font-size:10px; line-height:14px; opacity:.62;
  overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-shot-picker-badge { flex:none; padding:0 4px; border-radius:4px; background:rgba(127,127,127,.16); }
.dsh-shot-picker-note { padding:14px 12px; font-size:12px; opacity:.7; white-space:normal; overflow-wrap:anywhere; }
.dsh-shot-picker-error { color:var(--dsw-alias-state-error-primary); }
.dsh-shot-picker-retry { margin-left:8px; }
`;

		/* ---- _c1.js ---- */
		/* ------------------------------------------------------------------ *
		 * Screenshot editor: region selection + annotation + actions.
		 *
		 * One overlay owns the whole flow after a capture: the frozen frame is
		 * shown at fit-to-viewport scale, a drag creates the region (with DSH
		 * style 8 handles, size readout and window snapping), then
		 * the annotation toolbar turns the region into an annotated PNG.
		 * ------------------------------------------------------------------ */

		/** Tools offered by the editor toolbar, in visual order. */
		const TOOLS = ["arrow", "pen"];
		/** The two tools are always drawn in this one colour and weight. */
		const STATE_COLOR = "#FF3B30";
		const STATE_SIZE = 4;
		/** Cursor hit radius, in display pixels, for selection handles. */
		const HANDLE_R = 7;
		/** How far a drag must travel before it counts as a new region. */
		const MIN_REGION = 6;
		/** Window snapping tolerance, in display pixels. */
		const SNAP_PX = 8;

		/** POST one JSON action to the Host half and decode its result. */
		async function postAction(body, copy) {
			const response = await fetch(ENDPOINT, {
				method: "POST",
				headers: { "content-type": "application/json", accept: "application/json" },
				body: JSON.stringify(body),
				cache: "no-store",
			});
			let payload = null;
			try {
				payload = await response.json();
			} catch {
				payload = null;
			}
			if (response.ok !== true || payload === null || payload.ok !== true) {
				const detail = payload !== null && typeof payload.error === "string" && payload.error !== "" ? payload.error : `HTTP ${String(response.status)}`;
				const code = payload !== null && typeof payload.code === "string" ? payload.code : "";
				throw Object.assign(new Error(detail), { code });
			}
			return payload;
		}

		/** Read a Blob as a base64 data URL. */
		function readDataUrl(blob) {
			return new Promise((resolve, reject) => {
				const reader = new FileReader();
				reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
				reader.onerror = () => reject(reader.error ?? new Error("read failed"));
				reader.readAsDataURL(blob);
			});
		}

		/** Stage one client-side PNG on the Host so path-based actions can use it. */
		async function uploadPng(blob) {
			const dataUrl = await readDataUrl(blob);
			return postAction({ action: "upload", dataUrl });
		}

		/** Load one Blob into an HTMLImageElement. */
		function loadImage(blob) {
			return new Promise((resolve, reject) => {
				const url = URL.createObjectURL(blob);
				const image = new Image();
				image.onload = () => resolve({ image, url });
				image.onerror = () => {
					URL.revokeObjectURL(url);
					reject(new Error("image decode failed"));
				};
				image.src = url;
			});
		}

		/** Turn a canvas into a PNG File with the plugin's file-name convention. */
		function canvasToFile(canvas) {
			return new Promise((resolve, reject) => {
				canvas.toBlob((blob) => {
					if (blob === null) {
						reject(new Error("canvas encode failed"));
						return;
					}
					resolve(new File([blob], fileName(), { type: "image/png" }));
				}, "image/png");
			});
		}

		/* ---- _c1a.js ---- */
		/* ---- Editor copy, merged into both languages after TEXT ---- */
		const EDITOR_TEXT = {
			zh: {
				edTitle: "截图编辑",
				edHint: "拖动框选；点工具标注；Enter 完成，Esc 取消",
				edDone: "完成",
				edCancel: "取消",
				edCopy: "复制",
				edSave: "保存",
				edPin: "钉在屏幕上",
				edOcr: "提取文字",
				edOcrDone: "文字已复制到剪贴板",
				edOcrEmpty: "没有识别到文字",
				edOcrFailed: "文字识别失败",
				edSaved: "已保存",
				edSaveDir: "保存目录",
				edPinned: "已钉在屏幕上",
				edPinFailed: "钉图失败",
				edCopied: "已复制到剪贴板",
				edCopyFailed: "复制失败",
				edSaveFailed: "保存失败",
				edCancelled: "已取消保存",
				edFull: "整屏",
				edUndo: "撤销",
				edRedo: "重做",
				edSize: "粗细",
				edToolArrow: "箭头",
				edToolRect: "矩形",
				edToolEllipse: "椭圆",
				edToolPen: "画笔",
				edToolMarker: "荧光笔",
				edToolText: "文字",
				edToolStep: "序号",
				edToolMosaic: "马赛克",
				edTextPrompt: "输入文字后回车",
				edNoRegion: "先框选一个区域",
				edRecordTitle: "录制屏幕区域",
				edRecordHint: "拖动框选录制范围；Enter 开始录制，Esc 取消",
				edRecordStart: "开始录制",
				edRecordStop: "停止",
				edRecordFormat: "录制格式",
				edRecordSaved: "录制已保存",
				edRecordFailed: "录制失败",
				edRecordElapsed: "已录制",
				edSettings: "截图设置",
				edEdit: "标注编辑",
				edSettingsSave: "保存设置",
				edSettingsSaved: "设置已保存",
				edSettingsFailed: "设置保存失败",
				edSettingsClose: "关闭",
				edDefaultMode: "默认截图方式",
				edModeRegion: "框选区域",
				edModeWindow: "指定窗口",
				edModeActive: "当前活动窗口",
				edModeScreen: "整个屏幕",
				edHideDsh: "截图时自动最小化 DSH",
				edDelay: "延时截图（毫秒）",
				edFormat: "保存格式",
				edCopyAfterSave: "保存后复制到剪贴板",
				edNamePattern: "文件名模板",
				edSnap: "自动吸附窗口边缘",
				edColor: "标注颜色",
				edStroke: "标注粗细",
				edHotkey: "全局快捷键",
				edHotkeyKey: "启用全局快捷键",
				edHotkeyHint: "形如 Shift+Alt+S；需要常驻小助手，占用一个隐藏进程",
				edPinLast: "钉住上一张截图",
				edNoLast: "还没有可钉住的截图",
				edRecord: "录制",
			},
			en: {
				edTitle: "Edit screenshot",
				edHint: "Drag to select; pick a tool to annotate; Enter accepts, Esc cancels",
				edDone: "Done",
				edCancel: "Cancel",
				edCopy: "Copy",
				edSave: "Save",
				edPin: "Pin on screen",
				edOcr: "Extract text",
				edOcrDone: "Text copied to the clipboard",
				edOcrEmpty: "No text was recognised",
				edOcrFailed: "Text extraction failed",
				edSaved: "Saved",
				edSaveDir: "Save folder",
				edPinned: "Pinned on screen",
				edPinFailed: "Pinning failed",
				edCopied: "Copied to the clipboard",
				edCopyFailed: "Copy failed",
				edSaveFailed: "Save failed",
				edCancelled: "Save cancelled",
				edFull: "Full image",
				edUndo: "Undo",
				edRedo: "Redo",
				edSize: "Width",
				edToolArrow: "Arrow",
				edToolRect: "Rectangle",
				edToolEllipse: "Ellipse",
				edToolPen: "Pen",
				edToolMarker: "Highlighter",
				edToolText: "Text",
				edToolStep: "Number",
				edToolMosaic: "Mosaic",
				edTextPrompt: "Type the label and press Enter",
				edNoRegion: "Select an area first",
				edRecordTitle: "Record a screen area",
				edRecordHint: "Drag the capture range; Enter starts recording, Esc cancels",
				edRecordStart: "Start recording",
				edRecordStop: "Stop",
				edRecordFormat: "Record format",
				edRecordSaved: "Recording saved",
				edRecordFailed: "Recording failed",
				edRecordElapsed: "elapsed",
				edSettings: "Screenshot settings",
				edEdit: "Annotate",
				edSettingsSave: "Save settings",
				edSettingsSaved: "Settings saved",
				edSettingsFailed: "Could not save the settings",
				edSettingsClose: "Close",
				edDefaultMode: "Default capture mode",
				edModeRegion: "Select an area",
				edModeWindow: "Choose a window",
				edModeActive: "Active window",
				edModeScreen: "Whole desktop",
				edHideDsh: "Minimize DSH while capturing",
				edDelay: "Delay before capture (ms)",
				edFormat: "Save format",
				edCopyAfterSave: "Copy to the clipboard after saving",
				edNamePattern: "File name pattern",
				edSnap: "Snap to window edges",
				edColor: "Annotation colour",
				edStroke: "Annotation width",
				edHotkey: "Global hotkey",
				edHotkeyKey: "Enable the global hotkey",
				edHotkeyHint: "For example Shift+Alt+S; runs a hidden helper process",
				edPinLast: "Pin the last screenshot",
				edNoLast: "No screenshot to pin yet",
				edRecord: "Record",
			},
		};
		Object.assign(TEXT.zh, EDITOR_TEXT.zh);
		Object.assign(TEXT.en, EDITOR_TEXT.en);

		/** Editor styles, appended to the shipped stylesheet. */
		const EDITOR_CSS = `
.dsh-shot-ed { position:fixed; inset:0; z-index:2147483000; display:flex; flex-direction:column;
  background:rgba(10,12,17,.88); backdrop-filter:blur(4px); color:#f4f6fb; font-family:inherit; user-select:none; }
.dsh-shot-ed-bar { position:relative; flex:none; display:flex; align-items:center; gap:10px; padding:0 20px;
  height:48px; background:rgba(16,19,26,.92); border-bottom:1px solid rgba(255,255,255,.08); }
.dsh-shot-ed-title { font-size:13px; font-weight:600; letter-spacing:.2px; }
.dsh-shot-ed-hint { font-size:12px; opacity:.55; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.dsh-shot-ed-gap { flex:1 1 10px; }
.dsh-shot-ed-btn { appearance:none; flex:none; border:1px solid rgba(255,255,255,.14); background:rgba(255,255,255,.07);
  color:inherit; font:inherit; font-size:12px; font-weight:500; line-height:1; padding:0 14px; height:30px;
  border-radius:8px; cursor:pointer; transition:background .15s ease, border-color .15s ease, transform .06s ease; }
.dsh-shot-ed-btn:hover:not(:disabled) { background:rgba(255,255,255,.14); }
.dsh-shot-ed-btn:active:not(:disabled) { transform:scale(.97); }
.dsh-shot-ed-btn[data-primary="true"] { background:#4f7dff; border-color:transparent; color:#fff;
  box-shadow:0 2px 10px rgba(79,125,255,.35); }
.dsh-shot-ed-btn[data-primary="true"]:hover:not(:disabled) { background:#3f6cf0; }
.dsh-shot-ed-btn:disabled { opacity:.38; cursor:not-allowed; }
.dsh-shot-ed-btn[data-on="true"] { border-color:rgba(255,255,255,.4); color:#fff; background:rgba(255,255,255,.16); }
.dsh-shot-ed-stage { position:relative; flex:1; min-height:0; display:flex; align-items:center; justify-content:center;
  padding:24px 32px; overflow:hidden; }
.dsh-shot-ed-frame { position:relative; display:inline-block; flex:none; align-self:center; width:max-content;
  height:max-content; line-height:0; cursor:crosshair; touch-action:none;
  border-radius:10px; overflow:hidden; box-shadow:0 32px 90px rgba(0,0,0,.65), 0 0 0 1px rgba(255,255,255,.1); }
.dsh-shot-ed-frame img { display:block; width:auto; height:auto; max-width:calc(100vw - 64px);
  max-height:calc(100vh - 140px); -webkit-user-drag:none; user-select:none; }
.dsh-shot-ed-sel { position:absolute; display:none; box-sizing:border-box; border:1.5px solid #5b9dff;
  background:transparent; box-shadow:0 0 0 9999px rgba(0,0,0,.5); cursor:move; }
.dsh-shot-ed-sel[data-drawing="true"] { cursor:crosshair; }
.dsh-shot-ed-canvas { position:absolute; left:0; top:0; pointer-events:none; }
.dsh-shot-ed-handle { position:absolute; width:10px; height:10px; margin:-5px 0 0 -5px; box-sizing:border-box;
  border:1.5px solid #5b9dff; background:#fff; border-radius:3px; box-shadow:0 1px 4px rgba(0,0,0,.5); }
.dsh-shot-ed-handle[data-h="nw"] { left:0; top:0; cursor:nwse-resize; }
.dsh-shot-ed-handle[data-h="n"] { left:50%; top:0; cursor:ns-resize; }
.dsh-shot-ed-handle[data-h="ne"] { left:100%; top:0; cursor:nesw-resize; }
.dsh-shot-ed-handle[data-h="e"] { left:100%; top:50%; cursor:ew-resize; }
.dsh-shot-ed-handle[data-h="se"] { left:100%; top:100%; cursor:nwse-resize; }
.dsh-shot-ed-handle[data-h="s"] { left:50%; top:100%; cursor:ns-resize; }
.dsh-shot-ed-handle[data-h="sw"] { left:0; top:100%; cursor:nesw-resize; }
.dsh-shot-ed-handle[data-h="w"] { left:0; top:50%; cursor:ew-resize; }
.dsh-shot-ed-tip { position:fixed; z-index:2147483002; padding:3px 8px; border-radius:5px; font-size:11px;
  font-variant-numeric:tabular-nums; font-weight:500; color:#fff; background:rgba(10,12,17,.85);
  border:1px solid rgba(255,255,255,.16); pointer-events:none; }
.dsh-shot-ed-tools { position:relative; flex:none; display:flex; align-items:center; gap:10px; padding:0 20px;
  height:56px; border-top:1px solid rgba(255,255,255,.08); background:rgba(16,19,26,.96); }
.dsh-shot-ed-tools .dsh-shot-ed-gap { flex:1 1 24px; }
.dsh-shot-ed-tool { appearance:none; flex:none; min-width:84px; height:36px; padding:0 14px; display:inline-flex;
  align-items:center; justify-content:center; gap:7px; border:1px solid transparent; border-radius:9px;
  background:rgba(255,255,255,.06); color:#e7ecf6; cursor:pointer; font:inherit; font-size:13px; font-weight:500;
  transition:background .15s ease, border-color .15s ease, color .15s ease; }
.dsh-shot-ed-tool:hover { background:rgba(255,255,255,.14); }
.dsh-shot-ed-tool[data-on="true"] { background:rgba(91,157,255,.22); border-color:#5b9dff; color:#fff;
  box-shadow:inset 0 0 0 1px rgba(91,157,255,.35); }
.dsh-shot-ed-sep { flex:none; width:1px; height:22px; background:rgba(255,255,255,.14); margin:0 6px; }
.dsh-shot-ed-tools .dsh-shot-ed-btn { height:34px; padding:0 18px; border-radius:9px; font-size:13px; }
.dsh-shot-ed-tools .dsh-shot-ed-toggle { height:32px; padding:0 12px; }
.dsh-shot-ed-input { position:fixed; z-index:2147483003; box-sizing:border-box; min-width:110px; padding:5px 9px;
  border:1px solid #5b9dff; border-radius:7px; background:rgba(12,15,21,.9); color:#fff; font:inherit; font-size:13px;
  outline:none; box-shadow:0 6px 18px rgba(0,0,0,.45); }
.dsh-shot-ed-toggle { appearance:none; display:inline-flex; align-items:center; height:30px; padding:0 12px;
  border:1px solid rgba(255,255,255,.14); border-radius:8px; background:rgba(255,255,255,.05); color:inherit;
  font:inherit; font-size:12px; font-weight:500; cursor:pointer; transition:background .15s ease; }
.dsh-shot-ed-toggle:hover:not(:disabled) { background:rgba(255,255,255,.13); }
.dsh-shot-ed-toggle:disabled { opacity:.38; cursor:not-allowed; }
.dsh-shot-ed-panel { position:fixed; z-index:2147483005; width:380px; max-width:calc(100vw - 24px);
  max-height:min(560px, 82vh); overflow:auto; box-sizing:border-box; padding:16px 18px 18px; border-radius:14px;
  background:var(--dsw-specific-menu, #1c2027); color:var(--dsw-alias-label-primary, #e9eef7);
  border:1px solid rgba(127,127,127,.3); box-shadow:0 24px 64px rgba(0,0,0,.5); font-size:12px; }
.dsh-shot-ed-panel-head { display:flex; align-items:center; gap:8px; margin-bottom:12px; font-size:13px; font-weight:600; }
.dsh-shot-ed-row { display:flex; align-items:center; gap:10px; padding:7px 0; border-bottom:1px solid rgba(127,127,127,.12); }
.dsh-shot-ed-row:last-of-type { border-bottom:0; }
.dsh-shot-ed-row > label { flex:none; width:120px; opacity:.75; }
.dsh-shot-ed-row select, .dsh-shot-ed-row input[type="text"], .dsh-shot-ed-row input[type="number"] {
  flex:1; min-width:0; box-sizing:border-box; height:30px; padding:0 9px; border-radius:8px; font:inherit; font-size:12px;
  color:inherit; background:rgba(127,127,127,.14); border:1px solid rgba(127,127,127,.28); }
.dsh-shot-ed-foot { display:flex; align-items:center; gap:8px; margin-top:14px; }
.dsh-shot-ed-note { flex:1; font-size:11px; opacity:.7; }
.dsh-shot-ed-rec { position:fixed; z-index:2147483006; left:50%; top:16px; transform:translateX(-50%);
  display:flex; align-items:center; gap:10px; padding:9px 14px; border-radius:999px; color:#fff;
  background:rgba(16,19,26,.95); border:1px solid rgba(255,255,255,.16); box-shadow:0 12px 34px rgba(0,0,0,.5);
  font-size:12px; font-variant-numeric:tabular-nums; }
.dsh-shot-ed-dot { width:9px; height:9px; border-radius:50%; background:#ff5252; animation:dsh-shot-blink 1.1s ease-in-out infinite; }
@keyframes dsh-shot-blink { 50% { opacity:.25; } }
`;

		/* ---- _c2.js ---- */
		/* ---- Geometry helpers ---------------------------------------------- */

		/** Intersect two integer rects; null when empty. */
		function intersectRect(a, b) {
			const x = Math.max(a.x, b.x);
			const y = Math.max(a.y, b.y);
			const right = Math.min(a.x + a.w, b.x + b.w);
			const bottom = Math.min(a.y + a.h, b.y + b.h);
			if (right - x < 1 || bottom - y < 1) return null;
			return { x, y, w: right - x, h: bottom - y };
		}

		/** Clamp one rect into a bounding box. */
		function clampRect(rect, width, height) {
			const x = clampNumber(Math.round(rect.x), 0, Math.max(0, width - 1));
			const y = clampNumber(Math.round(rect.y), 0, Math.max(0, height - 1));
			return {
				x,
				y,
				w: clampNumber(Math.round(rect.w), 1, width - x),
				h: clampNumber(Math.round(rect.h), 1, height - y),
			};
		}

		/** The handle under a frame-local point, or null. */
		function handleAt(rect, x, y) {
			const near = (value, target) => Math.abs(value - target) <= HANDLE_R;
			const horizontal = near(x, rect.x) ? "w" : near(x, rect.x + rect.w) ? "e" : "";
			const vertical = near(y, rect.y) ? "n" : near(y, rect.y + rect.h) ? "s" : "";
			if (horizontal !== "" && vertical !== "") return vertical + horizontal;
			return null;
		}

		/** Resize one rect by dragging `handle` to (x, y). */
		function resizeRect(rect, handle, x, y) {
			let left = rect.x;
			let top = rect.y;
			let right = rect.x + rect.w;
			let bottom = rect.y + rect.h;
			if (handle.includes("w")) left = x;
			if (handle.includes("e")) right = x;
			if (handle.includes("n")) top = y;
			if (handle.includes("s")) bottom = y;
			if (right - left < MIN_REGION) {
				if (handle.includes("w")) left = right - MIN_REGION;
				else right = left + MIN_REGION;
			}
			if (bottom - top < MIN_REGION) {
				if (handle.includes("n")) top = bottom - MIN_REGION;
				else bottom = top + MIN_REGION;
			}
			return { x: left, y: top, w: right - left, h: bottom - top };
		}

		/**
		 * Snap one frame-local rect to a window edge inside it.
		 * @param rect - the candidate rect in display pixels.
		 * @param windows - window rects already converted to display pixels.
		 * @returns the snapped rect.
		 */
		function snapRect(rect, windows) {
			let best = null;
			let bestScore = SNAP_PX + 1;
			for (const win of windows) {
				const score = Math.min(
					Math.abs(win.x - rect.x),
					Math.abs(win.y - rect.y),
					Math.abs(win.x + win.w - (rect.x + rect.w)),
					Math.abs(win.y + win.h - (rect.y + rect.h)),
				);
				if (score < bestScore) {
					bestScore = score;
					best = win;
				}
			}
			if (best === null) return rect;
			const snapped = { ...rect };
			if (Math.abs(best.x - rect.x) === bestScore) {
				snapped.w += snapped.x - best.x;
				snapped.x = best.x;
			}
			if (Math.abs(best.y - rect.y) === bestScore) {
				snapped.h += snapped.y - best.y;
				snapped.y = best.y;
			}
			if (Math.abs(best.x + best.w - (rect.x + rect.w)) === bestScore) snapped.w = best.x + best.w - snapped.x;
			if (Math.abs(best.y + best.h - (rect.y + rect.h)) === bestScore) snapped.h = best.y + best.h - snapped.y;
			return snapped;
		}

		/* ---- Annotation painting ------------------------------------------- */

		/**
		 * Paint one annotation op onto a canvas context.
		 *
		 * Ops carry display-pixel geometry relative to the selection origin; the
		 * caller scales the context so output lands in region pixels. `base` is
		 * the region crop at natural resolution, so mosaic needs `baseScale` to
		 * map its source rectangle.
		 */
		function paintOp(context, op, base, baseScale) {
			const size = op.size;
			context.save();
			context.strokeStyle = op.color;
			context.fillStyle = op.color;
			context.lineWidth = size;
			context.lineCap = "round";
			context.lineJoin = "round";
			if (op.tool === "arrow") {
				const dx = op.x2 - op.x1;
				const dy = op.y2 - op.y1;
				const length = Math.hypot(dx, dy);
				if (length > 1) {
					const head = Math.min(Math.max(size * 3.4, 9), length * 0.6);
					const angle = Math.atan2(dy, dx);
					context.beginPath();
					context.moveTo(op.x1, op.y1);
					context.lineTo(op.x2, op.y2);
					context.stroke();
					context.beginPath();
					context.moveTo(op.x2, op.y2);
					context.lineTo(op.x2 - head * Math.cos(angle - 0.42), op.y2 - head * Math.sin(angle - 0.42));
					context.lineTo(op.x2 - head * Math.cos(angle + 0.42), op.y2 - head * Math.sin(angle + 0.42));
					context.closePath();
					context.fill();
				}
			} else if (op.tool === "rect" || op.tool === "ellipse") {
				const x = Math.min(op.x1, op.x2);
				const y = Math.min(op.y1, op.y2);
				const w = Math.abs(op.x2 - op.x1);
				const h = Math.abs(op.y2 - op.y1);
				context.beginPath();
				if (op.tool === "rect") context.rect(x, y, w, h);
				else context.ellipse(x + w / 2, y + h / 2, Math.max(w / 2, 0.5), Math.max(h / 2, 0.5), 0, 0, Math.PI * 2);
				context.stroke();
			} else if (op.tool === "pen") {
				const points = op.points;
				if (points.length === 1) {
					context.beginPath();
					context.arc(points[0].x, points[0].y, size / 2, 0, Math.PI * 2);
					context.fill();
				} else {
					context.beginPath();
					context.moveTo(points[0].x, points[0].y);
					for (let index = 1; index < points.length; index += 1) context.lineTo(points[index].x, points[index].y);
					context.stroke();
				}
			} else if (op.tool === "marker") {
				context.globalAlpha = 0.34;
				context.lineWidth = size * 3.4;
				const points = op.points;
				if (points.length > 1) {
					context.beginPath();
					context.moveTo(points[0].x, points[0].y);
					for (let index = 1; index < points.length; index += 1) context.lineTo(points[index].x, points[index].y);
					context.stroke();
				}
			} else if (op.tool === "mosaic") {
				const x = Math.min(op.x1, op.x2);
				const y = Math.min(op.y1, op.y2);
				const w = Math.abs(op.x2 - op.x1);
				const h = Math.abs(op.y2 - op.y1);
				const block = Math.max(4, Math.round(size * 2));
				if (base !== undefined && base !== null && w >= block && h >= block) {
					const ratio = typeof baseScale === "number" && baseScale > 0 ? baseScale : 1;
					const small = Math.max(1, Math.round(w / block));
					const tiny = Math.max(1, Math.round(h / block));
					const buffer = document.createElement("canvas");
					buffer.width = small;
					buffer.height = tiny;
					const bufferContext = buffer.getContext("2d");
					if (bufferContext !== null) {
						bufferContext.drawImage(base, x * ratio, y * ratio, w * ratio, h * ratio, 0, 0, small, tiny);
						context.imageSmoothingEnabled = false;
						context.drawImage(buffer, 0, 0, small, tiny, x, y, w, h);
					}
				} else {
					context.globalAlpha = 0.5;
					context.fillRect(x, y, w, h);
				}
			} else if (op.tool === "step") {
				const radius = Math.max(9, size * 3.2);
				context.beginPath();
				context.arc(op.x, op.y, radius, 0, Math.PI * 2);
				context.fill();
				context.fillStyle = "#ffffff";
				context.font = `600 ${String(Math.round(radius * 1.15))}px system-ui, sans-serif`;
				context.textAlign = "center";
				context.textBaseline = "middle";
				context.fillText(String(op.index), op.x, op.y + 0.5);
			} else if (op.tool === "text") {
				const font = `600 ${String(Math.round(size * 4.5))}px system-ui, sans-serif`;
				context.font = font;
				context.textAlign = "left";
				context.textBaseline = "top";
				context.lineWidth = Math.max(2, size / 1.6);
				context.strokeStyle = "rgba(0,0,0,.55)";
				context.strokeText(op.text, op.x, op.y);
				context.fillStyle = op.color;
				context.fillText(op.text, op.x, op.y);
			}
			context.restore();
		}

		/** Repaint every op onto one context at `scale`. */
		function paintOps(context, ops, scale, base) {
			context.clearRect(0, 0, context.canvas.width, context.canvas.height);
			context.save();
			context.scale(scale, scale);
			for (const op of ops) paintOp(context, op, base);
			context.restore();
		}

		/* ---- _c3.js ---- */
		/**
		 * Open the full editor for one captured PNG.
		 *
		 * The overlay freezes the frame, lets the reader pick a region with eight
		 * handles and window snapping, then annotate it,
		 * then hand the composited PNG to one action: composer/clipboard, copy,
		 * save, pin or OCR.
		 *
		 * @param file - the PNG returned by the Host.
		 * @param meta - Host capture metadata (sizes, window rects).
		 * @param copy - active language's copy.
		 * @param settings - the persisted settings, for colours and snapping.
		 * @returns {file,width,height,act} or null when cancelled.
		 */
		function openEditor(file, meta, copy, settings) {
			return new Promise((resolve) => {
				if (typeof document === "undefined") {
					resolve(null);
					return;
				}
				const state = {
					selection: null,
					tool: "select",
					color: STATE_COLOR,
					size: STATE_SIZE,
					ops: [],
					redo: [],
					step: 0,
					settled: false,
					drag: null,
					pointer: null,
				};
				let naturalWidth = typeof meta?.width === "number" && meta.width > 0 ? meta.width : 0;
				let naturalHeight = typeof meta?.height === "number" && meta.height > 0 ? meta.height : 0;
				const url = URL.createObjectURL(file);
				const previousOverflow = document.body.style.overflow;

				const overlay = document.createElement("div");
				overlay.className = "dsh-shot-ed";
				overlay.setAttribute("role", "dialog");
				overlay.setAttribute("aria-modal", "true");
				overlay.setAttribute("aria-label", copy.edTitle);
				/* keep the region pointer handlers off the chrome */

				const bar = document.createElement("div");
				bar.className = "dsh-shot-ed-bar";
				const title = document.createElement("span");
				title.className = "dsh-shot-ed-title";
				title.textContent = copy.edTitle;
				const gap = document.createElement("span");
				gap.className = "dsh-shot-ed-gap";
				const hint = document.createElement("span");
				hint.className = "dsh-shot-ed-hint";
				hint.textContent = copy.edHint;
				bar.append(title, gap, hint);

				const stage = document.createElement("div");
				stage.className = "dsh-shot-ed-stage";
				const frame = document.createElement("div");
				frame.className = "dsh-shot-ed-frame";
				const image = document.createElement("img");
				image.alt = "";
				image.draggable = false;
				const selectionBox = document.createElement("div");
				selectionBox.className = "dsh-shot-ed-sel";
				const annotate = document.createElement("canvas");
				annotate.className = "dsh-shot-ed-canvas";
				frame.append(image, selectionBox, annotate);
				stage.append(frame);

				const tools = document.createElement("div");
				tools.className = "dsh-shot-ed-tools";

				const tip = document.createElement("div");
				tip.className = "dsh-shot-ed-tip";
				tip.style.display = "none";
				overlay.append(bar, stage, tools);
				document.body.append(overlay, tip);
				document.body.style.overflow = "hidden";

				const makeBarButton = (label, primary, onClick) => {
					const button = document.createElement("button");
					button.type = "button";
					button.className = "dsh-shot-ed-btn";
					if (primary) button.dataset.primary = "true";
					button.textContent = label;
					button.addEventListener("click", onClick);
					return button;
				};

				const regionNatural = () => {
					if (state.selection === null) return null;
					const scale = displayScale();
					const x = clampNumber(Math.round(state.selection.x * scale), 0, Math.max(0, naturalWidth - 1));
					const y = clampNumber(Math.round(state.selection.y * scale), 0, Math.max(0, naturalHeight - 1));
					const w = clampNumber(Math.round(state.selection.w * scale), 1, naturalWidth - x);
					const h = clampNumber(Math.round(state.selection.h * scale), 1, naturalHeight - y);
					if (w < 1 || h < 1) return null;
					return { x, y, w, h };
				};

				const displayScale = () => {
					const box = frame.getBoundingClientRect();
					if (box.width <= 0 || naturalWidth <= 0) return 1;
					return naturalWidth / box.width;
				};

				/* the crop of the source the annotations sit on */
				let regionBase = null;
				let regionKey = "";
				const baseFor = () => {
					const region = regionNatural();
					if (region === null) return null;
					const key = `${String(region.x)},${String(region.y)},${String(region.w)},${String(region.h)}`;
					if (regionKey === key && regionBase !== null) return regionBase;
					const canvas = document.createElement("canvas");
					canvas.width = region.w;
					canvas.height = region.h;
					const context = canvas.getContext("2d");
					if (context === null) return null;
					context.drawImage(image, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);
					regionBase = canvas;
					regionKey = key;
					return canvas;
				};

		/* ---- _c4.js ---- */
				/* Ops are stored in frame display pixels. Both the live canvas and the
				 * composite scale their context by `scale`, so mapping is a pure
				 * translation — stroke widths then grow with output resolution
				 * instead of shrinking with the viewport. */
				const mapOp = (op, originX, originY) => {
					const mapped = { ...op };
					const mx = (value) => value - originX;
					const my = (value) => value - originY;
					if (op.tool === "pen" || op.tool === "marker") {
						mapped.points = op.points.map((point) => ({ x: mx(point.x), y: my(point.y) }));
					} else if (op.tool === "step" || op.tool === "text") {
						mapped.x = mx(op.x);
						mapped.y = my(op.y);
					} else {
						mapped.x1 = mx(op.x1);
						mapped.y1 = my(op.y1);
						mapped.x2 = mx(op.x2);
						mapped.y2 = my(op.y2);
					}
					return mapped;
				};

				const repaint = () => {
					const region = regionNatural();
					if (region === null) return;
					const context = annotate.getContext("2d");
					if (context === null) return;
					const scale = region.w / state.selection.w;
					const originX = state.selection.x;
					const originY = state.selection.y;
					context.clearRect(0, 0, annotate.width, annotate.height);
					context.save();
					context.scale(scale, scale);
					const base = baseFor();
					for (const op of state.ops) paintOp(context, mapOp(op, originX, originY), base, scale);
					context.restore();
				};

				const renderSelection = () => {
					if (state.selection === null) {
						selectionBox.style.display = "none";
						annotate.style.display = "none";
						regionBase = null;
						regionKey = "";
						refreshActions();
						return;
					}
					selectionBox.style.display = "block";
					selectionBox.style.left = `${String(state.selection.x)}px`;
					selectionBox.style.top = `${String(state.selection.y)}px`;
					selectionBox.style.width = `${String(state.selection.w)}px`;
					selectionBox.style.height = `${String(state.selection.h)}px`;
					const region = regionNatural();
					if (region !== null) {
						annotate.style.display = "block";
						annotate.style.left = `${String(state.selection.x)}px`;
						annotate.style.top = `${String(state.selection.y)}px`;
						annotate.style.width = `${String(state.selection.w)}px`;
						annotate.style.height = `${String(state.selection.h)}px`;
						annotate.width = region.w;
						annotate.height = region.h;
						repaint();
					}
					refreshActions();
				};

		/* ---- _c5.js ---- */
				/* ---- Eight resize handles ------------------------------------- */

				const HANDLE_DIRECTIONS = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
				const handles = new Map();
				for (const direction of HANDLE_DIRECTIONS) {
					const handle = document.createElement("div");
					handle.className = "dsh-shot-ed-handle";
					handle.dataset.h = direction;
					selectionBox.append(handle);
					handles.set(direction, handle);
				}

				/* ---- Pointer geometry ----------------------------------------- */

				const localPoint = (event) => {
					const box = frame.getBoundingClientRect();
					return {
						x: clampNumber(event.clientX - box.left, 0, box.width),
						y: clampNumber(event.clientY - box.top, 0, box.height),
						width: box.width,
						height: box.height,
					};
				};

				const insideSelection = (point) => {
					const selection = state.selection;
					if (selection === null) return false;
					return (
						point.x >= selection.x &&
						point.x <= selection.x + selection.w &&
						point.y >= selection.y &&
						point.y <= selection.y + selection.h
					);
				};

				/* window rects in display pixels, for snapping */
				const snapWindows = () => {
					const windows = Array.isArray(meta?.windows) ? meta.windows : [];
					const scale = displayScale();
					const box = frame.getBoundingClientRect();
					const offsetX = typeof meta?.x === "number" ? meta.x : 0;
					const offsetY = typeof meta?.y === "number" ? meta.y : 0;
					if (box.width <= 0 || scale <= 0) return [];
					const list = [];
					for (const win of windows) {
						if (typeof win?.x !== "number" || typeof win?.width !== "number") continue;
						if (win.minimized === true) continue;
						list.push({
							x: (win.x - offsetX) / scale,
							y: (win.y - offsetY) / scale,
							w: win.width / scale,
							h: win.height / scale,
						});
					}
					return list;
				};

				/* ---- Size tip -------------------------------------------------- */

				const showTip = (text, point) => {
					if (point === null) {
						tip.style.display = "none";
						return;
					}
					const selection = state.selection;
					tip.textContent = text;
					tip.style.display = "block";
					tip.style.left = `${String(Math.round((selection === null ? 0 : selection.x) + point.x))}px`;
					tip.style.top = `${String(Math.round((selection === null ? 0 : selection.y) + point.y - 26))}px`;
				};

		/* ---- _c6.js ---- */
				/* ---- Region pointer interaction -------------------------------- */

				const beginSelection = (point) => {
					state.selection = { x: point.x, y: point.y, w: 0, h: 0 };
					state.drag = { kind: "create", originX: point.x, originY: point.y };
				};

				const updateSelection = (point) => {
					const drag = state.drag;
					if (drag === null) return;
					const box = frame.getBoundingClientRect();
					if (drag.kind === "create") {
						const left = Math.min(drag.originX, point.x);
						const top = Math.min(drag.originY, point.y);
						const width = Math.abs(point.x - drag.originX);
						const height = Math.abs(point.y - drag.originY);
						state.selection = clampRect({ x: left, y: top, w: width, h: height }, box.width, box.height);
					} else if (drag.kind === "move") {
						const selection = state.selection;
						const x = clampNumber(drag.startX + (point.x - drag.originX), 0, Math.max(0, box.width - selection.w));
						const y = clampNumber(drag.startY + (point.y - drag.originY), 0, Math.max(0, box.height - selection.h));
						state.selection = { x, y, w: selection.w, h: selection.h };
					} else if (drag.kind === "resize") {
						const next = resizeRect(drag.startRect, drag.handle, point.x, point.y);
						state.selection = clampRect(next, box.width, box.height);
					}
					renderSelection();
				};

				const finishSelection = () => {
					const drag = state.drag;
					state.drag = null;
					if (state.selection === null) return;
					if (settings?.autoSnapToWindow !== false && drag !== null && drag.kind !== "move") {
						const snapped = snapRect(state.selection, snapWindows());
						state.selection = clampRect(snapped, frame.getBoundingClientRect().width, frame.getBoundingClientRect().height);
					}
					if (state.selection.w < MIN_REGION || state.selection.h < MIN_REGION) {
						state.selection = null;
					}
					renderSelection();
					setTool(state.ops.length > 0 ? state.tool : "arrow");
				};

				/* ---- Annotation input ----------------------------------------- */

				const selectionOrigin = () => {
					const selection = state.selection;
					return selection === null ? { x: 0, y: 0 } : { x: selection.x, y: selection.y };
				};

				const startOp = (point) => {
					const tool = state.tool;
					if (tool === "select") {
						/* move or resize instead */
						const handle = state.selection === null ? null : handleAt(state.selection, point.x, point.y);
						if (handle !== null) {
							state.drag = { kind: "resize", handle, startRect: { ...state.selection } };
						} else if (insideSelection(point)) {
							state.drag = {
								kind: "move",
								originX: point.x,
								originY: point.y,
								startX: state.selection.x,
								startY: state.selection.y,
							};
						}
						return;
					}
					if (tool === "text") {
						promptText(point);
						return;
					}
					if (tool === "step") {
						state.step += 1;
						state.ops.push({ tool: "step", color: state.color, size: state.size, x: point.x, y: point.y, index: state.step });
						state.redo = [];
						repaint();
						refreshActions();
						return;
					}
					state.redo = [];
					if (tool === "pen" || tool === "marker") {
						state.ops.push({ tool, color: state.color, size: state.size, points: [{ x: point.x, y: point.y }] });
					} else {
						state.ops.push({
							tool,
							color: state.color,
							size: state.size,
							x1: point.x,
							y1: point.y,
							x2: point.x,
							y2: point.y,
						});
					}
					state.drag = { kind: "op" };
				};

				const updateOp = (point) => {
					const drag = state.drag;
					if (drag === null || drag.kind !== "op") return;
					const op = state.ops[state.ops.length - 1];
					if (op === undefined) return;
					if (op.tool === "pen" || op.tool === "marker") op.points.push({ x: point.x, y: point.y });
					else {
						op.x2 = point.x;
						op.y2 = point.y;
					}
					repaint();
				};

				const finishOp = () => {
					const drag = state.drag;
					state.drag = null;
					if (drag === null || drag.kind !== "op") return;
					const op = state.ops[state.ops.length - 1];
					if (op === undefined) return;
					let keep = true;
					if (op.tool === "pen" || op.tool === "marker") keep = op.points.length > 1;
					else keep = Math.hypot(op.x2 - op.x1, op.y2 - op.y1) > 2;
					if (!keep) state.ops.pop();
					repaint();
					refreshActions();
				};

		/* ---- _c7.js ---- */
				const setTool = (tool) => {
					state.tool = tool;
					overlay.dataset.tool = tool;
					for (const button of tools.querySelectorAll(".dsh-shot-ed-tool")) {
						if (button.dataset.tool === tool) button.dataset.on = "true";
						else delete button.dataset.on;
					}
				};

				const undo = () => {
					const op = state.ops.pop();
					if (op === undefined) return;
					if (op.tool === "step") state.step = Math.max(0, state.step - 1);
					state.redo.push(op);
					repaint();
					refreshActions();
				};

				const redo = () => {
					const op = state.redo.pop();
					if (op === undefined) return;
					state.ops.push(op);
					if (op.tool === "step") state.step += 1;
					repaint();
					refreshActions();
				};

				const promptText = (point) => {
					const box = frame.getBoundingClientRect();
					const input = document.createElement("input");
					input.type = "text";
					input.className = "dsh-shot-ed-input";
					input.placeholder = copy.edTextPrompt;
					input.style.left = `${String(Math.round(box.left + point.x))}px`;
					input.style.top = `${String(Math.round(box.top + point.y))}px`;
					document.body.append(input);
					input.focus();
					const commit = (accept) => {
						const value = input.value.trim();
						input.remove();
						if (!accept || value === "") return;
						state.ops.push({ tool: "text", color: state.color, size: state.size, x: point.x, y: point.y, text: value });
						state.redo = [];
						repaint();
						refreshActions();
					};
					input.addEventListener("keydown", (event) => {
						event.stopPropagation();
						if (event.key === "Enter") {
							event.preventDefault();
							commit(true);
						} else if (event.key === "Escape") {
							event.preventDefault();
							commit(false);
						}
					});
					input.addEventListener("blur", () => {
						commit(true);
					});
				};

				/* ---- Composite ------------------------------------------------- */

				const composite = () => {
					const region = regionNatural();
					if (region === null) return null;
					const canvas = document.createElement("canvas");
					canvas.width = region.w;
					canvas.height = region.h;
					const context = canvas.getContext("2d");
					if (context === null) return null;
					context.drawImage(image, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h);
					const scale = region.w / state.selection.w;
					context.save();
					context.scale(scale, scale);
					const base = baseFor();
					for (const op of state.ops) paintOp(context, mapOp(op, state.selection.x, state.selection.y), base, scale);
					context.restore();
					return { canvas, width: region.w, height: region.h };
				};

				const compositeFile = async () => {
					const composed = composite();
					if (composed === null) return null;
					const file = await canvasToFile(composed.canvas);
					return { file, width: composed.width, height: composed.height };
				};

		/* ---- _c8.js ---- */
				/* ---- Toolbar -------------------------------------------------- */

				const TOOL_KEYS = [
					["arrow", copy.edToolArrow],
					["pen", copy.edToolPen],
				];
				const toolButtons = new Map();
				for (const [key, label] of TOOL_KEYS) {
					const button = document.createElement("button");
					button.type = "button";
					button.className = "dsh-shot-ed-tool";
					button.dataset.tool = key;
					button.title = label;
					button.setAttribute("aria-label", label);
					button.textContent = label;
					button.addEventListener("click", () => {
						/* clicking the active tool again leaves drawing mode */
						setTool(state.tool === key ? "select" : key);
					});
					tools.append(button);
					toolButtons.set(key, button);
				}
				const separator = () => {
					const line = document.createElement("span");
					line.className = "dsh-shot-ed-sep";
					tools.append(line);
				};
				separator();

				const undoButton = document.createElement("button");
				undoButton.type = "button";
				undoButton.className = "dsh-shot-ed-toggle";
				undoButton.textContent = "↶ " + copy.edUndo;
				undoButton.addEventListener("click", undo);
				const redoButton = document.createElement("button");
				redoButton.type = "button";
				redoButton.className = "dsh-shot-ed-toggle";
				redoButton.textContent = "↷ " + copy.edRedo;
				redoButton.addEventListener("click", redo);
				tools.append(undoButton, redoButton);

				/* the dock splits into tools on the left and terminal actions right */
				const dockSpacer = document.createElement("span");
				dockSpacer.className = "dsh-shot-ed-gap";
				tools.append(dockSpacer);

		/* ---- _c9.js ---- */
				/* ---- Actions -------------------------------------------------- */

				let busy = false;
				const setBusy = (value) => {
					busy = value;
					overlay.dataset.busy = value ? "true" : "false";
					refreshActions();
				};

				const refreshActions = () => {
					const selection = state.selection;
					const ready =
						selection !== null && selection.w >= MIN_REGION && selection.h >= MIN_REGION && state.ops.length >= 0;
					for (const button of tools.querySelectorAll(".dsh-shot-ed-btn")) {
						/* cancel stays usable — the editor is only a manual detour now */
						button.disabled = busy || (button.dataset.act !== "cancel" && !ready);
					}
					undoButton.disabled = busy || state.ops.length === 0;
					redoButton.disabled = busy || state.redo.length === 0;
					if (selection !== null) {
						const scale = displayScale();
						hint.textContent = `${String(Math.round(selection.w * scale))} × ${String(Math.round(selection.h * scale))}`;
					}
				};

				const settle = (result) => {
					if (state.settled === true) return;
					state.settled = true;
					document.removeEventListener("keydown", onKeyDown, true);
					document.removeEventListener("pointermove", onPointerMove, true);
					document.removeEventListener("pointerup", onPointerUp, true);
					window.removeEventListener("resize", onResize);
					document.body.style.overflow = previousOverflow;
					overlay.remove();
					tip.remove();
					URL.revokeObjectURL(url);
					resolve(result);
				};

				const cancel = () => {
					settle(null);
				};

				/**
				 * Run one terminal action with the composited PNG.
				 *
				 * `composer` and `copy` never touch the Host; the other three stage
				 * the PNG first so path-based Host actions can read it.
				 */
				const runAction = async (kind) => {
					let composed = null;
					try {
						composed = await compositeFile();
					} catch {
						composed = null;
					}
					if (composed === null) {
						cancel();
						return;
					}
					const base = { file: composed.file, width: composed.width, height: composed.height };
					if (kind === "composer") {
						settle({
							...base,
							act: "composer",
							meta: { ...(meta ?? {}), width: composed.width, height: composed.height },
						});
						return;
					}
					if (kind === "copy") {
						try {
							await copyShot(composed.file);
							settle({ ...base, act: "copy", ok: true });
						} catch {
							settle({ ...base, act: "copy", ok: false, error: copy.edCopyFailed });
						}
						return;
					}
					setBusy(true);
					try {
						const staged = await uploadPng(composed.file);
						if (kind === "save") {
							const saved = await postAction({ action: "save", path: staged.path }, copy);
							/* copyAfterSave: mirror the saved file onto the clipboard */
							if (settings?.copyAfterSave === true) {
								try {
									await postAction({ action: "copy", path: staged.path }, copy);
								} catch {
									/* the save itself succeeded; a refused clipboard must not undo it */
								}
							}
							settle({ ...base, act: "save", ok: true, detail: saved });
							return;
						}
						if (kind === "pin") {
							const scale = displayScale();
							const x = Math.round((meta?.x ?? 0) + (state.selection?.x ?? 0) * scale);
							const y = Math.round((meta?.y ?? 0) + (state.selection?.y ?? 0) * scale);
							const pinned = await postAction({ action: "pin", path: staged.path, x, y, scale: 1 }, copy);
							settle({ ...base, act: "pin", ok: true, detail: pinned });
							return;
						}
						if (kind === "ocr") {
							const ocr = await postAction({ action: "ocr", path: staged.path }, copy);
							settle({ ...base, act: "ocr", ok: true, detail: ocr });
							return;
						}
					} catch (error) {
						setBusy(false);
						settle({
							...base,
							act: "error",
							ok: false,
							error: error instanceof Error ? error.message : String(error),
						});
						return;
					}
					setBusy(false);
					settle({ ...base, act: "cancel", ok: false });
				};

		/* ---- _c10.js ---- */
				/* ---- Dock actions --------------------------------------------- */

				const cancelButton = makeBarButton(copy.edCancel, false, () => {
					cancel();
				});
				cancelButton.dataset.act = "cancel";
				const copyButton = makeBarButton(copy.edCopy, false, () => {
					void runAction("copy");
				});
				const doneButton = makeBarButton(copy.edDone, true, () => {
					void runAction("composer");
				});
				tools.append(cancelButton, copyButton, doneButton);


				/* ---- Keyboard ------------------------------------------------- */

				const onKeyDown = (event) => {
					if (event.key === "Escape") {
						event.preventDefault();
						event.stopPropagation();
						if (state.selection !== null && state.ops.length === 0) {
							state.selection = null;
							renderSelection();
							return;
						}
						cancel();
						return;
					}
					const meta2 = event.ctrlKey || event.metaKey;
					if (meta2 && event.key.toLowerCase() === "z") {
						event.preventDefault();
						event.stopPropagation();
						if (event.shiftKey) redo();
						else undo();
						return;
					}
					if (meta2 && event.key.toLowerCase() === "y") {
						event.preventDefault();
						event.stopPropagation();
						redo();
						return;
					}
					if (meta2 && event.key.toLowerCase() === "c") {
						event.preventDefault();
						event.stopPropagation();
						void runAction("copy");
						return;
					}
					if (event.key === "Enter") {
						event.preventDefault();
						event.stopPropagation();
						if (state.tool !== "select" && state.selection !== null) {
							void runAction("composer");
						}
						return;
					}
					const order = ["arrow", "pen"];
					const index = Number.parseInt(event.key, 10) - 1;
					if (Number.isInteger(index) && index >= 0 && index < order.length && !meta2) {
						event.preventDefault();
						setTool(order[index]);
					}
				};
				document.addEventListener("keydown", onKeyDown, true);

				/* ---- Pointer wiring ------------------------------------------- */

				const onStagePointerDown = (event) => {
					if (event.button !== 0 || busy) return;
					const point = localPoint(event);
					overlay.dataset.dragging = "true";
					if (state.selection === null || state.tool === "select") {
						if (state.selection === null) {
							if (state.ops.length > 0) return;
							beginSelection(point);
							renderSelection();
							return;
						}
						startOp(point);
						return;
					}
					startOp(point);
				};

				const onPointerMove = (event) => {
					const point = localPoint(event);
					state.pointer = point;
					if (state.drag !== null) {
						if (state.drag.kind === "op") updateOp(point);
						else updateSelection(point);
					}
					if (state.selection === null) {
						showTip(`${String(Math.round(point.x))} , ${String(Math.round(point.y))}`, point);
					} else if (state.drag !== null) {
						showTip(
							`${String(Math.round(state.selection.w))} × ${String(Math.round(state.selection.h))}`,
							point,
						);
					} else {
						showTip(copy.edHint, null);
					}
				};

				const onPointerUp = () => {
					overlay.dataset.dragging = "false";
					const drag = state.drag;
					if (drag === null) return;
					if (drag.kind === "op") finishOp();
					else finishSelection();
					showTip("", null);
				};

				stage.addEventListener("pointerdown", onStagePointerDown);
				document.addEventListener("pointermove", onPointerMove, true);
				document.addEventListener("pointerup", onPointerUp, true);

		/* ---- _c11.js ---- */
				/* ---- Boot ------------------------------------------------------ */

				/* window rects for snapping arrive from the Host bounds route */
				const loadSnapWindows = async () => {
					if (settings?.autoSnapToWindow === false) return;
					try {
						const response = await fetch(`${ENDPOINT}?bounds=1`, { credentials: "same-origin" });
						if (!response.ok) return;
						const payload = await response.json();
						if (payload?.ok === true && Array.isArray(payload.windows)) {
							meta = { ...meta, windows: payload.windows, scaleFactor: payload.scaleFactor };
						}
					} catch (error) {
						void error;
					}
				};

				image.addEventListener("load", () => {
					if (naturalWidth <= 0) naturalWidth = image.naturalWidth;
					if (naturalHeight <= 0) naturalHeight = image.naturalHeight;
					const box = frame.getBoundingClientRect();
					state.selection = { x: 0, y: 0, w: box.width, h: box.height };
					renderSelection();
					setTool("select");
					refreshActions();
				});

				image.addEventListener("error", () => {
					cancel();
				});

				const onResize = () => {
					if (state.selection === null) return;
					const box = frame.getBoundingClientRect();
					state.selection = clampRect(state.selection, box.width, box.height);
					renderSelection();
				};
				window.addEventListener("resize", onResize);

				image.src = url;
				void loadSnapWindows();

				/* Esc from anywhere cancels when no selection exists yet */
				overlay.addEventListener("pointerdown", (event) => {
					if (event.target === overlay) cancel();
				});
				void selectionOrigin;
			});
		}

		/* ---- _c12.js ---- */
		/**
		 * Pick a screen rectangle and record it to MP4 or GIF.
		 *
		 * Reuses one frozen frame as the picker surface, then shows a small
		 * floating bar with elapsed time and a stop button. Stopping finalises
		 * through the Host and copies the file path to the clipboard.
		 *
		 * @param copy - active language's copy.
		 * @param settings - persisted settings, for the default format.
		 * @returns the finished record result, or null when cancelled.
		 */
		function openRecordPicker(copy, settings) {
			return new Promise((resolve) => {
				if (typeof document === "undefined") {
					resolve(null);
					return;
				}
				const format = settings?.recordFormat === "gif" ? "gif" : "mp4";
				const selection = { rect: null, drag: null };
				const previousOverflow = document.body.style.overflow;

				const overlay = document.createElement("div");
				overlay.className = "dsh-shot-ed";
				overlay.setAttribute("role", "dialog");
				overlay.setAttribute("aria-modal", "true");
				overlay.setAttribute("aria-label", copy.edRecordTitle);
				const bar = document.createElement("div");
				bar.className = "dsh-shot-ed-bar";
				const title = document.createElement("span");
				title.className = "dsh-shot-ed-title";
				title.textContent = copy.edRecordTitle;
				const hint = document.createElement("span");
				hint.className = "dsh-shot-ed-hint";
				hint.textContent = copy.edRecordHint;
				const gap = document.createElement("span");
				gap.className = "dsh-shot-ed-gap";
				const cancelButton = document.createElement("button");
				cancelButton.type = "button";
				cancelButton.className = "dsh-shot-ed-btn";
				cancelButton.textContent = copy.edCancel;
				bar.append(title, hint, gap, cancelButton);

				const stage = document.createElement("div");
				stage.className = "dsh-shot-ed-stage";
				const frame = document.createElement("div");
				frame.className = "dsh-shot-ed-frame";
				const image = document.createElement("img");
				image.alt = "";
				image.draggable = false;
				const box = document.createElement("div");
				box.className = "dsh-shot-ed-sel";
				box.style.display = "none";
				frame.append(image, box);
				stage.append(frame);
				overlay.append(bar, stage);
				document.body.append(overlay);
				document.body.style.overflow = "hidden";

				let naturalWidth = 0;
				let naturalHeight = 0;
				/** Virtual-screen origin of the frozen frame; negative on multi-monitor setups. */
				let originX = 0;
				let originY = 0;
				let url = null;
				let settled = false;
				let started = null;

				const close = (result) => {
					if (settled) return;
					settled = true;
					document.removeEventListener("keydown", onKey, true);
					document.removeEventListener("pointermove", onMove, true);
					document.removeEventListener("pointerup", onUp, true);
					document.body.style.overflow = previousOverflow;
					overlay.remove();
					if (url !== null) {
						URL.revokeObjectURL(url);
						url = null;
					}
					resolve(result);
				};

				const localPoint = (event) => {
					const rect = frame.getBoundingClientRect();
					return {
						x: clampNumber(event.clientX - rect.left, 0, rect.width),
						y: clampNumber(event.clientY - rect.top, 0, rect.height),
						width: rect.width,
						height: rect.height,
					};
				};

				const paint = () => {
					const rect = selection.rect;
					if (rect === null) {
						box.style.display = "none";
						return;
					}
					box.style.display = "block";
					box.style.left = `${String(rect.x)}px`;
					box.style.top = `${String(rect.y)}px`;
					box.style.width = `${String(rect.w)}px`;
					box.style.height = `${String(rect.h)}px`;
					hint.textContent = `${String(Math.round(rect.w))} × ${String(Math.round(rect.h))}`;
				};

				const onDown = (event) => {
					if (event.button !== 0) return;
					const point = localPoint(event);
					selection.rect = { x: point.x, y: point.y, w: 0, h: 0 };
					selection.drag = { originX: point.x, originY: point.y };
					paint();
				};

				const onMove = (event) => {
					const drag = selection.drag;
					if (drag === null) return;
					const point = localPoint(event);
					const left = Math.min(drag.originX, point.x);
					const top = Math.min(drag.originY, point.y);
					selection.rect = clampRect(
						{ x: left, y: top, w: Math.abs(point.x - drag.originX), h: Math.abs(point.y - drag.originY) },
						point.width,
						point.height,
					);
					paint();
				};

				const onUp = async () => {
					const drag = selection.drag;
					selection.drag = null;
					if (drag === null || selection.rect === null) return;
					if (selection.rect.w < MIN_REGION || selection.rect.h < MIN_REGION) {
						selection.rect = null;
						paint();
						return;
					}
					const frameBox = frame.getBoundingClientRect();
					const scaleX = naturalWidth > 0 && frameBox.width > 0 ? naturalWidth / frameBox.width : 1;
					const scaleY = naturalHeight > 0 && frameBox.height > 0 ? naturalHeight / frameBox.height : 1;
					const body = {
						action: "record",
						x: Math.round(originX + selection.rect.x * scaleX),
						y: Math.round(originY + selection.rect.y * scaleY),
						width: Math.max(1, Math.round(selection.rect.w * scaleX)),
						height: Math.max(1, Math.round(selection.rect.h * scaleY)),
						fps: 10,
						format,
					};
					try {
						const started2 = await postAction(body, copy);
						started = started2;
						close({ act: "recording", job: started2, format });
					} catch (error) {
						close({
							act: "error",
							error: error instanceof Error ? error.message : String(error),
						});
					}
				};

				const onKey = (event) => {
					if (event.key === "Escape") {
						event.preventDefault();
						event.stopPropagation();
						close(null);
					}
				};

				image.addEventListener("load", () => {
					naturalWidth = image.naturalWidth;
					naturalHeight = image.naturalHeight;
				});
				image.addEventListener("error", () => {
					close(null);
				});
				cancelButton.addEventListener("click", () => {
					close(null);
				});
				stage.addEventListener("pointerdown", onDown);
				document.addEventListener("pointermove", onMove, true);
				document.addEventListener("pointerup", onUp, true);
				document.addEventListener("keydown", onKey, true);
				void started;

				captureShot({ mode: "screen", hideDsh: true }).then(
					(result) => {
						if (result?.ok !== true || !(result.file instanceof Blob)) {
							close(null);
							return;
						}
						if (typeof result.meta?.width === "number" && result.meta.width > 0) naturalWidth = result.meta.width;
						if (typeof result.meta?.height === "number" && result.meta.height > 0) naturalHeight = result.meta.height;
						if (typeof result.meta?.x === "number") originX = result.meta.x;
						if (typeof result.meta?.y === "number") originY = result.meta.y;
						url = URL.createObjectURL(result.file);
						image.src = url;
					},
					() => {
						close(null);
					},
				);
			});
		}

		/* ---- _c13.js ---- */
		/**
		 * Open the settings panel and persist changes through the Host.
		 *
		 * Reads the persisted settings, renders one labelled control per field,
		 * and PATCHes the whole object on save. Closing without saving leaves
		 * the stored settings untouched.
		 *
		 * @param copy - active language's copy.
		 * @returns the saved settings, or null when closed without saving.
		 */
		function openSettings(copy, options = {}) {
			const inline = options.container instanceof HTMLElement ? options.container : null;
			return new Promise((resolve) => {
				if (typeof document === "undefined") {
					resolve(null);
					return;
				}
				let settled = false;
				let panel = null;
				const previousOverflow = document.body.style.overflow;
				let onKey = () => undefined;

				const close = (result) => {
					if (settled) return;
					settled = true;
					document.removeEventListener("keydown", onKey, true);
					document.body.style.overflow = previousOverflow;
					panel?.remove();
					resolve(result);
				};

				const build = (current) => {
					const shell = document.createElement("div");
					shell.className = inline === null
						? "dsh-shot-ed dsh-shot-ed-panel-shell"
						: "dsh-shot-panel-inline";
					const box = document.createElement("div");
					box.className = "dsh-shot-ed-panel";
					const head = document.createElement("div");
					head.className = "dsh-shot-ed-panel-head";
					head.textContent = copy.edSettings;
					box.append(head);

					const draft = { ...current };
					const field = (label, control) => {
						const row = document.createElement("label");
						row.className = "dsh-shot-ed-row";
						const name = document.createElement("span");
						name.className = "dsh-shot-ed-note";
						name.textContent = label;
						row.append(name, control);
						box.append(row);
					};

					const modeSelect = document.createElement("select");
					modeSelect.className = "dsh-shot-ed-toggle";
					for (const value of ["region", "window", "active", "screen"]) {
						const option = document.createElement("option");
						option.value = value;
						option.textContent = value;
						modeSelect.append(option);
					}
					modeSelect.value = typeof draft.defaultMode === "string" ? draft.defaultMode : "region";
					modeSelect.addEventListener("change", () => {
						draft.defaultMode = modeSelect.value;
					});
					field(copy.edDefaultMode, modeSelect);

					const formatSelect = document.createElement("select");
					formatSelect.className = "dsh-shot-ed-toggle";
					for (const value of ["png", "jpg"]) {
						const option = document.createElement("option");
						option.value = value;
						option.textContent = value;
						formatSelect.append(option);
					}
					formatSelect.value = draft.format === "jpg" ? "jpg" : "png";
					formatSelect.addEventListener("change", () => {
						draft.format = formatSelect.value;
					});
					field(copy.edFormat, formatSelect);

					const recordSelect = document.createElement("select");
					recordSelect.className = "dsh-shot-ed-toggle";
					for (const value of ["mp4", "gif"]) {
						const option = document.createElement("option");
						option.value = value;
						option.textContent = value;
						recordSelect.append(option);
					}
					recordSelect.value = draft.recordFormat === "gif" ? "gif" : "mp4";
					recordSelect.addEventListener("change", () => {
						draft.recordFormat = recordSelect.value;
					});
					field(copy.edRecordFormat, recordSelect);

					const dirInput = document.createElement("input");
					dirInput.type = "text";
					dirInput.className = "dsh-shot-ed-input dsh-shot-ed-input-inline";
					dirInput.value = typeof draft.saveDir === "string" ? draft.saveDir : "";
					dirInput.placeholder = copy.edNamePattern;
					dirInput.addEventListener("input", () => {
						draft.saveDir = dirInput.value;
					});
					field(copy.edSaveDir, dirInput);

					const patternInput = document.createElement("input");
					patternInput.type = "text";
					patternInput.className = "dsh-shot-ed-input dsh-shot-ed-input-inline";
					patternInput.value = typeof draft.fileNamePattern === "string" ? draft.fileNamePattern : "";
					patternInput.addEventListener("input", () => {
						draft.fileNamePattern = patternInput.value;
					});
					field(copy.edNamePattern, patternInput);

					/* the annotator is fixed red at 4px — no colour or width rows */

					const delayInput = document.createElement("input");
					delayInput.type = "number";
					delayInput.min = "0";
					delayInput.max = "10000";
					delayInput.step = "500";
					delayInput.className = "dsh-shot-ed-toggle";
					delayInput.value = String(typeof draft.delayMs === "number" ? draft.delayMs : 0);
					delayInput.addEventListener("input", () => {
						draft.delayMs = clampNumber(Number(delayInput.value), 0, 10000);
					});
					field(copy.edDelay, delayInput);

					const hotkeyInput = document.createElement("input");
					hotkeyInput.type = "text";
					hotkeyInput.className = "dsh-shot-ed-input dsh-shot-ed-input-inline";
					hotkeyInput.value = typeof draft.globalHotkey === "string" ? draft.globalHotkey : "Shift+Alt+S";
					hotkeyInput.addEventListener("input", () => {
						draft.globalHotkey = hotkeyInput.value;
					});
					field(copy.edHotkey, hotkeyInput);

					const toggles = [
						["hideDsh", copy.edHideDsh],
						["copyAfterSave", copy.edCopyAfterSave],
						["autoSnapToWindow", copy.edSnap],
						["globalHotkeyEnabled", copy.edHotkeyKey],
					];
					for (const [key, labelText] of toggles) {
						const input = document.createElement("input");
						input.type = "checkbox";
						input.className = "dsh-shot-ed-check";
						input.checked = draft[key] === true;
						input.addEventListener("change", () => {
							draft[key] = input.checked;
						});
						field(labelText, input);
					}

					const foot = document.createElement("div");
					foot.className = "dsh-shot-ed-foot";
					const closeButton = document.createElement("button");
					closeButton.type = "button";
					closeButton.className = "dsh-shot-ed-btn";
					closeButton.textContent = copy.edSettingsClose;
					closeButton.addEventListener("click", () => {
						close(null);
					});
					const saveButton = document.createElement("button");
					saveButton.type = "button";
					saveButton.className = "dsh-shot-ed-btn";
					saveButton.dataset.primary = "true";
					saveButton.textContent = copy.edSettingsSave;
					saveButton.addEventListener("click", () => {
						saveButton.disabled = true;
						postAction({ action: "settings", settings: draft }, copy)
							.then((saved) => {
								const next = saved?.settings ?? draft;
								const enabled = next.globalHotkeyEnabled === true;
								return postAction(
									{ action: "hotkey", enabled, hotkey: next.globalHotkey },
									copy,
								).then(
									() => next,
									() => next,
								);
							})
							.then(
								(next) => {
									if (inline !== null) {
										saveButton.disabled = false;
										saveButton.textContent = copy.edSettingsSaved;
										window.setTimeout(() => {
											saveButton.textContent = copy.edSettingsSave;
									}, NOTE_MS);
										return;
									}
									close(next);
								},
								() => {
									saveButton.disabled = false;
								},
							);
					});
					if (inline === null) foot.append(closeButton);
					foot.append(saveButton);
					box.append(foot);
					shell.append(box);
					return shell;
				};

				onKey = (event) => {
					if (event.key === "Escape") {
						event.preventDefault();
						event.stopPropagation();
						close(null);
					}
				};

				fetch(`${ENDPOINT}?settings=1`, { credentials: "same-origin" })
					.then((response) => (response.ok ? response.json() : null))
					.then((payload) => {
						if (payload?.ok !== true) {
							close(null);
							return;
						}
						panel = build(payload.settings);
						if (inline === null) {
							document.body.append(panel);
							document.body.style.overflow = "hidden";
							document.addEventListener("keydown", onKey, true);
						} else {
							inline.append(panel);
						}
					})
					.catch(() => {
						close(null);
					});
			});
		}

		/* ---- _c13b.js ---- */
		/**
		 * Show the recording bar for one running job and stop it on demand.
		 *
		 * The bar shows elapsed time and a stop button. Stopping finalises the
		 * file through the Host; Escape discards it instead.
		 *
		 * @param job - the Host record job (`jobId`, `path`).
		 * @param copy - active language's copy.
		 * @returns the Host stop result, or null when cancelled.
		 */
		function runRecordControl(job, copy) {
			return new Promise((resolve) => {
				if (typeof document === "undefined" || job === null || job === undefined || typeof job.jobId !== "string") {
					resolve(null);
					return;
				}
				const startedAt = Date.now();
				const bar = document.createElement("div");
				bar.className = "dsh-shot-ed-rec";
				const dot = document.createElement("span");
				dot.className = "dsh-shot-ed-dot";
				const label = document.createElement("span");
				label.textContent = "00:00";
				const stopButton = document.createElement("button");
				stopButton.type = "button";
				stopButton.className = "dsh-shot-ed-btn";
				stopButton.textContent = copy.edRecordStop;
				bar.append(dot, label, stopButton);
				document.body.append(bar);

				let settled = false;
				let inFlight = false;
				let ticker = null;

				const paint = () => {
					const elapsed = Math.max(0, Date.now() - startedAt);
					const seconds = Math.floor(elapsed / 1000);
					const minutes = Math.floor(seconds / 60);
					label.textContent = `${String(minutes).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
				};

				const close = (result) => {
					if (settled) return;
					settled = true;
					if (ticker !== null) clearInterval(ticker);
					document.removeEventListener("keydown", onKey, true);
					bar.remove();
					resolve(result);
				};

				const stop = async (cancel) => {
					if (inFlight) return;
					inFlight = true;
					stopButton.disabled = true;
					dot.style.animation = "none";
					try {
						const result = await postAction({ action: cancel === true ? "recordCancel" : "recordStop", jobId: job.jobId }, copy);
						close({
							ok: true,
							act: cancel === true ? "recordCancel" : "recordStop",
							path: typeof result.path === "string" ? result.path : job.path,
							detail: result,
						});
					} catch (error) {
						close({ ok: false, act: "error", error: error instanceof Error ? error.message : String(error) });
					}
				};

				const onKey = (event) => {
					if (event.key === "Escape") {
						event.preventDefault();
						event.stopPropagation();
						void stop(true);
					}
				};

				stopButton.addEventListener("click", () => {
					void stop(false);
				});
				document.addEventListener("keydown", onKey, true);
				ticker = setInterval(paint, 250);
				paint();
			});
		}

		/* ---- _c14.js ---- */
		const EDITOR_CSS_EXTRA = `
.dsh-shot-ed-panel-shell { align-items:center; justify-content:center; }
.dsh-shot-ed-panel-shell .dsh-shot-ed-panel { position:relative; }

/* the same panel mounted as a settings page section */
.dsh-shot-section { display:flex; flex-direction:column; gap:10px; max-width:520px; }
.dsh-shot-section-hint { margin:0; font-size:12px; line-height:18px; opacity:.66; }
.dsh-shot-panel-inline .dsh-shot-ed-panel { position:static; width:100%; max-width:none; box-sizing:border-box;
  padding:0; border:0; border-radius:0; background:transparent; box-shadow:none; }
.dsh-shot-lightbox-annotate { font-family:inherit; border:0; font-size:13px;
  background:var(--dsw-alias-brand-primary, #ef4444); color:var(--dsw-alias-label-on-color, #fff); }
.dsh-shot-lightbox-annotate:disabled { opacity:.55; cursor:default; }
.dsh-shot-ed-check { flex:none; width:16px; height:16px; }
.dsh-shot-ed-select { flex:1; min-width:0; box-sizing:border-box; padding:5px 7px; border-radius:6px; font:inherit;
  font-size:12px; color:inherit; background:rgba(127,127,127,.14); border:1px solid rgba(127,127,127,.28); }
.dsh-shot-ed-row select, .dsh-shot-ed-row input[type="color"], .dsh-shot-ed-row input[type="checkbox"] { flex:none; }
.dsh-shot-ed-row input[type="color"] { width:38px; height:24px; padding:0; border-radius:6px;
  border:1px solid rgba(127,127,127,.28); background:transparent; }
.dsh-shot-ed input.dsh-shot-ed-toggle { flex:1; min-width:0; box-sizing:border-box; padding:5px 7px; border-radius:6px;
  font:inherit; font-size:12px; color:inherit; background:rgba(127,127,127,.14); border:1px solid rgba(127,127,127,.28); }
.dsh-shot-ed-input-inline { position:static; flex:1; min-width:0; }
.dsh-shot-ed-rec .dsh-shot-ed-btn { padding:5px 9px; }
.dsh-shot-ed-frame { cursor:crosshair; }
.dsh-shot-ed[data-tool="select"] .dsh-shot-ed-frame { cursor:default; }
.dsh-shot-ed[data-dragging="true"] .dsh-shot-ed-frame { cursor:crosshair; }
.dsh-shot-aux { appearance:none; box-sizing:border-box; display:inline-flex; align-items:center; justify-content:center;
  width:22px; height:26px; padding:0; margin-left:1px; border:0; border-radius:7px; cursor:pointer;
  font-size:11px; line-height:1; color:var(--dsw-alias-label-secondary); background:transparent; }
.dsh-shot-aux:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover); color:var(--dsw-alias-label-primary); }
.dsh-shot-aux:disabled { opacity:.5; cursor:progress; }
.dsh-shot-fab.dsh-shot-fab-aux { width:22px; height:22px; font-size:11px; padding:0; }
`;
		/** Longest delay the Host accepts, in milliseconds. */
		const MAX_DELAY_MS = 10000;

		/** The last capture staged by the Host, kept for the pin-last shortcut. */
		let lastShot = null;

		/** True once the Host shortcut service owns the chords; the DOM fallback then stands down. */
		let shortcutsActive = false;

		/** Show a transient message through the floating control when it is mounted. */
		function note(message) {
			if (floatUi !== null && typeof floatUi.notify === "function") floatUi.notify(message);
		}

		/* ---- _c15.js ---- */
		/**
		 * Capture one shot and put it straight where it is used.
		 *
		 * A region or window capture is done the moment the pixels exist: the
		 * PNG goes into the mounted composer, or onto the clipboard when there
		 * is none. No editor, no extra click. {@link openEditorManually} is the
		 * opt-in detour for when an annotation is actually wanted.
		 *
		 * @param options - mode, target hwnd, copy, settings and fetch override.
		 * @returns the result the calling control renders.
		 */
		async function deliverEdited(options) {
			const copy = options.copy ?? TEXT.zh;
			let settings = options.settings ?? null;
			if (settings === null) {
				try {
					const response = await fetch(`${ENDPOINT}?settings=1`, { credentials: "same-origin" });
					if (response.ok) {
						const payload = await response.json();
						if (payload?.ok === true) settings = payload.settings;
					}
				} catch {
					settings = null;
				}
			}
			const delayMs = typeof settings?.delayMs === "number" ? clampNumber(settings.delayMs, 0, MAX_DELAY_MS) : 0;
			/* "region" is a framing step, not a host mode: grab the screen, then crop. */
			const requested = options.mode ?? (typeof settings?.defaultMode === "string" ? settings.defaultMode : MODE_WINDOW);
			const framing = options.region === true || (requested === "region" && options.hwnd === undefined);
			const shot = await captureShot({
				mode: framing ? MODE_SCREEN : requested,
				titlePattern: options.titlePattern,
				hwnd: options.hwnd,
				hideDsh: options.hideDsh ?? settings?.hideDsh !== false,
				delayMs,
				copy,
				fetch: options.fetch,
			});
			if (shot.ok !== true) return shot;
			lastShot = shot;
			let file = shot.file;
			let meta = shot.meta;
			if (framing) {
				const picked = await selectRegion(file, meta, copy);
				if (picked === null) return { ok: false, canceled: true, phase: "idle", message: "", meta };
				file = picked.file;
				meta = {
					...(meta === null || typeof meta !== "object" ? {} : meta),
					width: picked.width,
					height: picked.height,
				};
			}
			const record = composerTarget();
			if (record !== null) return attachInto(record, file, meta, copy);
			if (await copyShot(file)) {
				return {
					ok: true,
					phase: "done",
					message: `${copy.copied}${describe(meta)}`,
					detail: copy.copiedHint,
					meta,
					where: "clipboard",
				};
			}
			return { ok: false, phase: "error", message: copy.copyFailed, meta };
		}

		/**
		 * Capture one shot and open the annotation editor on it.
		 *
		 * This is the manual route: the crop / arrow / freehand overlay is only
		 * worth the extra step when something has to be marked up, so it is
		 * never entered by the default capture flow.
		 *
		 * @param options - same shape as {@link deliverEdited}.
		 * @returns the result the calling control renders.
		 */
		async function openEditorManually(options) {
			const copy = options.copy ?? TEXT.zh;
			let settings = options.settings ?? null;
			if (settings === null) {
				try {
					const response = await fetch(`${ENDPOINT}?settings=1`, { credentials: "same-origin" });
					if (response.ok) {
						const payload = await response.json();
						if (payload?.ok === true) settings = payload.settings;
					}
				} catch {
					settings = null;
				}
			}
			const delayMs = typeof settings?.delayMs === "number" ? clampNumber(settings.delayMs, 0, MAX_DELAY_MS) : 0;
			/* the editor crops by itself, so "region" only means "start from the screen" */
			const requested = options.mode ?? (typeof settings?.defaultMode === "string" ? settings.defaultMode : MODE_WINDOW);
			const mode = requested === "region" ? MODE_SCREEN : requested;
			const shot = await captureShot({
				mode,
				titlePattern: options.titlePattern,
				hwnd: options.hwnd,
				hideDsh: options.hideDsh ?? settings?.hideDsh !== false,
				delayMs,
				copy,
				fetch: options.fetch,
			});
			if (shot.ok !== true) return shot;
			lastShot = shot;
			const edited = await openEditor(shot.file, shot.meta, copy, settings);
			if (edited === null) return { ok: false, canceled: true, phase: "idle", message: "", meta: shot.meta };
			const meta = {
				...(shot.meta === null || typeof shot.meta !== "object" ? {} : shot.meta),
				width: edited.width,
				height: edited.height,
			};
			if (edited.act === "composer") {
				const record = composerTarget();
				if (record !== null) return attachInto(record, edited.file, meta, copy);
				if (await copyShot(edited.file)) {
					return { ok: true, phase: "done", message: `${copy.copied}${describe(meta)}`, meta, where: "clipboard" };
				}
				return { ok: false, phase: "error", message: copy.copyFailed, meta };
			}
			if (edited.act === "copy") {
				if (edited.ok === true) {
					return { ok: true, phase: "done", message: `${copy.copied}${describe(meta)}`, meta, where: "clipboard" };
				}
				return { ok: false, phase: "error", message: copy.copyFailed, meta };
			}
			if (edited.act === "error") {
				return { ok: false, phase: "error", message: edited.error ?? copy.failed, meta };
			}
			return { ok: false, phase: "error", message: copy.failed, meta };
		}


		/** Pin the last captured PNG again without a new capture. */
		async function pinLast(copy) {
			const staged = lastShot?.meta?.path ?? stagedPath(lastShot?.meta ?? null);
			if (typeof staged !== "string" || staged === "") return { ok: false, message: copy.edNoLast };
			try {
				const pinned = await postAction({ action: "pin", path: staged, scale: 1 }, copy);
				return { ok: true, message: copy.edPinned, detail: pinned };
			} catch (error) {
				return { ok: false, message: error instanceof Error ? error.message : String(error) };
			}
		}

		/** Record one screen rectangle to MP4 or GIF. */
		async function recordFlow(copy, settings) {
			const picked = await openRecordPicker(copy, settings);
			if (picked === null) return { ok: false, canceled: true, message: "" };
			if (picked.act === "error") return { ok: false, message: picked.error ?? copy.edRecordFailed };
			const finished = await runRecordControl(picked.job, copy);
			if (finished === null) return { ok: false, canceled: true, message: "" };
			if (finished.ok !== true) return { ok: false, message: finished.error ?? copy.edRecordFailed };
			const path = typeof finished.path === "string" ? finished.path : "";
			if (path !== "") {
				try {
					await navigator.clipboard.writeText(path);
				} catch {
					/* the path is still in the message */
				}
			}
			return { ok: true, message: `${copy.edRecordSaved} · ${path}`, detail: finished };
		}

		/* ---- _c17.js ---- */
		/* ---- global hotkey helper polling ---- */
		const HOTKEY_POLL_MS = 800;

		function startHotkeyPoll(copy) {
			let stopped = false;
			let lastSeq = null;
			let busy = false;
			let timer = null;

			const schedule = () => {
				if (stopped) return;
				timer = window.setTimeout(tick, HOTKEY_POLL_MS);
			};

			const tick = async () => {
				if (stopped) return;
				try {
					const response = await fetch(`${ENDPOINT}?hotkeyEvent=1`, {
						method: "GET",
						credentials: "same-origin",
						cache: "no-store",
					});
					if (response.ok) {
						const payload = await response.json();
						const seq = typeof payload?.seq === "number" ? payload.seq : 0;
						if (lastSeq === null) {
							lastSeq = seq;
						} else if (seq > lastSeq) {
							lastSeq = seq;
							if (!busy) {
								busy = true;
								void deliverEdited({ copy })
									.catch((error) => {
										note(error instanceof Error ? error.message : String(error));
									})
									.finally(() => {
										busy = false;
									});
							}
						}
					}
				} catch {
					/* helper offline or route unavailable — keep polling quietly */
				}
				schedule();
			};

			schedule();

			return () => {
				stopped = true;
				if (timer !== null) window.clearTimeout(timer);
			};
		}

		/* ---- _c18.js ---- */
		/**
		 * Offer "annotate" on every image preview the conversation opens.
		 *
		 * The lightbox is internal state of the attachment package and exposes
		 * no slot, so the button is injected into the dialog element the moment
		 * it appears. Clicking it turns the previewed pixels back into a File
		 * and hands them to the annotation editor; the edited image goes to the
		 * composer when there is one, onto the clipboard otherwise.
		 *
		 * @param copy - active language's copy.
		 * @returns a stop function that removes the observer and the button.
		 */
		function startLightboxAnnotate(copy) {
			if (typeof document === "undefined") return () => undefined;
			const ANNOTATE = "dsh-shot-lightbox-annotate";
			let current = null;

			const isLightbox = (node) => {
				if (node === null || typeof node !== "object") return false;
				if (typeof node.querySelector !== "function") return false;
				if (node.getAttribute("aria-modal") !== "true") return false;
				if (node.querySelector(".dsh-shot-ed") !== null) return false;
				return node.querySelector(":scope > div > img") !== null;
			};

			const imageOf = (dialog) => {
				const image = dialog.querySelector(":scope > div > img");
				return image instanceof HTMLImageElement ? image : null;
			};

			const detach = () => {
				current?.remove();
				current = null;
			};

			const attach = (dialog) => {
				const previous = dialog.querySelector(`.${ANNOTATE}`);
				if (previous !== null) previous.remove();
				const button = document.createElement("button");
				button.type = "button";
				button.className = `${ANNOTATE} dsh-shot-ed-btn`;
				button.dataset.primary = "true";
				button.title = copy.edEdit;
				button.setAttribute("aria-label", copy.edEdit);
				button.textContent = copy.edEdit;
				button.style.cssText = [
					"position:fixed",
					"right:28px",
					"bottom:28px",
					"z-index:2",
					"height:40px",
					"padding:0 20px",
					"border-radius:999px",
					"cursor:pointer",
					"box-shadow:0 6px 20px rgba(0,0,0,.4)",
				].join(";");
				button.addEventListener("click", (event) => {
					event.preventDefault();
					event.stopPropagation();
					const image = imageOf(dialog);
					if (image === null) return;
					button.disabled = true;
					void annotatePreview(image, copy).finally(() => {
						button.disabled = false;
					});
				});
				/* bottom-right corner: far from the close button, inside the stage */
				dialog.querySelector(":scope > div")?.append(button);
				current = button;
			};

			const scan = () => {
				const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
				let found = null;
				for (const dialog of dialogs) {
					if (isLightbox(dialog)) found = dialog;
				}
				if (found === null) {
					detach();
					return;
				}
				if (current !== null && current.isConnected && found.contains(current)) return;
				attach(found);
			};

			const observer = new MutationObserver(scan);
			observer.observe(document.body, { childList: true, subtree: true });
			scan();
			return () => {
				observer.disconnect();
				detach();
			};
		}

		/**
		 * Turn one previewed image into an edited one.
		 *
		 * @param image - the lightbox `<img>` that is on screen.
		 * @param copy - active language's copy.
		 * @returns the result the caller reports, or null when cancelled.
		 */
		async function annotatePreview(image, copy) {
			let file;
			try {
				const response = await fetch(image.currentSrc !== "" ? image.currentSrc : image.src, {
					credentials: "same-origin",
					cache: "force-cache",
				});
				if (!response.ok) return null;
				const blob = await response.blob();
				file = new File([blob], fileName(), { type: blob.type === "" ? "image/png" : blob.type });
			} catch {
				return null;
			}
			const meta = {
				mode: "lightbox",
				width: image.naturalWidth,
				height: image.naturalHeight,
			};
			const edited = await openEditor(file, meta, copy, null);
			if (edited === null) return null;
			const next = { ...meta, width: edited.width, height: edited.height };
			if (edited.act === "composer" || edited.act === "copy") {
				const record = composerTarget();
				if (record !== null) return attachInto(record, edited.file, next, copy);
				if (await copyShot(edited.file)) {
					return { ok: true, phase: "done", message: `${copy.copied}${describe(next)}`, meta: next };
				}
				return { ok: false, phase: "error", message: copy.copyFailed, meta: next };
			}
			return { ok: false, phase: "error", message: edited.error ?? copy.failed, meta: next };
		}

		/* ---- _c19.js ---- */
		/**
		 * The screenshot settings, mounted as a settings page section.
		 *
		 * The section owns one empty `<div>`; the panel itself is the same DOM
		 * builder the toolbar used to open inline, so there is exactly one
		 * implementation of the form. Saving keeps the page open and briefly
		 * confirms in the button label.
		 *
		 * @param props - injected `locale` plus the section's own label state.
		 * @returns the section element.
		 */
		function ScreenshotSettingsSection(props) {
			const copy = text(props.locale);
			const host = React.useRef(null);
			React.useEffect(() => {
				const container = host.current;
				if (container === null) return undefined;
				let live = true;
				void openSettings(copy, { container }).then(() => {
					/* the panel resolves when the page unmounts; nothing left to do */
					live = false;
				});
				return () => {
					live = false;
					container.replaceChildren();
				};
			}, [copy]);
			return h(
				"div",
				{
					className: "dsh-shot-section",
					"data-dsh-screenshot": "settings.section",
				},
				h(
					"p",
					{ className: "dsh-shot-section-hint" },
					copy.edHint,
				),
				h("div", { ref: host }),
			);
		}


		/** The active language's copy, defaulting to Chinese when it cannot be read. */
		function text(locale) {
			try {
				const snapshot = locale === undefined || locale === null ? undefined : locale.getLocale();
				const active = snapshot === undefined ? undefined : snapshot.active;
				const id = typeof active === "string" ? active : active === undefined || active === null ? "" : String(active.id ?? "");
				if (id !== "" && !/^zh/iu.test(id)) return TEXT.en;
			} catch {
				/* an unreadable locale keeps the default copy */
			}
			return TEXT.zh;
		}

		/** Error text of an unknown thrown value. */
		function reasonOf(error) {
			return error instanceof Error ? error.message : String(error);
		}

		/** `20261016-203045`, matching the Host's own staging stamp. */
		function stamp() {
			const now = new Date();
			const pad = (value) => String(value).padStart(2, "0");
			return [
				`${String(now.getFullYear())}${pad(now.getMonth() + 1)}${pad(now.getDate())}`,
				`${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`,
			].join("-");
		}

		/** The draft file name the model and the attachment rail both read. */
		function fileName() {
			return `dsh-screenshot-${stamp()}.png`;
		}

		/** Capture description carried by the response header, when present. */
		function readMeta(response) {
			try {
				const raw = response.headers.get("x-screenshot");
				if (raw === null) return null;
				const parsed = JSON.parse(decodeURIComponent(raw));
				return typeof parsed === "object" && parsed !== null ? parsed : null;
			} catch {
				return null;
			}
		}

		/** ` · 1282×821`, or empty when the Host reported no size. */
		function describe(meta) {
			if (meta === null || typeof meta.width !== "number" || typeof meta.height !== "number") return "";
			return ` · ${String(meta.width)}×${String(meta.height)}`;
		}

		/** The staged file path the Host reported, when it sent one. */
		function stagedPath(meta) {
			return meta !== null && typeof meta.path === "string" && meta.path !== "" ? meta.path : "";
		}

		/** One capture request against this package's Host route. */
		async function captureShot(options) {
			const copy = options.copy ?? TEXT.zh;
			const request = options.fetch ?? (typeof fetch === "function" ? fetch : undefined);
			if (request === undefined) return { ok: false, phase: "error", message: copy.partial };

			let response;
			try {
				response = await request(ENDPOINT, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						mode: options.mode ?? MODE_WINDOW,
						...(options.titlePattern === undefined ? {} : { titlePattern: options.titlePattern }),
						...(options.hwnd === undefined || options.hwnd === null ? {} : { hwnd: options.hwnd }),
						/* an explicit false still reaches the Host, so settings.hideDsh is not the only voice */
						...(options.hideDsh === undefined ? {} : { hideDsh: options.hideDsh === true }),
						...(typeof options.delayMs === "number" && options.delayMs > 0 ? { delayMs: options.delayMs } : {}),
					}),
				});
			} catch (error) {
				return { ok: false, phase: "error", message: `${copy.failed}：${reasonOf(error)}` };
			}

			if (response.ok !== true) {
				let detail = `HTTP ${String(response.status)}`;
				try {
					const body = await response.json();
					if (typeof body?.error === "string" && body.error !== "") detail = body.error;
					if (body?.code === "CAPTURE_UNSUPPORTED") detail = copy.unsupported;
					else if (body?.code === "WINDOW_GONE") detail = copy.windowGone;
					else if (body?.code === "WINDOW_NOT_FOUND") detail = copy.windowNotFound;
				} catch {
					/* the status line is the whole answer */
				}
				return { ok: false, phase: "error", message: `${copy.failed}：${detail}` };
			}

			let blob;
			try {
				blob = await response.blob();
			} catch (error) {
				return { ok: false, phase: "error", message: `${copy.failed}：${reasonOf(error)}` };
			}
			if (blob.size === 0) return { ok: false, phase: "error", message: `${copy.failed}：空图像` };

			const meta = readMeta(response);
			const file = new File([blob], fileName(), { type: blob.type === "" ? "image/png" : blob.type });
			return { ok: true, file, meta };
		}

		/** Read the Host's capturable window list. */
		async function fetchWindows(options = {}) {
			const request = options.fetch ?? (typeof fetch === "function" ? fetch : undefined);
			if (request === undefined) throw new Error("fetch is unavailable");
			const controller = typeof AbortController === "function" ? new AbortController() : null;
			const timer = controller === null ? null : setTimeout(() => controller.abort(), WINDOW_LIST_TIMEOUT_MS);
			let response;
			try {
				response = await request(`${ENDPOINT}?windows=1`, {
					method: "GET",
					headers: { accept: "application/json" },
					cache: "no-store",
					...(controller === null ? {} : { signal: controller.signal }),
				});
			} catch (error) {
				if (error instanceof Error && error.name === "AbortError") throw new Error("window list timed out");
				throw error;
			} finally {
				if (timer !== null) clearTimeout(timer);
			}
			if (response.ok !== true) {
				let detail = `HTTP ${String(response.status)}`;
				try {
					const body = await response.json();
					if (typeof body?.error === "string" && body.error !== "") detail = body.error;
				} catch {
					/* the status line is the whole answer */
				}
				throw new Error(detail);
			}
			const body = await response.json();
			if (body?.ok !== true || !Array.isArray(body.windows)) throw new Error("window list returned an invalid result");
			return body.windows;
		}

		/**
		 * Hand one browser file to the composer through the shipped paste intake.
		 * @param file - the captured PNG.
		 * @returns true when a composer editor accepted the synthetic paste.
		 */
		function pasteIntoComposer(file) {
			try {
				if (typeof document === "undefined" || typeof DataTransfer !== "function") return false;
				const editor = document.querySelector(EDITOR_SELECTOR);
				if (editor === null || typeof editor.dispatchEvent !== "function") return false;
				const transfer = new DataTransfer();
				transfer.items.add(file);
				editor.dispatchEvent(new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }));
				return true;
			} catch {
				return false;
			}
		}

		/** Put the captured PNG on the system clipboard. */
		async function copyShot(file) {
			try {
				if (typeof navigator === "undefined" || navigator.clipboard === undefined || typeof ClipboardItem !== "function") return false;
				const type = file.type === "" ? "image/png" : file.type;
				await navigator.clipboard.write([new ClipboardItem({ [type]: file })]);
				return true;
			} catch {
				return false;
			}
		}

		/** Clamp one number into an inclusive range. */
		function clampNumber(value, min, max) {
			return Math.min(Math.max(value, min), max);
		}

		/**
		 * Wait until the closing window picker has been painted away. A capture
		 * request started in the same React event can otherwise include the
		 * picker when the target is DSH itself.
		 * @returns a promise settled after two frames or a short fallback timer.
		 */
		function afterPickerClosed() {
			return new Promise((resolve) => {
				let settled = false;
				const finish = () => {
					if (settled) return;
					settled = true;
					resolve();
				};
				if (typeof requestAnimationFrame !== "function") {
					setTimeout(finish, PICKER_SETTLE_MS);
					return;
				}
				const timer = setTimeout(finish, PICKER_SETTLE_MS + 60);
				requestAnimationFrame(() => requestAnimationFrame(() => {
					clearTimeout(timer);
					finish();
				}));
			});
		}

		/**
		 * Open the full-screen crop overlay for one captured PNG.
		 *
		 * The image is fitted into the viewport; a drag creates a selection in
		 * natural-image pixels, and Enter, the primary button or a double-click
		 * confirms it. The returned File is a new PNG at the selected pixels, so
		 * the composer receives the exact crop the reader saw.
		 *
		 * @param file - the PNG returned by the Host.
		 * @param meta - Host capture metadata, used for the full-image size fallback.
		 * @param copy - active language's crop copy.
		 * @returns the cropped file and its pixel size, or null when canceled.
		 */
		function selectRegion(file, meta, copy) {
			return new Promise((resolve) => {
				if (typeof document === "undefined" || typeof URL === "undefined") {
					resolve(null);
					return;
				}
				const url = URL.createObjectURL(file);
				const previousOverflow = document.body.style.overflow;
				let settled = false;
				let selection = null;
				let drag = null;
				let naturalWidth = typeof meta?.width === "number" && meta.width > 0 ? meta.width : 0;
				let naturalHeight = typeof meta?.height === "number" && meta.height > 0 ? meta.height : 0;

				const overlay = document.createElement("div");
				overlay.className = "dsh-shot-crop";
				overlay.setAttribute("role", "dialog");
				overlay.setAttribute("aria-modal", "true");
				overlay.setAttribute("aria-label", copy.cropTitle);

				const bar = document.createElement("div");
				bar.className = "dsh-shot-crop-bar";
				const title = document.createElement("span");
				title.className = "dsh-shot-crop-title";
				title.textContent = copy.cropTitle;
				const hint = document.createElement("span");
				hint.className = "dsh-shot-crop-hint";
				hint.textContent = copy.cropHint;
				const spacer = document.createElement("span");
				spacer.className = "dsh-shot-crop-spacer";

				const makeButton = (label, primary, onClick) => {
					const button = document.createElement("button");
					button.type = "button";
					button.className = "dsh-shot-crop-btn";
					if (primary) button.dataset.primary = "true";
					button.textContent = label;
					button.addEventListener("click", onClick);
					return button;
				};
				const fullButton = makeButton(copy.cropFull, false, () => useFull());
				const cancelButton = makeButton(copy.cropCancel, false, () => finish(null));
				const useButton = makeButton(copy.cropUse, true, () => { void useSelection(); });
				useButton.disabled = true;
				bar.append(title, hint, spacer, fullButton, cancelButton, useButton);

				const stage = document.createElement("div");
				stage.className = "dsh-shot-crop-stage";
				const frame = document.createElement("div");
				frame.className = "dsh-shot-crop-frame";
				const image = document.createElement("img");
				image.alt = "";
				image.draggable = false;
				const selectionBox = document.createElement("div");
				selectionBox.className = "dsh-shot-crop-sel";
				frame.append(image, selectionBox);
				stage.append(frame);

				const foot = document.createElement("div");
				foot.className = "dsh-shot-crop-foot";
				const sizeLabel = document.createElement("span");
				sizeLabel.className = "dsh-shot-crop-size";
				sizeLabel.textContent = copy.cropPick;
				foot.append(sizeLabel);
				// Keep the action bar away from the top-right native titlebar:
				// DSH's window controls sit above the web content there, so a top
				// bar loses clicks in the middle of its right-hand buttons.
				overlay.append(stage, foot, bar);
				document.body.append(overlay);
				document.body.style.overflow = "hidden";

				const displayRect = () => frame.getBoundingClientRect();
				const naturalOf = (rect) => {
					const display = displayRect();
					if (display.width <= 0 || display.height <= 0 || naturalWidth <= 0 || naturalHeight <= 0) return null;
					const scaleX = naturalWidth / display.width;
					const scaleY = naturalHeight / display.height;
					let x = Math.round(rect.x * scaleX);
					let y = Math.round(rect.y * scaleY);
					let width = Math.round(rect.w * scaleX);
					let height = Math.round(rect.h * scaleY);
					x = clampNumber(x, 0, naturalWidth);
					y = clampNumber(y, 0, naturalHeight);
					width = clampNumber(width, 0, naturalWidth - x);
					height = clampNumber(height, 0, naturalHeight - y);
					if (width < 1 || height < 1) return null;
					return { x, y, width, height };
				};

				const renderSelection = () => {
					if (selection === null || selection.w < 2 || selection.h < 2) {
						selectionBox.style.display = "none";
						useButton.disabled = true;
						sizeLabel.textContent = copy.cropPick;
						return;
					}
					const natural = naturalOf(selection);
					if (natural === null) {
						selectionBox.style.display = "none";
						useButton.disabled = true;
						sizeLabel.textContent = copy.cropPick;
						return;
					}
					selectionBox.style.display = "block";
					selectionBox.style.left = `${String(selection.x)}px`;
					selectionBox.style.top = `${String(selection.y)}px`;
					selectionBox.style.width = `${String(selection.w)}px`;
					selectionBox.style.height = `${String(selection.h)}px`;
					useButton.disabled = false;
					sizeLabel.textContent = `${copy.cropSize} ${String(natural.width)} × ${String(natural.height)}`;
				};

				function finish(result) {
					if (settled) return;
					settled = true;
					window.removeEventListener("keydown", onKey, true);
					window.removeEventListener("resize", onResize);
					document.body.style.overflow = previousOverflow;
					overlay.remove();
					URL.revokeObjectURL(url);
					resolve(result);
				}

				const useFull = () => {
					finish({
						file,
						width: naturalWidth,
						height: naturalHeight,
					});
				};

				const useSelection = async () => {
					if (selection === null) {
						useFull();
						return;
					}
					const natural = naturalOf(selection);
					if (natural === null) {
						useFull();
						return;
					}
					const canvas = document.createElement("canvas");
					canvas.width = natural.width;
					canvas.height = natural.height;
					const context = canvas.getContext("2d");
					if (context === null) {
						useFull();
						return;
					}
					try {
						context.drawImage(
							image,
							natural.x, natural.y, natural.width, natural.height,
							0, 0, natural.width, natural.height,
						);
					} catch {
						sizeLabel.textContent = copy.cropFailed;
						return;
					}
					useButton.disabled = true;
					canvas.toBlob((blob) => {
						if (blob === null) {
							sizeLabel.textContent = copy.cropFailed;
							useButton.disabled = false;
							return;
						}
						const name = typeof file.name === "string" && file.name !== "" ? file.name : "screenshot.png";
						finish({
							file: new File([blob], name, { type: "image/png" }),
							width: natural.width,
							height: natural.height,
						});
					}, "image/png");
				};

				function onKey(event) {
					event.stopPropagation();
					if (event.key === "Escape") {
						event.preventDefault();
						finish(null);
						return;
					}
					if (event.key !== "Enter") return;
					// A focused dialog button handles its own Enter, so the primary
					// button's label and the keyboard stay in agreement.
					if (event.target !== null && typeof event.target === "object" && event.target.tagName === "BUTTON") return;
					event.preventDefault();
					void useSelection();
				}

				function onResize() {
					selection = null;
					renderSelection();
				}

				image.addEventListener("load", () => {
					naturalWidth = image.naturalWidth;
					naturalHeight = image.naturalHeight;
					if (naturalWidth <= 0 || naturalHeight <= 0) {
						sizeLabel.textContent = copy.cropFailed;
						fullButton.disabled = true;
						useButton.disabled = true;
						return;
					}
					sizeLabel.textContent = copy.cropPick;
					fullButton.focus({ preventScroll: true });
				}, { once: true });
				image.addEventListener("error", () => {
					sizeLabel.textContent = copy.cropFailed;
					fullButton.disabled = true;
					useButton.disabled = true;
				}, { once: true });
				image.src = url;

				frame.addEventListener("pointerdown", (event) => {
					if (event.button !== 0) return;
					const display = displayRect();
					if (display.width <= 0 || display.height <= 0) return;
					const x = clampNumber(event.clientX - display.left, 0, display.width);
					const y = clampNumber(event.clientY - display.top, 0, display.height);
					drag = { startX: x, startY: y, display };
					selection = { x, y, w: 0, h: 0 };
					renderSelection();
					try {
						frame.setPointerCapture(event.pointerId);
					} catch {
						/* the pointer still reaches the frame without capture */
					}
					event.preventDefault();
				});
				frame.addEventListener("pointermove", (event) => {
					if (drag === null) return;
					const x = clampNumber(event.clientX - drag.display.left, 0, drag.display.width);
					const y = clampNumber(event.clientY - drag.display.top, 0, drag.display.height);
					selection = {
						x: Math.min(drag.startX, x),
						y: Math.min(drag.startY, y),
						w: Math.abs(x - drag.startX),
						h: Math.abs(y - drag.startY),
					};
					renderSelection();
				});
				const endDrag = () => {
					if (drag === null) return;
					drag = null;
					if (selection !== null && (selection.w < 6 || selection.h < 6)) selection = null;
					renderSelection();
					if (selection === null) fullButton.focus({ preventScroll: true });
					else useButton.focus({ preventScroll: true });
				};
				frame.addEventListener("pointerup", endDrag);
				frame.addEventListener("pointercancel", endDrag);
				frame.addEventListener("dblclick", (event) => {
					event.preventDefault();
					useFull();
				});

				window.addEventListener("keydown", onKey, true);
				window.addEventListener("resize", onResize);
			});
		}

		/**
		 * Admit one captured file into a mounted composer's draft.
		 * @param record - the composer control's services.
		 * @param file - the captured PNG.
		 * @param meta - capture description from the Host.
		 * @param copy - active language's copy.
		 * @returns the result the control renders.
		 */
		function attachInto(record, file, meta, copy) {
			const conversation = record.conversation;
			const inputActions = record.inputActions;
			const canDraft =
				conversation !== undefined &&
				conversation !== null &&
				typeof conversation.createDrafts === "function" &&
				inputActions !== undefined &&
				inputActions !== null &&
				typeof inputActions.addAttachments === "function";
			if (canDraft) {
				let drafts;
				try {
					drafts = conversation.createDrafts(record.sessionId, [file]);
				} catch (error) {
					return { ok: false, phase: "error", message: `${copy.failed}：${reasonOf(error)}`, meta };
				}
				const ids = (Array.isArray(drafts) ? drafts : []).map((draft) => draft.id);
				if (ids.length === 0) return { ok: false, phase: "error", message: copy.partial, meta };
				let admitted = false;
				try {
					admitted = inputActions.addAttachments(ids) !== false;
				} catch (error) {
					return { ok: false, phase: "error", message: `${copy.failed}：${reasonOf(error)}`, meta };
				}
				if (!admitted) {
					try {
						if (typeof conversation.releaseDraftAttachments === "function") {
							conversation.releaseDraftAttachments(Array.isArray(drafts) ? drafts : []);
						}
					} catch {
						/* the draft is already unusable; nothing else to release */
					}
					return { ok: false, phase: "error", message: copy.partial, meta };
				}
				return { ok: true, phase: "done", message: `${copy.done}${describe(meta)}`, meta, where: "draft" };
			}
			if (pasteIntoComposer(file)) return { ok: true, phase: "done", message: `${copy.done}${describe(meta)}`, meta, where: "paste" };
			return { ok: false, phase: "error", message: copy.partial, meta };
		}

		/**
		 * Capture once and deliver the image where it can be used: the mounted
		 * composer's draft when there is one, the clipboard when there is not.
		 * @param options - capture mode, copy and an optional fetch for tests.
		 * @returns the result the calling control renders.
		 */
		async function deliver(options) {
			const copy = options.copy ?? TEXT.zh;
			const record = composerTarget();
			const shot = await captureShot({
				mode: options.mode,
				titlePattern: options.titlePattern,
				hwnd: options.hwnd,
				hideDsh: options.hideDsh === true,
				copy,
				fetch: options.fetch,
			});
			if (shot.ok !== true) return shot;
			let file = shot.file;
			let meta = shot.meta;
			if (options.region === true) {
				const picked = await selectRegion(file, meta, copy);
				if (picked === null) {
					return { ok: false, canceled: true, phase: "idle", message: "", meta };
				}
				file = picked.file;
				meta = {
					...(meta === null || typeof meta !== "object" ? {} : meta),
					...(typeof picked.width === "number" ? { width: picked.width } : {}),
					...(typeof picked.height === "number" ? { height: picked.height } : {}),
				};
			}
			if (record !== null) return attachInto(record, file, meta, copy);
			if (await copyShot(file)) {
				return {
					ok: true,
					phase: "done",
					message: `${copy.copied}${describe(meta)}`,
					detail: copy.copiedHint,
					meta,
					where: "clipboard",
				};
			}
			const path = stagedPath(meta);
			return {
				ok: false,
				phase: "error",
				message: `${copy.copyFailed}${describe(meta)}${path === "" ? "" : ` · ${path}`}`,
				detail: copy.copyFailedHint,
				meta,
			};
		}

		/** The click mode a pointer event selects. */
		function modeOf(event) {
			if (event !== undefined && event !== null) {
				if (event.altKey === true) return MODE_ACTIVE;
				if (event.shiftKey === true) return MODE_SCREEN;
			}
			return MODE_WINDOW;
		}

		/* ------------------------------------------------------------------ */
		/* composer registry, shared chord, and the floating control's position */
		/* ------------------------------------------------------------------ */

		/** Every mounted composer control, in mounting order. */
		const composers = new Set();
		/** The floating control's capture entry point, installed while it is mounted. */
		let floatUi = null;
		/** Whether the shared window listener is installed. */
		let listening = false;

		/** The composer card one mounted control lives in. */
		function cardOf(record) {
			const node = record.node();
			if (node === null) return null;
			try {
				return node.closest(CARD_SELECTOR);
			} catch {
				return null;
			}
		}

		/** Whether the focused element belongs to a dialog, terminal or frame. */
		function blocked() {
			if (typeof document === "undefined") return true;
			const active = document.activeElement;
			if (active === null || active === undefined || typeof active.closest !== "function") return false;
			try {
				return active.closest(BLOCKED_SELECTOR) !== null;
			} catch {
				return false;
			}
		}

		/**
		 * Pick the composer that should receive the image: the one whose card holds
		 * the keyboard focus, otherwise the first visible one, otherwise any.
		 * @returns the chosen record, or null when no composer is mounted.
		 */
		function composerTarget() {
			const active = typeof document === "undefined" ? null : document.activeElement;
			let firstVisible = null;
			for (const record of composers) {
				const node = record.node();
				if (node === null) continue;
				const card = cardOf(record);
				if (card !== null && active !== null && card.contains(active)) return record;
				if (firstVisible === null && node.isConnected !== false && node.offsetParent !== null) firstVisible = record;
			}
			return firstVisible ?? composers.values().next().value ?? null;
		}

		/** The shared keydown handler: the floating control's own action. */
		function onKeyDown(event) {
			if (shortcutsActive) return;
			if (event.code !== SHORTCUT.code || event.ctrlKey !== SHORTCUT.control || event.shiftKey !== SHORTCUT.shift) return;
			if (event.altKey === true || event.metaKey === true || event.repeat === true || event.defaultPrevented === true) return;
			if (event.isComposing === true || blocked()) return;
			event.preventDefault();
			const copy = floatUi === null ? TEXT.zh : floatUi.copy();
			void deliverEdited({ copy }).then((result) => {
				if (result?.ok === false && result?.canceled !== true && result?.message) note(result.message);
			});
		}

		/** Install the shared listener while the floating control is mounted. */
		function retainShortcutListener() {
			if (listening || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
			listening = true;
			window.addEventListener("keydown", onKeyDown, true);
		}

		/** Drop the shared listener once the floating control unmounts. */
		function releaseShortcutListener() {
			if (!listening || floatUi !== null || typeof window === "undefined") return;
			listening = false;
			window.removeEventListener("keydown", onKeyDown, true);
		}

		/** Viewport size with stub-friendly fallbacks. */
		function viewport() {
			const width = typeof window === "undefined" || !Number.isFinite(window.innerWidth) ? 1280 : window.innerWidth;
			const height = typeof window === "undefined" || !Number.isFinite(window.innerHeight) ? 800 : window.innerHeight;
			return { width, height };
		}

		/** Keep the floating control fully inside the viewport. */
		function clampPosition(position) {
			const { width, height } = viewport();
			const maxX = Math.max(EDGE_GAP, width - FLOAT_WIDTH - EDGE_GAP);
			const maxY = Math.max(EDGE_GAP, height - FAB_SIZE - EDGE_GAP);
			const x = Number.isFinite(position?.x) ? position.x : maxX;
			const y = Number.isFinite(position?.y) ? position.y : Math.round(height * 0.45);
			return {
				x: Math.min(Math.max(EDGE_GAP, x), maxX),
				y: Math.min(Math.max(EDGE_GAP, y), maxY),
			};
		}

		/** The remembered anchor, or the default right-edge position. */
		function loadPosition() {
			let stored = null;
			try {
				const raw = typeof window === "undefined" ? null : window.localStorage?.getItem(FLOAT_POSITION_KEY);
				if (typeof raw === "string" && raw !== "") stored = JSON.parse(raw);
			} catch {
				/* an unreadable or corrupt anchor falls back to the default */
			}
			return clampPosition(stored);
		}

		/** Remember the floating control's anchor. */
		function savePosition(position) {
			try {
				if (typeof window !== "undefined") window.localStorage?.setItem(FLOAT_POSITION_KEY, JSON.stringify(position));
			} catch {
				/* persistence is a convenience, never a requirement */
			}
		}

		/** Camera glyph; the floating control asks for a slightly larger one. */
		function CameraIcon(props) {
			const size = Number.isFinite(props?.size) ? props.size : 16;
			return h(
				"svg",
				{ width: size, height: size, viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true" },
				h("path", {
					d: "M3 8.6A2.6 2.6 0 0 1 5.6 6h1.5a1.6 1.6 0 0 0 1.3-.65l.6-.8A1.6 1.6 0 0 1 10.3 3.9h3.4a1.6 1.6 0 0 1 1.3.65l.6.8A1.6 1.6 0 0 0 16.9 6h1.5A2.6 2.6 0 0 1 21 8.6v7.8A2.6 2.6 0 0 1 18.4 19H5.6A2.6 2.6 0 0 1 3 16.4z",
					stroke: "currentColor",
					strokeWidth: 1.7,
					strokeLinejoin: "round",
				}),
				h("circle", { cx: 12, cy: 12.2, r: 3.2, stroke: "currentColor", strokeWidth: 1.7 }),
			);
		}

		/** Busy glyph: an arc that spins while the Host captures. */
		function BusyIcon(props) {
			const size = Number.isFinite(props?.size) ? props.size : 16;
			return h(
				"svg",
				{ width: size, height: size, viewBox: "0 0 24 24", fill: "none", "aria-hidden": "true", className: "dsh-shot-spin" },
				h("path", { d: "M12 3.5a8.5 8.5 0 1 1-6 2.5", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" }),
			);
		}

		/** One capture's in-flight and result state, shared by both controls. */
		function useCaptureState(copy) {
			const [state, setState] = React.useState({ phase: "idle", message: "", detail: "" });
			const timer = React.useRef(null);
			const busy = React.useRef(false);

			const clearTimer = () => {
				if (timer.current !== null) {
					clearTimeout(timer.current);
					timer.current = null;
				}
			};

			const run = React.useCallback(
				async (mode, region = false, target = undefined) => {
					if (busy.current === true) return;
					busy.current = true;
					clearTimer();
					setState({ phase: "busy", message: "", detail: "" });
					let result;
					try {
						result = await deliverEdited({
							mode: region === true ? MODE_SCREEN : mode,
							region: region === true,
							copy,
							hwnd: target === undefined || target === null ? undefined : target.hwnd,
							/* Only a chosen target pins hiding; otherwise the settings decide,
							   so a plain capture still respects hideDsh from settings.json. */
							hideDsh: target === undefined || target === null ? undefined : target.hideDsh === true,
						});
					} catch (error) {
						result = { ok: false, phase: "error", message: `${copy.failed}：${reasonOf(error)}` };
					} finally {
						busy.current = false;
					}
					if (result.canceled === true) {
						setState({ phase: "idle", message: "", detail: "" });
						return;
					}
					setState({ phase: result.ok === true ? "done" : "error", message: result.message, detail: result.detail ?? "" });
					timer.current = setTimeout(() => {
						timer.current = null;
						setState({ phase: "idle", message: "", detail: "" });
					}, NOTE_MS);
				},
				[copy],
			);

			React.useEffect(() => () => clearTimer(), []);

			/** Surface a one-off message through the same bubble the capture flow uses. */
			const notify = React.useCallback((message) => {
				if (typeof message !== "string" || message === "") return;
				clearTimer();
				setState({ phase: "error", message, detail: "" });
				timer.current = setTimeout(() => {
					timer.current = null;
					setState({ phase: "idle", message: "", detail: "" });
				}, NOTE_MS);
			}, []);

			return { state, run, notify };
		}

		/**
		 * The floating window chooser: a fixed panel anchored to one control,
		 * refreshed from the Host each time it opens. Arrow keys move through the
		 * list, Home/End jump to its ends, and Escape closes it.
		 */
		function WindowPicker(props) {
			const copy = props.copy;
			const [phase, setPhase] = React.useState("loading");
			const [windows, setWindows] = React.useState([]);
			const [error, setError] = React.useState("");
			const [reload, setReload] = React.useState(0);
			const [measuredHeight, setMeasuredHeight] = React.useState(0);
			const panel = React.useRef(null);

			const readAnchor = React.useCallback(() => {
				const node = props.anchor;
				if (node === null || node === undefined || typeof node.getBoundingClientRect !== "function") return null;
				const rect = node.getBoundingClientRect();
				return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
			}, [props.anchor]);
			const [anchorRect, setAnchorRect] = React.useState(readAnchor);

			React.useEffect(() => {
				let active = true;
				setPhase("loading");
				setError("");
				setWindows([]);
				Promise.resolve()
					.then(() => props.listWindows())
					.then((list) => {
						if (!active) return;
						setWindows(Array.isArray(list) ? list : []);
						setPhase("ready");
					})
					.catch((reason) => {
						if (!active) return;
						const detail = reasonOf(reason);
						const message = /timed out|timeout|aborted/i.test(detail)
							? copy.windowTimeout
							: /invalid result/i.test(detail)
								? copy.windowHostOld
								: detail;
						setError(message);
						setPhase("error");
					});
				return () => { active = false; };
			}, [props.listWindows, reload, copy.windowTimeout]);

			// Keep the panel next to its trigger if the page scrolls or resizes.
			React.useEffect(() => {
				const update = () => setAnchorRect(readAnchor());
				const onScroll = (event) => {
					try {
						if (panel.current !== null && event.target instanceof Node && panel.current.contains(event.target)) return;
					} catch {
						/* an unreadable target still moves the anchor */
					}
					update();
				};
				document.addEventListener("scroll", onScroll, true);
				window.addEventListener("resize", update);
				update();
				return () => {
					document.removeEventListener("scroll", onScroll, true);
					window.removeEventListener("resize", update);
				};
			}, [readAnchor]);

			React.useEffect(() => {
				const panelNode = panel.current;
				const onPointerDown = (event) => {
					if (panel.current !== null && panel.current.contains(event.target)) return;
					const anchorNode = props.anchor;
					if (anchorNode !== null && anchorNode !== undefined && typeof anchorNode.contains === "function" && anchorNode.contains(event.target)) return;
					props.onClose();
				};
				const onKey = (event) => {
					if (event.key !== "Escape") return;
					event.preventDefault();
					event.stopPropagation();
					props.onClose();
				};
				document.addEventListener("pointerdown", onPointerDown, true);
				window.addEventListener("keydown", onKey, true);
				if (panel.current !== null) panel.current.focus({ preventScroll: true });
				return () => {
					document.removeEventListener("pointerdown", onPointerDown, true);
					window.removeEventListener("keydown", onKey, true);
					const active = document.activeElement;
					const focusWasInside = active === null || active === document.body || (panelNode !== null && panelNode.contains(active));
					if (focusWasInside) {
						const anchorNode = props.anchor;
						if (anchorNode !== null && anchorNode !== undefined && typeof anchorNode.focus === "function" && anchorNode.isConnected !== false) {
							anchorNode.focus({ preventScroll: true });
						}
					}
				};
			}, [props.onClose, props.anchor]);

			React.useEffect(() => {
				if (phase !== "ready" || windows.length === 0) return;
				const first = panel.current === null ? null : panel.current.querySelector(".dsh-shot-picker-row");
				if (first !== null && typeof first.focus === "function") first.focus({ preventScroll: true });
			}, [phase, windows.length]);

			React.useLayoutEffect(() => {
				const node = panel.current;
				if (node === null) return;
				const height = node.offsetHeight;
				if (height > 0) setMeasuredHeight((current) => (current === height ? current : height));
			}, [phase, windows.length, error]);

			const focusRow = (index) => {
				const node = panel.current;
				if (node === null) return;
				const rows = node.querySelectorAll(".dsh-shot-picker-row");
				if (rows.length === 0) return;
				const bounded = ((index % rows.length) + rows.length) % rows.length;
				rows[bounded].focus({ preventScroll: true });
			};
			const onPanelKeyDown = (event) => {
				const node = panel.current;
				if (node === null) return;
				if (event.key === "Tab") {
					const focusables = Array.from(node.querySelectorAll("button:not([disabled])"));
					if (focusables.length === 0) return;
					const first = focusables[0];
					const last = focusables[focusables.length - 1];
					const active = document.activeElement;
					if (event.shiftKey && (active === first || active === node)) {
						event.preventDefault();
						last.focus({ preventScroll: true });
					} else if (!event.shiftKey && active === last) {
						event.preventDefault();
						first.focus({ preventScroll: true });
					}
					return;
				}
				if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
				event.preventDefault();
				event.stopPropagation();
				const rows = Array.from(node.querySelectorAll(".dsh-shot-picker-row"));
				if (rows.length === 0) return;
				const active = document.activeElement;
				const index = rows.indexOf(active);
				if (event.key === "Home") focusRow(0);
				else if (event.key === "End") focusRow(rows.length - 1);
				else if (event.key === "ArrowDown") focusRow(index < 0 ? 0 : index + 1);
				else focusRow(index < 0 ? rows.length - 1 : index - 1);
			};

			const edge = 8;
			const viewportWidth = typeof window === "undefined" ? 1280 : window.innerWidth;
			const viewportHeight = typeof window === "undefined" ? 800 : window.innerHeight;
			const width = Math.max(200, Math.min(320, viewportWidth - edge * 2));
			const maxHeight = Math.min(430, Math.max(160, viewportHeight - edge * 2));
			const rect = anchorRect ?? {
				left: viewportWidth - width - edge,
				top: 48,
				right: viewportWidth - edge,
				bottom: 80,
				width,
				height: 32,
			};
			// Use the measured height so a long list never grows past the viewport;
			// the estimate covers the first frame before layout is measured.
			const estimatedHeight = Math.min(maxHeight, 120 + windows.length * 46);
			const panelHeight = measuredHeight > 0 ? measuredHeight : estimatedHeight;
			const left = Math.max(edge, Math.min(rect.right - width, viewportWidth - width - edge));
			let top = rect.bottom + 8;
			if (top + panelHeight > viewportHeight - edge) {
				const above = rect.top - panelHeight - 8;
				top = above >= edge ? above : viewportHeight - panelHeight - edge;
			}
			top = Math.max(edge, Math.min(top, viewportHeight - panelHeight - edge));
			const style = {
				left: `${String(left)}px`,
				top: `${String(top)}px`,
				width: `${String(width)}px`,
				maxHeight: `${String(maxHeight)}px`,
			};

			const rows = windows.map((win) => {
				const meta = [
					win.process || "?",
					`${String(win.width)}×${String(win.height)}`,
					win.dsh ? copy.windowDsh : "",
					win.minimized ? copy.windowMinimized : "",
				].filter((part) => part !== "").join(" · ");
				return h(
					"button",
					{
						key: String(win.hwnd),
						type: "button",
						className: "dsh-shot-picker-row",
						role: "menuitem",
						title: `${win.title}\n${meta}`,
						"data-hwnd": String(win.hwnd),
						onClick: () => props.onPick(win),
					},
					h("span", { className: "dsh-shot-picker-row-title" }, win.title),
					h(
						"span",
						{ className: "dsh-shot-picker-row-meta" },
						h("span", null, win.process || "?"),
						h("span", null, `${String(win.width)}×${String(win.height)}`),
						win.dsh ? h("span", { className: "dsh-shot-picker-badge" }, copy.windowDsh) : null,
						win.minimized ? h("span", { className: "dsh-shot-picker-badge" }, copy.windowMinimized) : null,
					),
				);
			});

			const body = phase === "loading"
				? h("div", { className: "dsh-shot-picker-note" }, copy.windowLoading)
				: phase === "error"
					? h(
						"div",
						{ className: "dsh-shot-picker-note dsh-shot-picker-error" },
						`${copy.windowFailed}：${error}`,
						h(
							"button",
							{
								type: "button",
								className: "dsh-shot-picker-act dsh-shot-picker-retry",
								onClick: () => setReload((value) => value + 1),
							},
							copy.windowRetry,
						),
					)
					: windows.length === 0
						? h(
							"div",
							{ className: "dsh-shot-picker-note" },
							copy.windowEmpty,
							h(
								"button",
								{
									type: "button",
									className: "dsh-shot-picker-act dsh-shot-picker-retry",
									onClick: () => setReload((value) => value + 1),
								},
								copy.windowRefresh,
							),
						)
						: h("div", { className: "dsh-shot-picker-list", role: "menu", "aria-label": copy.windowPicker }, rows);

			return ReactDOM.createPortal(
				h(
					"div",
					{
						ref: panel,
						className: "dsh-shot-picker",
						style,
						role: "dialog",
						"aria-label": copy.windowPicker,
						"aria-busy": phase === "loading",
						"data-phase": phase,
						tabIndex: -1,
						onKeyDown: onPanelKeyDown,
					},
					h(
						"div",
						{ className: "dsh-shot-picker-head" },
						h("span", { className: "dsh-shot-picker-title" }, copy.windowPicker),
						phase === "ready" ? h("span", { className: "dsh-shot-picker-count" }, String(windows.length)) : null,
						h(
							"button",
							{
								type: "button",
								className: "dsh-shot-picker-act",
								title: copy.windowRefresh,
								disabled: phase === "loading",
								onClick: () => setReload((value) => value + 1),
							},
							copy.windowRefresh,
						),
						h(
							"button",
							{
								type: "button",
								className: "dsh-shot-picker-act",
								title: copy.windowClose,
								"aria-label": copy.windowClose,
								onClick: () => props.onClose(),
							},
							"✕",
						),
					),
					body,
					h("div", { className: "dsh-shot-picker-note", style: { paddingTop: 0, fontSize: 11, opacity: 0.55 } }, copy.windowHint),
				),
				document.body,
			);
		}

		/**
		 * The composer tool-row control: the original inline camera button.
		 * @param props - standard composer props (sessionId, inputActions) plus this
		 * plugin's own `conversation` and `locale` injection.
		 */
		function ScreenshotButton(props) {
			const copy = text(props.locale);
			const { state, run } = useCaptureState(copy);
			const button = React.useRef(null);
			const caret = React.useRef(null);
			const [picker, setPicker] = React.useState(null);

			React.useEffect(() => {
				const record = {
					node: () => button.current,
					conversation: props.conversation,
					sessionId: props.sessionId,
					inputActions: props.inputActions,
				};
				composers.add(record);
				return () => composers.delete(record);
			}, [props.conversation, props.sessionId, props.inputActions]);

			const closePicker = React.useCallback(() => setPicker(null), []);
			const openPicker = (event) => {
				if (event !== undefined && event !== null) event.preventDefault();
				const node = caret.current ?? button.current;
				if (node === null) return;
				setPicker((current) => (current === null ? node : null));
			};
			const pickWindow = (win) => {
				setPicker(null);
				// Let React remove the popover before the Host reads pixels.
				void afterPickerClosed().then(() => run(MODE_WINDOW, false, { hwnd: win.hwnd, hideDsh: win.dsh !== true }));
			};
			const openMenu = (event) => {
				event.preventDefault();
				if (state.phase === "busy") return;
				openPicker(event);
			};

			const tooltip = `${copy.action}\n${copy.hint}\n${copy.windowHint}${state.message === "" ? "" : `\n${state.message}`}`;
			return h(
				"span",
				{ style: { display: "contents" } },
				h(
					"button",
					{
						ref: button,
						type: "button",
						className: "dsh-shot-btn",
						"data-phase": state.phase,
						"data-dsh-screenshot": ENTRY_ID,
						disabled: state.phase === "busy",
						title: tooltip,
						"aria-label": copy.action,
						onMouseDown: (event) => event.preventDefault(),
						onContextMenu: openMenu,
						onClick: (event) => {
							/* a plain click uses the configured default mode */
							const modified = event.shiftKey === true || event.altKey === true;
							const mode = modified ? modeOf(event) : undefined;
							/* modifiers decide hiding per click; a plain click lets settings.hideDsh speak */
							void run(mode, event.shiftKey === true, modified && mode === MODE_SCREEN ? { hideDsh: true } : undefined);
						},
					},
					state.phase === "busy" ? h(BusyIcon, null) : h(CameraIcon, null),
				),
				h(
					"button",
					{
						ref: caret,
						type: "button",
						className: "dsh-shot-caret",
						"data-dsh-screenshot": `${ENTRY_ID}.picker`,
						disabled: state.phase === "busy",
						title: copy.windowPicker,
						"aria-label": copy.windowPicker,
						"aria-haspopup": "dialog",
						"aria-expanded": picker !== null,
						onMouseDown: (event) => event.preventDefault(),
						onContextMenu: openMenu,
						onClick: openPicker,
					},
					"▾",
				),
				h(
					"button",
					{
						type: "button",
						className: "dsh-shot-aux",
						"data-dsh-screenshot": `${ENTRY_ID}.record`,
						disabled: state.phase === "busy",
						title: copy.edRecord,
						"aria-label": copy.edRecord,
						onMouseDown: (event) => event.preventDefault(),
						onClick: (event) => {
							event.preventDefault();
							if (typeof props.record === "function") void props.record();
						},
					},
					"●",
				),
				state.message === "" ? null : h("span", { className: "dsh-shot-note", "data-phase": state.phase }, state.message),
				picker === null ? null : h(WindowPicker, {
					copy,
					anchor: picker,
					listWindows: props.listWindows,
					onPick: pickWindow,
					onClose: closePicker,
				}),
			);
		}

		/**
		 * The frame-wide floating control: camera button, drag-to-move, transient
		 * result bubble, and the shared `Ctrl+Shift+S` chord.
		 * @param props - this plugin's `locale` injection.
		 */
		function FloatingShot(props) {
			const copy = text(props.locale);
			const { state, run, notify } = useCaptureState(copy);
			const button = React.useRef(null);
			const caret = React.useRef(null);
			const [picker, setPicker] = React.useState(null);
			const drag = React.useRef(null);
			const dragged = React.useRef(false);
			const [position, setPosition] = React.useState(loadPosition);
			/** The live anchor: handlers read this, so a drag never depends on a stale render. */
			const anchor = React.useRef(position);
			/** Move the control and mirror the anchor for the next handler call. */
			const moveTo = (next) => {
				anchor.current = next;
				setPosition(next);
			};

			React.useEffect(() => {
				floatUi = { run, notify, copy: () => copy };
				retainShortcutListener();
				return () => {
					floatUi = null;
					releaseShortcutListener();
				};
			}, [run, notify, copy]);

			React.useEffect(() => {
				if (typeof window === "undefined" || typeof window.addEventListener !== "function") return undefined;
				const onResize = () => moveTo(clampPosition(anchor.current));
				window.addEventListener("resize", onResize);
				return () => window.removeEventListener("resize", onResize);
			}, []);

			const onPointerDown = (event) => {
				if (event.button !== 0) return;
				dragged.current = false;
				drag.current = { x: event.clientX, y: event.clientY, originX: anchor.current.x, originY: anchor.current.y };
				try {
					event.currentTarget.setPointerCapture(event.pointerId);
				} catch {
					/* capture is an optimization; the listeners still see the move */
				}
			};
			const onPointerMove = (event) => {
				const record = drag.current;
				if (record === null) return;
				const dx = event.clientX - record.x;
				const dy = event.clientY - record.y;
				if (!dragged.current && Math.abs(dx) <= DRAG_THRESHOLD && Math.abs(dy) <= DRAG_THRESHOLD) return;
				dragged.current = true;
				moveTo(clampPosition({ x: record.originX + dx, y: record.originY + dy }));
			};
			const onPointerUp = () => {
				if (drag.current !== null && dragged.current) savePosition(anchor.current);
				drag.current = null;
			};
			const closePicker = React.useCallback(() => setPicker(null), []);
			const openPicker = (event) => {
				if (event !== undefined && event !== null) {
					event.preventDefault();
					event.stopPropagation();
				}
				const node = caret.current ?? button.current;
				if (node === null) return;
				setPicker((current) => (current === null ? node : null));
			};
			const pickWindow = (win) => {
				setPicker(null);
				// Let React remove the popover before the Host reads pixels.
				void afterPickerClosed().then(() => run(MODE_WINDOW, false, { hwnd: win.hwnd, hideDsh: win.dsh !== true }));
			};
			const onContextMenu = (event) => {
				event.preventDefault();
				event.stopPropagation();
				if (state.phase === "busy") return;
				openPicker(event);
			};
			const onClick = (event) => {
				if (dragged.current) {
					dragged.current = false;
					return;
				}
				/* no modifier keeps whatever the settings call the default mode */
				const modified = event.shiftKey === true || event.altKey === true;
				const mode = modified ? modeOf(event) : undefined;
				/* modifiers decide hiding per click; a plain click lets settings.hideDsh speak */
				void run(mode, event.shiftKey === true, modified && mode === MODE_SCREEN ? { hideDsh: true } : undefined);
			};

			const tooltip = `${copy.floatHint}\n${copy.windowHint}${state.message === "" ? "" : `\n${state.message}`}${state.detail === "" ? "" : `（${state.detail}）`}`;
			return h(
				"div",
				{ className: "dsh-shot-float", style: { left: `${String(position.x)}px`, top: `${String(position.y)}px` } },
				state.message === "" ? null : h("span", { className: "dsh-shot-bubble", "data-phase": state.phase }, state.message),
				h(
					"button",
					{
						ref: button,
						type: "button",
						className: "dsh-shot-fab",
						"data-phase": state.phase,
						"data-dsh-screenshot": FLOAT_ID,
						disabled: state.phase === "busy",
						title: tooltip,
						"aria-label": copy.floatAction,
						onMouseDown: (event) => event.preventDefault(),
						onContextMenu,
						onPointerDown,
						onPointerMove,
						onPointerUp,
						onPointerCancel: onPointerUp,
						onClick,
					},
					state.phase === "busy" ? h(BusyIcon, { size: 18 }) : h(CameraIcon, { size: 18 }),
				),
				h(
					"button",
					{
						ref: caret,
						type: "button",
						className: "dsh-shot-fab dsh-shot-fab-caret",
						disabled: state.phase === "busy",
						title: copy.windowPicker,
						"aria-label": copy.windowPicker,
						"aria-haspopup": "dialog",
						"aria-expanded": picker !== null,
						onMouseDown: (event) => event.preventDefault(),
						onContextMenu: (event) => { event.preventDefault(); },
						onClick: openPicker,
					},
					"▾",
				),
				h(
					"button",
					{
						type: "button",
						className: "dsh-shot-fab dsh-shot-fab-aux",
						disabled: state.phase === "busy",
						title: copy.edRecord,
						"aria-label": copy.edRecord,
						onMouseDown: (event) => event.preventDefault(),
						onClick: (event) => {
							event.preventDefault();
							if (typeof props.record === "function") void props.record();
						},
					},
					"●",
				),
				picker === null ? null : h(WindowPicker, {
					copy,
					anchor: picker,
					listWindows: props.listWindows,
					onPick: pickWindow,
					onClose: closePicker,
				}),
			);
		}

		/** Required client services. */
		const inject = ["slots", "conversation", "locale", "shortcuts"];

		/**
		 * Install the two controls, the editor styles and the shortcuts.
		 * @param ctx - the browser plugin context.
		 */
		function apply(ctx) {
			ctx.effect(
				() => {
					const style = document.createElement("style");
					style.setAttribute("data-dsh-plugin", "screenshot");
					style.textContent = `${CSS}\n${EDITOR_CSS}\n${EDITOR_CSS_EXTRA}`;
					document.head.appendChild(style);
					return () => style.remove();
				},
				"screenshot: styles",
			);

			/* poll the optional global-hotkey helper when it is switched on */
			ctx.effect(() => {
				let stop = null;
				void (async () => {
					try {
						const response = await fetch(`${ENDPOINT}?settings=1`, {
							credentials: "same-origin",
							cache: "no-store",
						});
						if (!response.ok) return;
						const payload = await response.json();
						if (payload?.settings?.globalHotkeyEnabled === true) {
							stop = startHotkeyPoll(text(ctx.locale));
						}
					} catch {
						/* settings unavailable — global hotkey simply stays off */
					}
				})();
				return () => {
					if (stop !== null) stop();
				};
			}, "screenshot: hotkey poll");

			/* "annotate" appears on every enlarged image in the conversation */
			ctx.effect(() => startLightboxAnnotate(text(ctx.locale)), "screenshot: lightbox annotate");

			/* the settings live in the settings dialog, not on the toolbar */
			ctx.slots.inject("settings.section", () =>
				ctx.slots.register(
					{
						name: "settings.section",
						id: "screenshot",
						order: 40,
						label: () => text(ctx.locale).edSettings,
						inject: () => ({ locale: ctx.locale }),
					},
					ScreenshotSettingsSection,
				),
			);

			ctx.slots.inject("shell.overlay", () =>
				ctx.slots.register(
					{
						name: "shell.overlay",
						id: FLOAT_ID,
						order: FLOAT_ORDER,
						label: () => text(ctx.locale).floatAction,
						inject: () => ({
							locale: ctx.locale,
							listWindows: fetchWindows,
							record: () => recordFlow(text(ctx.locale), null),
						}),
					},
					FloatingShot,
				),
			);

			ctx.slots.inject("conversation.input.left", () =>
				ctx.slots.register(
					{
						name: "conversation.input.left",
						id: ENTRY_ID,
						order: ENTRY_ORDER,
						label: () => text(ctx.locale).action,
						inject: () => ({
							conversation: ctx.conversation,
							locale: ctx.locale,
							listWindows: fetchWindows,
							record: () => recordFlow(text(ctx.locale), null),
						}),
					},
					ScreenshotButton,
				),
			);

			if (ctx.shortcuts !== undefined && typeof ctx.shortcuts.register === "function") {
				shortcutsActive = true;
				/** One handled-command wrapper: the run only fires when nothing else owns it. */
				const command = (id, label, defaults, run) => ({
					id,
					label: () => label,
					aliases: [label],
					defaults,
					regions: ["page", "editable"],
					// A screenshot tool has to work with a dialog open too, so any modal that
					// does not claim a shortcut scope of its own ("other") is allowed through.
					modals: ["other"],
					resolve: () => ({ status: "handled", run }),
				});
				ctx.effect(
					() =>
						ctx.shortcuts.register(
							command(
								"screenshot.capture",
								text(ctx.locale).action,
								{
									"desktop:windows": { code: "KeyA", modifiers: ["shift", "alt"] },
									"web:windows": { code: "KeyS", modifiers: ["control", "shift"] },
								},
								() => {
									void deliverEdited({ copy: text(ctx.locale) });
								},
							),
						),
					"screenshot: shortcut capture",
				);
				ctx.effect(
					() =>
						ctx.shortcuts.register(
							command("screenshot.record", text(ctx.locale).edRecord, {}, () => {
								void recordFlow(text(ctx.locale), null);
							}),
						),
					"screenshot: shortcut record",
				);
				ctx.effect(
					() =>
						ctx.shortcuts.register(
							command("screenshot.pinLast", text(ctx.locale).edPinLast, {}, () => {
								void pinLast(text(ctx.locale));
							}),
						),
					"screenshot: shortcut pin last",
				);
			}

			/* keyboard fallback keeps working when the shortcuts service is absent */
			if (ctx.shortcuts === undefined) {
				ctx.effect(() => {
					const onKey = (event) => {
						if (event.defaultPrevented || event.repeat) return;
						const target = event.target;
						if (target instanceof HTMLElement && target.closest(BLOCKED_SELECTOR) !== null) return;
						if (event.ctrlKey && event.shiftKey && event.code === SHORTCUT.code) {
							event.preventDefault();
							void deliverEdited({ copy: text(ctx.locale) });
						}
					};
					window.addEventListener("keydown", onKey, true);
					return () => window.removeEventListener("keydown", onKey, true);
				}, "screenshot: key fallback");
			}
		}

exports.deliverEdited = deliverEdited;
exports.openEditor = openEditor;
exports.openEditorManually = openEditorManually;
exports.openRecordPicker = openRecordPicker;
exports.runRecordControl = runRecordControl;
exports.recordFlow = recordFlow;
exports.openSettings = openSettings;
exports.pinLast = pinLast;
exports.startLightboxAnnotate = startLightboxAnnotate;
exports.annotatePreview = annotatePreview;
exports.ScreenshotSettingsSection = ScreenshotSettingsSection;
		exports.ENTRY_ID = ENTRY_ID;
		exports.FLOAT_ID = FLOAT_ID;
		exports.ENDPOINT = ENDPOINT;
		exports.ScreenshotButton = ScreenshotButton;
		exports.FloatingShot = FloatingShot;
		exports.captureShot = captureShot;
		exports.attachInto = attachInto;
		exports.deliver = deliver;
		exports.copyShot = copyShot;
		exports.fetchWindows = fetchWindows;
		exports.selectRegion = selectRegion;
		exports.afterPickerClosed = afterPickerClosed;
		exports.CSS = CSS;
		exports.WindowPicker = WindowPicker;
		exports.composerTarget = composerTarget;
		exports.pasteIntoComposer = pasteIntoComposer;
		exports.modeOf = modeOf;
		exports.text = text;
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	},
});


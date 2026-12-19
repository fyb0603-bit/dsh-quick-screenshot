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
				edHintSelect: "拖动标注可移动 · 拖动手柄调整大小 · Delete 删除 · 滚轮缩放",
				edHintText: "点击图片输入文字 · Enter 确认 · Shift+Enter 换行 · Esc 取消",
				edHintDraw: "拖动框选或绘制标注 · 拖动手柄调整选区 · 滚轮缩放 · 空格拖动画布",
				edZoomIn: "放大",
				edZoomOut: "缩小",
				edZoomReset: "重置为 100%",
				edFit: "适应窗口",
				edDone: "完成",
				edCancel: "取消",
				edCopy: "复制",
				edSave: "保存",
				edPin: "钉在屏幕上",
				edOcr: "提取文字",
				edOcrDone: "文字已复制到剪贴板",
				edOcrEmpty: "没有识别到文字",
				edOcrNotCopied: "文字已识别，但复制到剪贴板失败",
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
				edToolSelect: "选择",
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
				edGroupCapture: "截图",
				edGroupSave: "保存",
				edGroupHotkey: "全局快捷键",
				edDescDefaultMode: "按下截图按钮或快捷键时使用的取图方式",
				edDescDelay: "0 到 10000 毫秒，0 表示立即截取",
				edDescHideDsh: "截取前把窗口收进托盘，避免把自己拍进去",
				edDescSnap: "框选时自动贴合窗口边界",
				edDescFormat: "PNG 无损，JPG 体积更小",
				edDescSaveDir: "留空则保存到系统图片目录",
				edDescNamePattern: "支持 {date}、{time}、{index} 占位符",
				edDescCopyAfterSave: "保存后同时写入剪贴板",
				edDescHotkeyEnabled: "在任意窗口下都能触发截图",
			},
			en: {
				edTitle: "Edit screenshot",
				edHint: "Drag to select; pick a tool to annotate; Enter accepts, Esc cancels",
				edHintSelect: "Drag to move · Handles resize · Delete removes · Scroll to zoom",
				edHintText: "Click the image to type · Enter confirms · Shift+Enter newline · Esc cancels",
				edHintDraw: "Drag to select or draw · Handles adjust the region · Scroll zooms · Space+drag pans",
				edZoomIn: "Zoom in",
				edZoomOut: "Zoom out",
				edZoomReset: "Reset to 100%",
				edFit: "Fit to window",
				edDone: "Done",
				edCancel: "Cancel",
				edCopy: "Copy",
				edSave: "Save",
				edPin: "Pin on screen",
				edOcr: "Extract text",
				edOcrDone: "Text copied to the clipboard",
				edOcrEmpty: "No text was recognised",
				edOcrNotCopied: "Text recognised, but copying to the clipboard failed",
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
				edToolSelect: "Select",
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
				edGroupCapture: "Capture",
				edGroupSave: "Saving",
				edGroupHotkey: "Global hotkey",
				edDescDefaultMode: "How a shot is taken when you press the button or the hotkey",
				edDescDelay: "0 to 10000 ms; 0 captures immediately",
				edDescHideDsh: "Tuck the window away before capturing so it stays out of the shot",
				edDescSnap: "Snap the selection to window edges while dragging",
				edDescFormat: "PNG is lossless; JPG is smaller",
				edDescSaveDir: "Empty saves into the system Pictures folder",
				edDescNamePattern: "Supports {date}, {time} and {index} placeholders",
				edDescCopyAfterSave: "Also write the shot to the clipboard",
				edDescHotkeyEnabled: "Triggers the capture from any window",
			},
		};
		Object.assign(TEXT.zh, EDITOR_TEXT.zh);
		Object.assign(TEXT.en, EDITOR_TEXT.en);

		/** Editor styles, appended to the shipped stylesheet. */
		const EDITOR_CSS = `
/* ── Screenshot editor · v2 (full-screen, dark, docked toolbar) ───────── */
.dsh-shot-ed { --ed-accent:#0a84ff; --ed-accent-soft:rgba(10,132,255,.22); --ed-panel:rgba(30,32,40,.94);
  --ed-line:rgba(255,255,255,.10); --ed-muted:rgba(235,240,255,.58); position:fixed; inset:0; z-index:2147483000;
  overflow:hidden; color:#f5f7fb; font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;
  user-select:none; -webkit-user-select:none;
  background:radial-gradient(1200px 700px at 50% 32%, #1a1f2b 0%, #0d1017 62%, #090b10 100%); }
.dsh-shot-ed *, .dsh-shot-ed *::before, .dsh-shot-ed *::after { box-sizing:border-box; }

/* top info bar */
.dsh-shot-ed-bar { position:absolute; left:0; right:0; top:0; height:56px; z-index:6; display:flex; align-items:center;
  gap:10px; padding:0 20px; pointer-events:none;
  background:linear-gradient(to bottom, rgba(6,8,12,.55), rgba(6,8,12,0)); }
.dsh-shot-ed-brand { flex:none; width:28px; height:28px; border-radius:8px; display:inline-flex; align-items:center;
  justify-content:center; color:#fff; background:linear-gradient(145deg,#2b96ff,#0a6cf0);
  box-shadow:0 4px 12px rgba(10,132,255,.35), inset 0 1px 0 rgba(255,255,255,.25); }
.dsh-shot-ed-brand svg { width:16px; height:16px; display:block; }
.dsh-shot-ed-title { flex:none; font-size:13px; font-weight:600; letter-spacing:.2px; color:rgba(255,255,255,.94); }
.dsh-shot-ed-hint { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); max-width:46vw; overflow:hidden;
  text-overflow:ellipsis; white-space:nowrap; padding:5px 12px; border-radius:999px; font-size:12px; line-height:1.35;
  color:var(--ed-muted); background:rgba(255,255,255,.055); border:1px solid rgba(255,255,255,.07); }
.dsh-shot-ed-info { margin-left:auto; flex:none; padding:5px 11px; border-radius:8px; font-size:12px; font-weight:500;
  font-variant-numeric:tabular-nums; color:rgba(255,255,255,.82); background:rgba(255,255,255,.06);
  border:1px solid rgba(255,255,255,.07); }
.dsh-shot-ed-gap { flex:1 1 14px; }

/* stage + transformed frame */
.dsh-shot-ed-stage { position:absolute; left:0; right:0; top:56px; bottom:128px; z-index:1; display:flex;
  align-items:center; justify-content:center; overflow:hidden; touch-action:none; cursor:default; }
.dsh-shot-ed-frame { position:relative; flex:none; align-self:center; transform-origin:center center; background:#05070b;
  border-radius:5px; cursor:crosshair; will-change:transform;
  box-shadow:0 24px 70px rgba(0,0,0,.6), 0 0 0 1px rgba(255,255,255,.09); }
.dsh-shot-ed-frame img.dsh-shot-ed-img { display:block; width:100%; height:100%; max-width:none; max-height:none;
  border-radius:5px; pointer-events:none; -webkit-user-drag:none; user-select:none; }
.dsh-shot-ed-canvas { position:absolute; left:0; top:0; pointer-events:none; border-radius:5px; }
.dsh-shot-ed-sel { position:absolute; display:none; z-index:3; border:var(--ed-hair,1.5px) solid #3d9bff; border-radius:1px;
  background:transparent; box-shadow:0 0 0 99999px rgba(4,6,11,.58); pointer-events:none; }
.dsh-shot-ed-obj { position:absolute; display:none; z-index:5; border:var(--ed-hair,1.5px) dashed rgba(255,255,255,.92);
  border-radius:2px; pointer-events:none; box-shadow:0 0 0 1px rgba(0,0,0,.22); }
.dsh-shot-ed-handle { position:absolute; width:10px; height:10px; margin:-5px 0 0 -5px; border-radius:50%;
  background:#fff; border:1.5px solid var(--ed-accent); box-shadow:0 1px 4px rgba(0,0,0,.45); pointer-events:none;
  transform:scale(var(--ed-inv,1)); transform-origin:center center; z-index:7; }
.dsh-shot-ed-handle[data-h="nw"] { left:0; top:0; }
.dsh-shot-ed-handle[data-h="n"] { left:50%; top:0; }
.dsh-shot-ed-handle[data-h="ne"] { left:100%; top:0; }
.dsh-shot-ed-handle[data-h="e"] { left:100%; top:50%; }
.dsh-shot-ed-handle[data-h="se"] { left:100%; top:100%; }
.dsh-shot-ed-handle[data-h="s"] { left:50%; top:100%; }
.dsh-shot-ed-handle[data-h="sw"] { left:0; top:100%; }
.dsh-shot-ed-handle[data-h="w"] { left:0; top:50%; }
.dsh-shot-ed-tip { position:fixed; z-index:2147483002; padding:4px 9px; border-radius:7px; font-size:12px; font-weight:500;
  font-variant-numeric:tabular-nums; color:#fff; background:rgba(16,18,24,.94); border:1px solid rgba(255,255,255,.13);
  box-shadow:0 6px 18px rgba(0,0,0,.38); pointer-events:none; white-space:nowrap; }

/* inline text tool */
.dsh-shot-ed-input { position:absolute; z-index:9; margin:0; padding:0 2px; box-sizing:content-box; display:block;
  background:rgba(0,0,0,.24); border:var(--ed-hair,1.5px) dashed rgba(255,255,255,.85); border-radius:4px; outline:none;
  resize:none; overflow:hidden; white-space:pre; letter-spacing:0; caret-color:currentColor; min-width:12px;
  text-shadow:0 1px 2px rgba(0,0,0,.45); }

/* bottom floating dock */
.dsh-shot-ed-dock { position:absolute; left:50%; bottom:18px; transform:translateX(-50%); z-index:10; display:flex;
  flex-direction:column; gap:7px; padding:8px 10px; max-width:calc(100vw - 20px); border-radius:16px;
  background:var(--ed-panel); border:1px solid var(--ed-line);
  box-shadow:0 18px 50px rgba(0,0,0,.55), inset 0 1px 0 rgba(255,255,255,.06); backdrop-filter:blur(18px); }
.dsh-shot-ed-row { display:flex; align-items:center; gap:3px; justify-content:center; white-space:nowrap; }
.dsh-shot-ed-sep { flex:none; width:1px; height:20px; margin:0 5px; background:rgba(255,255,255,.12); }
.dsh-shot-ed-ibtn { position:relative; flex:none; width:34px; height:34px; padding:0; display:inline-flex; align-items:center;
  justify-content:center; border:0; border-radius:9px; background:transparent; color:rgba(255,255,255,.82); cursor:pointer;
  font:inherit; transition:background .12s ease, color .12s ease, transform .1s ease, box-shadow .12s ease; }
.dsh-shot-ed-ibtn svg { width:19px; height:19px; display:block; pointer-events:none; }
.dsh-shot-ed-ibtn:hover:not(:disabled) { background:rgba(255,255,255,.09); color:#fff; }
.dsh-shot-ed-ibtn:active:not(:disabled) { transform:scale(.93); }
.dsh-shot-ed-ibtn:disabled { opacity:.3; cursor:default; }
.dsh-shot-ed-ibtn[data-on="true"] { background:var(--ed-accent-soft); color:#5db2ff; box-shadow:inset 0 0 0 1px rgba(10,132,255,.38); }
.dsh-shot-ed-ibtn[data-tip]::after, .dsh-shot-ed-cta[data-tip]::after { content:attr(data-tip); position:absolute; left:50%;
  bottom:calc(100% + 11px); transform:translate(-50%,4px); padding:4px 8px; border-radius:6px; background:#f2f5fb;
  color:#14171d; font-size:11px; font-weight:500; line-height:1.35; white-space:nowrap; opacity:0; pointer-events:none;
  transition:opacity .12s ease, transform .12s ease; box-shadow:0 4px 14px rgba(0,0,0,.35); z-index:40; }
.dsh-shot-ed-ibtn[data-tip]:hover::after, .dsh-shot-ed-ibtn[data-tip]:focus-visible::after,
.dsh-shot-ed-cta[data-tip]:hover::after, .dsh-shot-ed-cta[data-tip]:focus-visible::after { opacity:1; transform:translate(-50%,0); }
.dsh-shot-ed-ibtn[data-tip]:disabled::after { display:none; }
.dsh-shot-ed-ibtn:focus-visible, .dsh-shot-ed-cta:focus-visible, .dsh-shot-ed-swatch:focus-visible,
.dsh-shot-ed-weight:focus-visible, .dsh-shot-ed-zoom:focus-visible { outline:2px solid #409cff; outline-offset:2px; }

.dsh-shot-ed-cta { position:relative; flex:none; height:34px; padding:0 11px; display:inline-flex; align-items:center;
  justify-content:center; gap:6px; border:0; border-radius:9px; background:rgba(255,255,255,.075); color:#f4f6fb;
  font:inherit; font-size:12.5px; font-weight:500; line-height:1; white-space:nowrap; cursor:pointer;
  transition:background .12s ease, color .12s ease, transform .1s ease, opacity .12s ease; }
.dsh-shot-ed-cta svg { width:16px; height:16px; display:block; flex:none; pointer-events:none; }
.dsh-shot-ed-cta:hover:not(:disabled) { background:rgba(255,255,255,.13); }
.dsh-shot-ed-cta:active:not(:disabled) { transform:scale(.96); }
.dsh-shot-ed-cta:disabled { opacity:.34; cursor:default; }
.dsh-shot-ed-cta[data-kind="primary"] { padding:0 14px; background:#0a84ff; color:#fff; box-shadow:0 4px 14px rgba(10,132,255,.32); }
.dsh-shot-ed-cta[data-kind="primary"]:hover:not(:disabled) { background:#1d8fff; }
.dsh-shot-ed-cta[data-kind="danger"] { background:transparent; color:rgba(255,255,255,.78); }
.dsh-shot-ed-cta[data-kind="danger"]:hover:not(:disabled) { background:rgba(255,69,58,.18); color:#ff7a73; }
.dsh-shot-ed-cta[data-kind="ghost"] { padding:0 9px; background:transparent; color:rgba(255,255,255,.8); }
.dsh-shot-ed-cta[data-kind="ghost"]:hover:not(:disabled) { background:rgba(255,255,255,.09); color:#fff; }

.dsh-shot-ed-colors, .dsh-shot-ed-weights, .dsh-shot-ed-zoomgroup { display:flex; align-items:center; gap:1px; flex:none; }
.dsh-shot-ed-swatch { position:relative; flex:none; width:22px; height:22px; margin:0 2px; padding:0; border-radius:50%;
  border:1.5px solid rgba(255,255,255,.22); background:var(--sw); cursor:pointer;
  transition:transform .12s ease, box-shadow .12s ease, opacity .12s ease; }
.dsh-shot-ed-swatch:hover:not(:disabled) { transform:scale(1.14); }
.dsh-shot-ed-swatch[aria-pressed="true"] { box-shadow:0 0 0 2px #1e2028, 0 0 0 3.5px #4aa3ff; transform:scale(1.04); }
.dsh-shot-ed-swatch:disabled { opacity:.25; cursor:default; transform:none; box-shadow:none; }
.dsh-shot-ed-weight { flex:none; width:30px; height:30px; padding:0; display:inline-flex; align-items:center;
  justify-content:center; border:0; border-radius:8px; background:transparent; cursor:pointer; transition:background .12s ease; }
.dsh-shot-ed-weight i { display:block; border-radius:50%; background:rgba(255,255,255,.82); transition:background .12s ease; }
.dsh-shot-ed-weight[data-weight="2"] i { width:4px; height:4px; }
.dsh-shot-ed-weight[data-weight="4"] i { width:6px; height:6px; }
.dsh-shot-ed-weight[data-weight="8"] i { width:9px; height:9px; }
.dsh-shot-ed-weight:hover:not(:disabled) { background:rgba(255,255,255,.08); }
.dsh-shot-ed-weight[aria-pressed="true"] { background:var(--ed-accent-soft); }
.dsh-shot-ed-weight[aria-pressed="true"] i { background:#5db2ff; }
.dsh-shot-ed-weight:disabled { opacity:.3; cursor:default; }
.dsh-shot-ed-zoom { flex:none; min-width:50px; height:30px; padding:0 6px; border:0; border-radius:8px; background:transparent;
  color:rgba(255,255,255,.85); font:inherit; font-size:12px; font-weight:500; font-variant-numeric:tabular-nums;
  cursor:pointer; transition:background .12s ease, color .12s ease; }
.dsh-shot-ed-zoom:hover:not(:disabled) { background:rgba(255,255,255,.08); color:#fff; }
.dsh-shot-ed-zoom:disabled { opacity:.3; cursor:default; }
.dsh-shot-ed-zoomgroup .dsh-shot-ed-ibtn { width:30px; height:30px; }
.dsh-shot-ed-zoomgroup .dsh-shot-ed-ibtn svg { width:17px; height:17px; }

.dsh-shot-ed[data-dragging="true"] .dsh-shot-ed-frame { cursor:grabbing; }
.dsh-shot-ed[data-space="true"] .dsh-shot-ed-frame { cursor:grab; }
.dsh-shot-ed[data-tool="select"] .dsh-shot-ed-frame { cursor:default; }
.dsh-shot-ed[data-tool="text"] .dsh-shot-ed-frame { cursor:text; }
.dsh-shot-ed[data-tool="arrow"] .dsh-shot-ed-frame, .dsh-shot-ed[data-tool="rect"] .dsh-shot-ed-frame,
.dsh-shot-ed[data-tool="ellipse"] .dsh-shot-ed-frame, .dsh-shot-ed[data-tool="pen"] .dsh-shot-ed-frame,
.dsh-shot-ed[data-tool="marker"] .dsh-shot-ed-frame, .dsh-shot-ed[data-tool="step"] .dsh-shot-ed-frame,
.dsh-shot-ed[data-tool="mosaic"] .dsh-shot-ed-frame { cursor:crosshair; }

@media (max-width: 860px) {
  .dsh-shot-ed-cta[data-kind="ghost"] .dsh-shot-ed-cta-label { display:none; }
  .dsh-shot-ed-cta[data-kind="ghost"] { padding:0 8px; }
  .dsh-shot-ed-ibtn { width:31px; height:32px; }
  .dsh-shot-ed-sep { margin:0 3px; }
  .dsh-shot-ed-hint { display:none; }
}

/* ── settings panel (kept: shared with the settings page) ─────────────── */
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
.dsh-shot-ed-toggle { appearance:none; display:inline-flex; align-items:center; height:30px; padding:0 12px;
  border:1px solid rgba(255,255,255,.14); border-radius:8px; background:rgba(255,255,255,.05); color:inherit;
  font:inherit; font-size:12px; font-weight:500; cursor:pointer; transition:background .15s ease; }
.dsh-shot-ed-toggle:hover:not(:disabled) { background:rgba(255,255,255,.13); }
.dsh-shot-ed-toggle:disabled { opacity:.38; cursor:not-allowed; }
.dsh-shot-ed-panel { position:fixed; z-index:2147483005; width:380px; max-width:calc(100vw - 24px);
  max-height:min(560px, 82vh); overflow:auto; box-sizing:border-box; padding:16px 18px 18px; border-radius:14px;
  background:var(--dsw-specific-menu, #1c2027); color:var(--dsw-alias-label-primary, #e9eef7);
  border:1px solid rgba(127,127,127,.3); box-shadow:0 24px 64px rgba(0,0,0,.5); font-size:12px; }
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
		/* ---- Editor v2 · helpers ------------------------------------------- */

		const EDITOR_FONT = 'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif';
		const EDITOR_HANDLES = ["nw", "ne", "se", "sw", "n", "e", "s", "w"];
		const EDITOR_RESIZABLE = new Set(["arrow", "rect", "ellipse", "pen", "marker", "mosaic"]);
		const EDITOR_PALETTE = [
			{ hex: "#FF3B30", zh: "红色", en: "Red" },
			{ hex: "#FF9500", zh: "橙色", en: "Orange" },
			{ hex: "#FFD60A", zh: "黄色", en: "Yellow" },
			{ hex: "#34C759", zh: "绿色", en: "Green" },
			{ hex: "#0A84FF", zh: "蓝色", en: "Blue" },
			{ hex: "#BF5AF2", zh: "紫色", en: "Purple" },
			{ hex: "#FFFFFF", zh: "白色", en: "White" },
			{ hex: "#1C1C1E", zh: "黑色", en: "Black" },
		];
		const EDITOR_WEIGHTS = [2, 4, 8];
		const EDITOR_STYLE_KEY = "dsh-quick-screenshot.editor.style.v1";
		const EDITOR_TOOL_DEFS = [
			{ key: "select", icon: "select", label: "edToolSelect", shortcut: "V" },
			{ key: "arrow", icon: "arrow", label: "edToolArrow", shortcut: "A" },
			{ key: "rect", icon: "rect", label: "edToolRect", shortcut: "R" },
			{ key: "ellipse", icon: "ellipse", label: "edToolEllipse", shortcut: "O" },
			{ key: "pen", icon: "pen", label: "edToolPen", shortcut: "P" },
			{ key: "marker", icon: "marker", label: "edToolMarker", shortcut: "H" },
			{ key: "text", icon: "text", label: "edToolText", shortcut: "T" },
			{ key: "step", icon: "step", label: "edToolStep", shortcut: "N" },
			{ key: "mosaic", icon: "mosaic", label: "edToolMosaic", shortcut: "M" },
		];
		const EDITOR_SHORTCUT_TOOLS = { v: "select", a: "arrow", r: "rect", o: "ellipse", p: "pen", h: "marker", t: "text", n: "step", m: "mosaic" };
		const EDITOR_ICONS = {
			select: '<path d="M5.5 3.5l6.2 15.2 2.1-5.9 6-2.1z"/>',
			arrow: '<path d="M5 19L19 5"/><path d="M10.5 5H19v8.5"/>',
			rect: '<rect x="3.5" y="6" width="17" height="12" rx="2"/>',
			ellipse: '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>',
			pen: '<path d="M4 20l4.2-.9L19 8.3a2 2 0 0 0-2.8-2.8L5.4 16.3z"/><path d="M14.8 7l2.8 2.8"/>',
			marker: '<path d="M9.5 15.5l-4.8 4.3h5.2l4.2-4"/><path d="M8.6 13.4l7.2-7.2a2.05 2.05 0 0 1 2.9 2.9l-7.2 7.2z"/><path d="M4 20.5h16"/>',
			text: '<path d="M5 7V4.5h14V7"/><path d="M12 4.5v15"/><path d="M8.8 19.5h6.4"/>',
			step: '<circle cx="12" cy="12" r="8.5"/><path d="M10.4 9.2l2-1.4v8.4"/><path d="M9.8 16.2h5"/>',
			mosaic: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.2"/><rect x="8.5" y="8.5" width="7" height="7" rx="1.2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.2"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.2"/>',
			undo: '<path d="M8.5 7.5L4 12l4.5 4.5"/><path d="M4 12h9.2a6 6 0 0 1 6 6v1"/>',
			redo: '<path d="M15.5 7.5L20 12l-4.5 4.5"/><path d="M20 12h-9.2a6 6 0 0 0-6 6v1"/>',
			pin: '<path d="M9 3.5h6l-.9 6 3.4 3.2v1.3H6.5v-1.3L9.9 9.5z"/><path d="M12 14v6.5"/>',
			ocr: '<path d="M4 8.5V5a1 1 0 0 1 1-1h3.5"/><path d="M15.5 4H19a1 1 0 0 1 1 1v3.5"/><path d="M20 15.5V19a1 1 0 0 1-1 1h-3.5"/><path d="M8.5 20H5a1 1 0 0 1-1-1v-3.5"/><path d="M8 9h8"/><path d="M8 12h8"/><path d="M8 15h5"/>',
			save: '<path d="M12 4v11"/><path d="M8 11.5l4 4 4-4"/><path d="M5 19.5h14"/>',
			copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 5.5v-1a1 1 0 0 0-1-1h-9a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h1"/>',
			check: '<path d="M5 12.6l4.4 4.4L19 6.8"/>',
			close: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
			zoomIn: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20 20"/><path d="M10.5 7.8v5.4"/><path d="M7.8 10.5h5.4"/>',
			zoomOut: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20 20"/><path d="M7.8 10.5h5.4"/>',
			fit: '<path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/>',
			brand: '<path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8"/><path d="M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8"/><path d="M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16"/><path d="M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16"/><circle cx="12" cy="12" r="3.2"/>',
		};

		function editorIcon(name) {
			return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${EDITOR_ICONS[name] ?? ""}</svg>`;
		}

		function cloneEditorOps(ops) {
			return ops.map((op) => (Array.isArray(op.points) ? { ...op, points: op.points.map((p) => ({ x: p.x, y: p.y })) } : { ...op }));
		}

		let editorMeasureContext = null;
		function editorTextLayout(op) {
			const fontSize = Math.max(1, Math.round((Number(op.size) || 4) * 4.5));
			const lineHeight = Math.max(1, Math.round(fontSize * 1.28));
			const lines = String(op.text ?? "").split("\n");
			if (editorMeasureContext === null && typeof document !== "undefined") {
				const canvas = document.createElement("canvas");
				editorMeasureContext = canvas.getContext("2d");
			}
			let width = 0;
			if (editorMeasureContext !== null) {
				editorMeasureContext.font = `600 ${fontSize}px ${EDITOR_FONT}`;
				for (const line of lines) width = Math.max(width, editorMeasureContext.measureText(line).width);
			} else {
				width = fontSize * Math.max(...lines.map((line) => line.length), 0) * 0.6;
			}
			return { fontSize, lineHeight, lines, width: Math.max(1, width), height: Math.max(lineHeight, lines.length * lineHeight) };
		}

		function editorOpBounds(op) {
			const size = Number(op.size) || 4;
			if (op.tool === "step") {
				const r = Math.max(9, size * 3.2) + 2;
				return { x: op.x - r, y: op.y - r, w: r * 2, h: r * 2 };
			}
			if (op.tool === "text") {
				const metrics = editorTextLayout(op);
				return { x: op.x - 2, y: op.y - 2, w: metrics.width + 4, h: metrics.height + 4 };
			}
			if (op.tool === "pen" || op.tool === "marker") {
				const points = Array.isArray(op.points) ? op.points : [];
				let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
				for (const p of points) {
					minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
					minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
				}
				if (!Number.isFinite(minX)) { minX = 0; maxX = 0; minY = 0; maxY = 0; }
				const pad = op.tool === "marker" ? size * 1.7 : size / 2;
				let x = minX - pad, y = minY - pad, w = maxX - minX + pad * 2, h = maxY - minY + pad * 2;
				if (w < 2) { x -= (2 - w) / 2; w = 2; }
				if (h < 2) { y -= (2 - h) / 2; h = 2; }
				return { x, y, w, h };
			}
			const x = Math.min(op.x1, op.x2);
			const y = Math.min(op.y1, op.y2);
			const w = Math.abs(op.x2 - op.x1);
			const h = Math.abs(op.y2 - op.y1);
			if (op.tool === "mosaic") return { x, y, w: Math.max(1, w), h: Math.max(1, h) };
			const pad = op.tool === "arrow" ? size * 1.2 : size / 2;
			return { x: x - pad, y: y - pad, w: Math.max(1, w + pad * 2), h: Math.max(1, h + pad * 2) };
		}

		function editorPointSegment(px, py, x1, y1, x2, y2) {
			const dx = x2 - x1, dy = y2 - y1;
			const lengthSq = dx * dx + dy * dy;
			let t = lengthSq <= 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lengthSq;
			t = clampNumber(t, 0, 1);
			return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
		}

		function editorHitTestOp(op, point, tolerance) {
			const tol = Math.max(0, tolerance);
			const bounds = editorOpBounds(op);
			if (op.tool === "ellipse") {
				const rx = bounds.w / 2 + tol, ry = bounds.h / 2 + tol;
				if (rx <= 0 || ry <= 0) return false;
				const nx = (point.x - (bounds.x + bounds.w / 2)) / rx;
				const ny = (point.y - (bounds.y + bounds.h / 2)) / ry;
				return nx * nx + ny * ny <= 1;
			}
			if (op.tool === "arrow") {
				return editorPointSegment(point.x, point.y, op.x1, op.y1, op.x2, op.y2) <= Math.max(op.size * 1.1, tol);
			}
			if (op.tool === "pen" || op.tool === "marker") {
				const points = Array.isArray(op.points) ? op.points : [];
				const threshold = op.tool === "marker" ? Math.max(op.size * 1.7, tol) : Math.max(op.size * 0.6, tol);
				if (points.length === 0) return false;
				if (points.length === 1) return Math.hypot(point.x - points[0].x, point.y - points[0].y) <= threshold;
				for (let i = 1; i < points.length; i += 1) {
					if (editorPointSegment(point.x, point.y, points[i - 1].x, points[i - 1].y, points[i].x, points[i].y) <= threshold) return true;
				}
				return false;
			}
			return point.x >= bounds.x - tol && point.x <= bounds.x + bounds.w + tol && point.y >= bounds.y - tol && point.y <= bounds.y + bounds.h + tol;
		}

		function editorTranslateOp(op, dx, dy) {
			const next = { ...op };
			if (op.tool === "pen" || op.tool === "marker") next.points = op.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
			else if (op.tool === "text" || op.tool === "step") { next.x = op.x + dx; next.y = op.y + dy; }
			else { next.x1 = op.x1 + dx; next.y1 = op.y1 + dy; next.x2 = op.x2 + dx; next.y2 = op.y2 + dy; }
			return next;
		}

		function editorTransformOp(op, startBounds, nextBounds) {
			const sx = nextBounds.w / Math.max(1e-6, startBounds.w);
			const sy = nextBounds.h / Math.max(1e-6, startBounds.h);
			const mapX = (x) => nextBounds.x + (x - startBounds.x) * sx;
			const mapY = (y) => nextBounds.y + (y - startBounds.y) * sy;
			const next = { ...op };
			if (op.tool === "pen" || op.tool === "marker") next.points = op.points.map((p) => ({ x: mapX(p.x), y: mapY(p.y) }));
			else if (op.tool === "text" || op.tool === "step") { next.x = mapX(op.x); next.y = mapY(op.y); }
			else { next.x1 = mapX(op.x1); next.y1 = mapY(op.y1); next.x2 = mapX(op.x2); next.y2 = mapY(op.y2); }
			return next;
		}

		function editorResizeRect(rect, handle, x, y, minSize) {
			let left = rect.x, top = rect.y, right = rect.x + rect.w, bottom = rect.y + rect.h;
			if (handle.includes("w")) left = x;
			if (handle.includes("e")) right = x;
			if (handle.includes("n")) top = y;
			if (handle.includes("s")) bottom = y;
			if (right - left < minSize) {
				if (handle.includes("w")) left = right - minSize;
				else right = left + minSize;
			}
			if (bottom - top < minSize) {
				if (handle.includes("n")) top = bottom - minSize;
				else bottom = top + minSize;
			}
			return { x: left, y: top, w: right - left, h: bottom - top };
		}

		function editorClampFloatRect(rect, width, height, minSize) {
			const maxW = Math.max(1, width), maxH = Math.max(1, height);
			const rw = clampNumber(rect.w, Math.min(minSize, maxW), maxW);
			const rh = clampNumber(rect.h, Math.min(minSize, maxH), maxH);
			const rx = clampNumber(rect.x, 0, Math.max(0, maxW - rw));
			const ry = clampNumber(rect.y, 0, Math.max(0, maxH - rh));
			return { x: rx, y: ry, w: rw, h: rh };
		}

		function editorSnapRect(rect, windows, tolerance) {
			let best = null;
			let bestScore = tolerance + 1;
			for (const win of windows) {
				const score = Math.min(
					Math.abs(win.x - rect.x),
					Math.abs(win.y - rect.y),
					Math.abs(win.x + win.w - (rect.x + rect.w)),
					Math.abs(win.y + win.h - (rect.y + rect.h)),
				);
				if (score < bestScore) { bestScore = score; best = win; }
			}
			if (best === null) return rect;
			const snapped = { ...rect };
			if (Math.abs(best.x - rect.x) === bestScore) { snapped.w += snapped.x - best.x; snapped.x = best.x; }
			if (Math.abs(best.y - rect.y) === bestScore) { snapped.h += snapped.y - best.y; snapped.y = best.y; }
			if (Math.abs(best.x + best.w - (rect.x + rect.w)) === bestScore) snapped.w = best.x + best.w - snapped.x;
			if (Math.abs(best.y + best.h - (rect.y + rect.h)) === bestScore) snapped.h = best.y + best.h - snapped.y;
			return snapped;
		}

		function editorHandleAt(rect, point, tolerance) {
			const nearX = point.x >= rect.x - tolerance && point.x <= rect.x + rect.w + tolerance;
			const nearY = point.y >= rect.y - tolerance && point.y <= rect.y + rect.h + tolerance;
			const left = Math.abs(point.x - rect.x) <= tolerance;
			const right = Math.abs(point.x - (rect.x + rect.w)) <= tolerance;
			const top = Math.abs(point.y - rect.y) <= tolerance;
			const bottom = Math.abs(point.y - (rect.y + rect.h)) <= tolerance;
			if (left && top) return "nw";
			if (right && top) return "ne";
			if (right && bottom) return "se";
			if (left && bottom) return "sw";
			if (nearX && top) return "n";
			if (right && nearY) return "e";
			if (nearX && bottom) return "s";
			if (left && nearY) return "w";
			return null;
		}

		function editorCursorForHandle(handle) {
			if (handle === "nw" || handle === "se") return "nwse-resize";
			if (handle === "ne" || handle === "sw") return "nesw-resize";
			if (handle === "n" || handle === "s") return "ns-resize";
			return "ew-resize";
		}

		/* ---- Editor v2 · painting ------------------------------------------ */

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
				const block = Math.max(4, Math.round(size * 2.5));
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
				context.font = `600 ${String(Math.round(radius * 1.15))}px ${EDITOR_FONT}`;
				context.textAlign = "center";
				context.textBaseline = "middle";
				context.fillText(String(op.index), op.x, op.y + 0.5);
			} else if (op.tool === "text") {
				const metrics = editorTextLayout(op);
				context.font = `600 ${metrics.fontSize}px ${EDITOR_FONT}`;
				context.textAlign = "left";
				context.textBaseline = "top";
				context.lineWidth = Math.max(2, size / 1.6);
				context.strokeStyle = "rgba(0,0,0,.55)";
				context.fillStyle = op.color;
				metrics.lines.forEach((line, index) => {
					const y = op.y + index * metrics.lineHeight;
					context.strokeText(line, op.x, y);
					context.fillText(line, op.x, y);
				});
			}
			context.restore();
		}

		/* ---- Editor v2 · full-screen annotation editor --------------------- */

		/**
		 * Open the full editor for one captured PNG.
		 *
		 * The image is laid out at natural resolution and zoomed/panned with a
		 * single CSS transform, so the crop region and every annotation live in
		 * image pixels. A floating dock holds tools, style presets and actions.
		 *
		 * @param file - the PNG returned by the Host.
		 * @param meta - Host capture metadata (sizes, window rects).
		 * @param copy - active language's copy.
		 * @param settings - the persisted settings, for snapping and save options.
		 * @returns {file,width,height,act} or null when cancelled.
		 */
		function openEditor(file, meta, copy, settings) {
			return new Promise((resolve) => {
				if (typeof document === "undefined") {
					resolve(null);
					return;
				}
				const safeMeta = meta !== null && typeof meta === "object" ? meta : {};
				const MAX_ZOOM = 8;
				const state = {
					tool: "arrow",
					selection: null,
					ops: [],
					past: [],
					future: [],
					selectedId: null,
					drag: null,
					editing: null,
					busy: false,
					settled: false,
					zoomMode: "fit",
					spaceHeld: false,
					pointer: { x: 0, y: 0 },
					unit: 1,
					styles: {},
				};
				let naturalWidth = Number.isFinite(safeMeta.width) && safeMeta.width > 0 ? Math.round(safeMeta.width) : 0;
				let naturalHeight = Number.isFinite(safeMeta.height) && safeMeta.height > 0 ? Math.round(safeMeta.height) : 0;
				let fitScale = 1;
				let zoom = 1;
				let panX = 0;
				let panY = 0;
				let nextOpId = 1;
				let snapWindows = [];
				let baseCache = null;
				let baseKey = "";
				let canvasContext = null;
				let objectUrl = "";

				const en = copy?.edDone === "Done" || copy?.edCancel === "Cancel";
				const textOf = (key, fallback) => {
					const value = copy?.[key];
					return typeof value === "string" && value !== "" ? value : fallback;
				};
				const textTitle = textOf("edTitle", en ? "Edit screenshot" : "编辑截图");
				const hintSelect = textOf("edHintSelect", en ? "Drag to move · Handles resize · Delete removes · Scroll to zoom" : "拖动可移动 · 拖动手柄调整大小 · Delete 删除 · 滚轮缩放");
				const hintText = textOf("edHintText", en ? "Click the image to type · Enter confirms · Shift+Enter newline · Esc cancels" : "点击图片输入文字 · Enter 确认 · Shift+Enter 换行 · Esc 取消");
				const hintDraw = textOf("edHintDraw", en ? "Drag to select or draw · Handles adjust the region · Scroll zooms · Space+drag pans" : "拖动框选或绘制标注 · 拖动手柄调整选区 · 滚轮缩放 · 空格拖动画布");
				const hintFor = (tool) => (tool === "select" ? hintSelect : tool === "text" ? hintText : hintDraw);
				const labelOf = (tool) => {
					const def = EDITOR_TOOL_DEFS.find((item) => item.key === tool);
					const fallback = { select: en ? "Select" : "选择", arrow: en ? "Arrow" : "箭头", rect: en ? "Rectangle" : "矩形", ellipse: en ? "Ellipse" : "椭圆", pen: en ? "Pen" : "画笔", marker: en ? "Marker" : "荧光笔", text: en ? "Text" : "文字", step: en ? "Step" : "序号", mosaic: en ? "Mosaic" : "马赛克" }[tool] || tool;
					return def ? textOf(def.label, fallback) : fallback;
				};
				const colorName = (entry) => (en ? entry.en : entry.zh);

				/* persisted style presets */
				for (const tool of ["arrow", "rect", "ellipse", "pen", "marker", "text", "step", "mosaic"]) {
					state.styles[tool] = { color: tool === "marker" ? "#FFD60A" : STATE_COLOR, weight: STATE_SIZE };
				}
				try {
					const raw = typeof window !== "undefined" ? window.localStorage?.getItem(EDITOR_STYLE_KEY) : null;
					if (typeof raw === "string" && raw !== "") {
						const parsed = JSON.parse(raw);
						for (const tool of Object.keys(state.styles)) {
							const saved = parsed?.[tool];
							if (saved === null || typeof saved !== "object") continue;
							if (EDITOR_PALETTE.some((entry) => entry.hex === saved.color)) state.styles[tool].color = saved.color;
							if (EDITOR_WEIGHTS.includes(saved.weight)) state.styles[tool].weight = saved.weight;
						}
					}
				} catch { /* storage may be unavailable; keep defaults */ }
				const persistStyles = () => {
					try {
						if (typeof window !== "undefined") window.localStorage?.setItem(EDITOR_STYLE_KEY, JSON.stringify(state.styles));
					} catch { /* ignore */ }
				};

				const previousOverflow = document.body.style.overflow;

				/* overlay skeleton */
				const overlay = document.createElement("div");
				overlay.className = "dsh-shot-ed";
				overlay.dataset.tool = state.tool;
				overlay.dataset.dragging = "false";
				overlay.dataset.space = "false";

				const bar = document.createElement("div");
				bar.className = "dsh-shot-ed-bar";
				const brand = document.createElement("span");
				brand.className = "dsh-shot-ed-brand";
				brand.innerHTML = editorIcon("brand");
				const title = document.createElement("span");
				title.className = "dsh-shot-ed-title";
				title.textContent = textTitle;
				const hint = document.createElement("span");
				hint.className = "dsh-shot-ed-hint";
				hint.textContent = hintFor(state.tool);
				const info = document.createElement("span");
				info.className = "dsh-shot-ed-info";
				info.textContent = "";
				bar.append(brand, title, hint, info);

				const stage = document.createElement("div");
				stage.className = "dsh-shot-ed-stage";
				const frame = document.createElement("div");
				frame.className = "dsh-shot-ed-frame";
				if (naturalWidth > 0 && naturalHeight > 0) {
					frame.style.width = `${naturalWidth}px`;
					frame.style.height = `${naturalHeight}px`;
				}
				const image = document.createElement("img");
				image.className = "dsh-shot-ed-img";
				image.alt = "";
				image.draggable = false;
				const annotate = document.createElement("canvas");
				annotate.className = "dsh-shot-ed-canvas";
				const selectionBox = document.createElement("div");
				selectionBox.className = "dsh-shot-ed-sel";
				selectionBox.style.display = "none";
				const regionHandles = {};
				for (const handle of EDITOR_HANDLES) {
					const node = document.createElement("div");
					node.className = "dsh-shot-ed-handle";
					node.dataset.h = handle;
					selectionBox.append(node);
					regionHandles[handle] = node;
				}
				const objBox = document.createElement("div");
				objBox.className = "dsh-shot-ed-obj";
				objBox.style.display = "none";
				const objHandles = {};
				for (const handle of EDITOR_HANDLES) {
					const node = document.createElement("div");
					node.className = "dsh-shot-ed-handle";
					node.dataset.h = handle;
					objBox.append(node);
					objHandles[handle] = node;
				}
				frame.append(image, annotate, selectionBox, objBox);
				stage.append(frame);

				const tip = document.createElement("div");
				tip.className = "dsh-shot-ed-tip";
				tip.style.display = "none";

				/* dock */
				const dock = document.createElement("div");
				dock.className = "dsh-shot-ed-dock";
				const row1 = document.createElement("div");
				row1.className = "dsh-shot-ed-row";
				const row2 = document.createElement("div");
				row2.className = "dsh-shot-ed-row";
				const sep = () => {
					const node = document.createElement("span");
					node.className = "dsh-shot-ed-sep";
					return node;
				};
				const iconButton = (icon, tipText, labelText, useTip) => {
					const button = document.createElement("button");
					button.type = "button";
					button.className = "dsh-shot-ed-ibtn";
					button.innerHTML = editorIcon(icon);
					button.setAttribute("aria-label", labelText || tipText);
					if (useTip === false) button.title = tipText;
					else button.dataset.tip = tipText;
					return button;
				};
				const ctaButton = (kind, icon, labelText, tipText) => {
					const button = document.createElement("button");
					button.type = "button";
					button.className = "dsh-shot-ed-cta";
					button.dataset.kind = kind;
					button.innerHTML = editorIcon(icon);
					const label = document.createElement("span");
					label.className = "dsh-shot-ed-cta-label";
					label.textContent = labelText;
					button.append(label);
					button.dataset.tip = tipText || labelText;
					button.setAttribute("aria-label", tipText || labelText);
					return button;
				};

				const toolButtons = {};
				for (const def of EDITOR_TOOL_DEFS) {
					const label = labelOf(def.key);
					const button = iconButton(def.icon, `${label}  ${def.shortcut}`, label);
					button.dataset.toolKey = def.key;
					button.addEventListener("click", () => setTool(def.key));
					toolButtons[def.key] = button;
					row1.append(button);
				}
				row1.append(sep());
				const undoBtn = iconButton("undo", textOf("edUndo", en ? "Undo" : "撤销"), textOf("edUndo", en ? "Undo" : "撤销"));
				const redoBtn = iconButton("redo", textOf("edRedo", en ? "Redo" : "重做"), textOf("edRedo", en ? "Redo" : "重做"));
				undoBtn.addEventListener("click", () => undo());
				redoBtn.addEventListener("click", () => redo());
				row1.append(undoBtn, redoBtn, sep());
				const pinBtn = iconButton("pin", textOf("edPin", en ? "Pin to screen" : "贴图到屏幕"), textOf("edPin", en ? "Pin to screen" : "贴图到屏幕"));
				const ocrBtn = iconButton("ocr", textOf("edOcr", en ? "Recognize text" : "提取文字"), textOf("edOcr", en ? "Recognize text" : "提取文字"));
				const saveBtn = iconButton("save", textOf("edSave", en ? "Save as…" : "保存为…"), textOf("edSave", en ? "Save as…" : "保存为…"));
				pinBtn.addEventListener("click", () => void runAction("pin"));
				ocrBtn.addEventListener("click", () => void runAction("ocr"));
				saveBtn.addEventListener("click", () => void runAction("save"));
				row1.append(pinBtn, ocrBtn, saveBtn);
				const gap = document.createElement("span");
				gap.className = "dsh-shot-ed-gap";
				row1.append(gap);
				const cancelBtn = ctaButton("danger", "close", textOf("edCancel", en ? "Cancel" : "取消"), textOf("edCancel", en ? "Cancel" : "取消"));
				const copyBtn = ctaButton("ghost", "copy", textOf("edCopy", en ? "Copy" : "复制"), textOf("edCopy", en ? "Copy" : "复制"));
				const doneBtn = ctaButton("primary", "check", textOf("edDone", en ? "Done" : "完成"), textOf("edDone", en ? "Done" : "完成"));
				cancelBtn.addEventListener("click", () => cancelEditor());
				copyBtn.addEventListener("click", () => void runAction("copy"));
				doneBtn.addEventListener("click", () => void runAction("composer"));
				row1.append(cancelBtn, copyBtn, doneBtn);

				/* row 2: style presets + zoom */
				const colorsBox = document.createElement("div");
				colorsBox.className = "dsh-shot-ed-colors";
				const colorButtons = [];
				for (const entry of EDITOR_PALETTE) {
					const button = document.createElement("button");
					button.type = "button";
					button.className = "dsh-shot-ed-swatch";
					button.dataset.color = entry.hex;
					button.style.setProperty("--sw", entry.hex);
					if (entry.hex === "#FFFFFF") button.style.borderColor = "rgba(0,0,0,.28)";
					button.title = colorName(entry);
					button.setAttribute("aria-label", colorName(entry));
					button.addEventListener("click", () => applyStyle("color", entry.hex));
					colorButtons.push(button);
					colorsBox.append(button);
				}
				const colorSep = sep();
				const weightsBox = document.createElement("div");
				weightsBox.className = "dsh-shot-ed-weights";
				const weightButtons = [];
				for (const weight of EDITOR_WEIGHTS) {
					const button = document.createElement("button");
					button.type = "button";
					button.className = "dsh-shot-ed-weight";
					button.dataset.weight = String(weight);
					button.title = `${textOf("edStroke", en ? "Stroke" : "粗细")} ${weight}`;
					button.setAttribute("aria-label", `${textOf("edStroke", en ? "Stroke" : "粗细")} ${weight}`);
					const dot = document.createElement("i");
					button.append(dot);
					button.addEventListener("click", () => applyStyle("weight", weight));
					weightButtons.push(button);
					weightsBox.append(button);
				}
				const zoomGroup = document.createElement("div");
				zoomGroup.className = "dsh-shot-ed-zoomgroup";
				const zoomOutBtn = iconButton("zoomOut", textOf("edZoomOut", en ? "Zoom out" : "缩小"), textOf("edZoomOut", en ? "Zoom out" : "缩小"), false);
				const zoomLabel = document.createElement("button");
				zoomLabel.type = "button";
				zoomLabel.className = "dsh-shot-ed-zoom";
				zoomLabel.textContent = "100%";
				zoomLabel.title = textOf("edZoomReset", en ? "Reset to 100%" : "重置为 100%");
				zoomLabel.setAttribute("aria-label", zoomLabel.title);
				const zoomInBtn = iconButton("zoomIn", textOf("edZoomIn", en ? "Zoom in" : "放大"), textOf("edZoomIn", en ? "Zoom in" : "放大"), false);
				const fitBtn = iconButton("fit", textOf("edFit", en ? "Fit to window" : "适应窗口"), textOf("edFit", en ? "Fit to window" : "适应窗口"), false);
				zoomOutBtn.addEventListener("click", () => zoomAtCenter(1 / 1.25));
				zoomInBtn.addEventListener("click", () => zoomAtCenter(1.25));
				zoomLabel.addEventListener("click", () => setZoom(1, null));
				fitBtn.addEventListener("click", () => fitView());
				zoomGroup.append(zoomOutBtn, zoomLabel, zoomInBtn, fitBtn);
				const gap2 = document.createElement("span");
				gap2.className = "dsh-shot-ed-gap";
				row2.append(colorsBox, colorSep, weightsBox, gap2, zoomGroup);
				dock.append(row1, row2);
				overlay.append(bar, stage, dock);

				/* ---------- selection / object rendering ---------- */
				const selectedOp = () => (state.selectedId === null ? null : state.ops.find((op) => op.id === state.selectedId) ?? null);

				const baseFor = () => {
					const sel = state.selection;
					if (sel === null || sel.w < 1 || sel.h < 1) return null;
					const key = `${String(sel.x)},${String(sel.y)},${String(sel.w)},${String(sel.h)}`;
					if (baseCache !== null && baseKey === key) return baseCache;
					const buffer = document.createElement("canvas");
					buffer.width = Math.max(1, Math.round(sel.w));
					buffer.height = Math.max(1, Math.round(sel.h));
					const context = buffer.getContext("2d");
					if (context === null) return null;
					context.drawImage(image, sel.x, sel.y, sel.w, sel.h, 0, 0, buffer.width, buffer.height);
					baseCache = buffer;
					baseKey = key;
					return buffer;
				};

				const repaint = () => {
					const context = canvasContext;
					if (context === null) return;
					context.setTransform(1, 0, 0, 1, 0, 0);
					context.clearRect(0, 0, annotate.width, annotate.height);
					const sel = state.selection;
					if (sel === null || sel.w < 1 || sel.h < 1) return;
					context.save();
					context.beginPath();
					context.rect(sel.x, sel.y, sel.w, sel.h);
					context.clip();
					context.translate(-sel.x, -sel.y);
					const base = baseFor();
					for (const op of state.ops) paintOp(context, op, base, 1);
					context.restore();
				};

				const renderTransform = () => {
					frame.style.transform = `translate(${String(panX)}px, ${String(panY)}px) scale(${String(zoom)})`;
					frame.style.setProperty("--ed-inv", String(1 / zoom));
					frame.style.setProperty("--ed-hair", `${String(1.5 / zoom)}px`);
					zoomLabel.textContent = `${String(Math.round(zoom * 100))}%`;
					refreshZoomButtons();
				};

				const renderSelection = () => {
					const sel = state.selection;
					if (sel === null || sel.w < 1 || sel.h < 1) {
						selectionBox.style.display = "none";
						repaint();
						refreshActions();
						return;
					}
					selectionBox.style.display = "block";
					selectionBox.style.left = `${String(sel.x)}px`;
					selectionBox.style.top = `${String(sel.y)}px`;
					selectionBox.style.width = `${String(sel.w)}px`;
					selectionBox.style.height = `${String(sel.h)}px`;
					repaint();
					refreshActions();
				};

				const renderObjectBox = () => {
					const op = selectedOp();
					if (op === null) {
						objBox.style.display = "none";
						return;
					}
					const bounds = editorOpBounds(op);
					objBox.style.display = "block";
					objBox.style.left = `${String(bounds.x)}px`;
					objBox.style.top = `${String(bounds.y)}px`;
					objBox.style.width = `${String(bounds.w)}px`;
					objBox.style.height = `${String(bounds.h)}px`;
					const resizable = EDITOR_RESIZABLE.has(op.tool);
					for (const handle of EDITOR_HANDLES) objHandles[handle].style.display = resizable ? "block" : "none";
				};

				/* ---------- status / buttons ---------- */
				const minZoom = () => Math.max(0.02, Math.min(fitScale, 0.1));

				const refreshZoomButtons = () => {
					const busy = state.busy;
					zoomOutBtn.disabled = busy || zoom <= minZoom() + 1e-4;
					zoomInBtn.disabled = busy || zoom >= MAX_ZOOM - 1e-4;
					zoomLabel.disabled = busy;
					fitBtn.disabled = busy;
				};

				const refreshStyleControls = () => {
					const op = selectedOp();
					const busy = state.busy;
					const selectMode = state.tool === "select";
					const styleTool = op !== null ? op.tool : state.tool;
					const style = state.styles[styleTool] ?? state.styles.arrow;
					const showColors = styleTool !== "mosaic";
					colorsBox.style.display = showColors ? "flex" : "none";
					colorSep.style.display = showColors ? "block" : "none";
					const colorEnabled = !busy && (!selectMode || op !== null) && showColors;
					const weightEnabled = !busy && (!selectMode || op !== null);
					const currentColor = op !== null ? op.color : style.color;
					const currentWeight = op !== null ? op.weight : style.weight;
					for (const button of colorButtons) {
						button.disabled = !colorEnabled;
						button.setAttribute("aria-pressed", button.dataset.color === currentColor ? "true" : "false");
					}
					for (const button of weightButtons) {
						button.disabled = !weightEnabled;
						button.setAttribute("aria-pressed", Number(button.dataset.weight) === currentWeight ? "true" : "false");
					}
				};

				const refreshActions = () => {
					const sel = state.selection;
					const ready = sel !== null && sel.w >= 1 && sel.h >= 1;
					const busy = state.busy;
					info.textContent = ready ? `${String(Math.round(sel.w))} × ${String(Math.round(sel.h))}` : "";
					for (const button of Object.values(toolButtons)) button.disabled = busy;
					undoBtn.disabled = busy || state.past.length === 0;
					redoBtn.disabled = busy || state.future.length === 0;
					pinBtn.disabled = busy || !ready;
					ocrBtn.disabled = busy || !ready;
					saveBtn.disabled = busy || !ready;
					cancelBtn.disabled = busy;
					copyBtn.disabled = busy || !ready;
					doneBtn.disabled = busy || !ready || composerTarget() === null;
					refreshZoomButtons();
					refreshStyleControls();
				};

				const setBusy = (busy) => {
					state.busy = busy;
					overlay.dataset.busy = busy ? "true" : "false";
					refreshActions();
				};

				/* ---------- tools & styles ---------- */
				const clearSelected = () => {
					if (state.selectedId === null) return;
					state.selectedId = null;
					renderObjectBox();
					refreshStyleControls();
				};

				function setTool(tool) {
					if (state.busy) return;
					if (state.editing !== null) commitEditing();
					state.tool = tool;
					overlay.dataset.tool = tool;
					for (const def of EDITOR_TOOL_DEFS) toolButtons[def.key].dataset.on = def.key === tool ? "true" : "false";
					clearSelected();
					frame.style.cursor = "";
					hint.textContent = hintFor(tool);
					refreshStyleControls();
				}

				const applyStyle = (kind, value) => {
					if (state.busy) return;
					const op = selectedOp();
					if (kind === "color") {
						if (op !== null) {
							if (op.tool === "mosaic" || op.color === value) return;
							const before = cloneEditorOps(state.ops);
							op.color = value;
							state.styles[op.tool] = { ...state.styles[op.tool], color: value };
							pushHistory(before);
							persistStyles();
							repaint();
							refreshStyleControls();
							return;
						}
						if (state.tool === "select" || state.tool === "mosaic") return;
						if (state.styles[state.tool].color === value) return;
						state.styles[state.tool] = { ...state.styles[state.tool], color: value };
						persistStyles();
						refreshStyleControls();
						return;
					}
					const weight = Number(value);
					if (!EDITOR_WEIGHTS.includes(weight)) return;
					if (op !== null) {
						if (op.weight === weight) return;
						const before = cloneEditorOps(state.ops);
						op.weight = weight;
						op.size = weight * state.unit;
						state.styles[op.tool] = { ...state.styles[op.tool], weight };
						pushHistory(before);
						persistStyles();
						renderObjectBox();
						repaint();
						refreshStyleControls();
						return;
					}
					if (state.tool === "select") return;
					if (state.styles[state.tool].weight === weight) return;
					state.styles[state.tool] = { ...state.styles[state.tool], weight };
					persistStyles();
					refreshStyleControls();
				};

				/* ---------- history ---------- */
				const renumberSteps = () => {
					let index = 0;
					for (const op of state.ops) {
						if (op.tool === "step") { index += 1; op.index = index; }
					}
				};
				const pushHistory = (before) => {
					state.past.push(before);
					if (state.past.length > 100) state.past.shift();
					state.future = [];
					refreshActions();
				};
				function undo() {
					if (state.busy || state.editing !== null || state.past.length === 0) return;
					state.future.push(cloneEditorOps(state.ops));
					state.ops = state.past.pop();
					renumberSteps();
					state.selectedId = null;
					renderObjectBox();
					repaint();
					refreshActions();
					hideTip();
				}
				function redo() {
					if (state.busy || state.editing !== null || state.future.length === 0) return;
					state.past.push(cloneEditorOps(state.ops));
					state.ops = state.future.pop();
					renumberSteps();
					state.selectedId = null;
					renderObjectBox();
					repaint();
					refreshActions();
					hideTip();
				}
				const deleteSelected = () => {
					if (state.busy || state.selectedId === null) return;
					const before = cloneEditorOps(state.ops);
					const next = state.ops.filter((op) => op.id !== state.selectedId);
					if (next.length === state.ops.length) return;
					state.ops = next;
					state.selectedId = null;
					renumberSteps();
					pushHistory(before);
					renderObjectBox();
					repaint();
					refreshStyleControls();
				};

				/* ---------- zoom & pan ---------- */
				const computeFit = () => {
					if (naturalWidth <= 0 || naturalHeight <= 0) return 1;
					const availW = Math.max(1, stage.clientWidth - 64);
					const availH = Math.max(1, stage.clientHeight - 32);
					const next = Math.min(1, availW / naturalWidth, availH / naturalHeight);
					return Number.isFinite(next) && next > 0 ? next : 1;
				};
				const clampPan = () => {
					const maxX = Math.max(0, (naturalWidth * zoom - stage.clientWidth) / 2);
					const maxY = Math.max(0, (naturalHeight * zoom - stage.clientHeight) / 2);
					panX = clampNumber(panX, -maxX, maxX);
					panY = clampNumber(panY, -maxY, maxY);
				};
				function setZoom(next, anchor) {
					const previous = zoom;
					const target = clampNumber(next, minZoom(), MAX_ZOOM);
					if (!Number.isFinite(target) || Math.abs(target - previous) < 1e-6) return;
					const rect = stage.getBoundingClientRect();
					const cx = rect.left + rect.width / 2;
					const cy = rect.top + rect.height / 2;
					const ax = anchor !== null && anchor !== undefined && Number.isFinite(anchor.x) ? anchor.x : cx;
					const ay = anchor !== null && anchor !== undefined && Number.isFinite(anchor.y) ? anchor.y : cy;
					panX += (ax - cx - panX) * (1 - target / previous);
					panY += (ay - cy - panY) * (1 - target / previous);
					zoom = target;
					state.zoomMode = "manual";
					clampPan();
					renderTransform();
					hideTip();
				}
				const zoomAtCenter = (factor) => setZoom(zoom * factor, null);
				function fitView() {
					if (state.busy) return;
					fitScale = computeFit();
					zoom = fitScale;
					panX = 0;
					panY = 0;
					state.zoomMode = "fit";
					clampPan();
					renderTransform();
					hideTip();
				}

				/* ---------- tips & hover ---------- */
				const hideTip = () => {
					tip.style.display = "none";
				};
				const showTip = (text, point) => {
					tip.textContent = text;
					tip.style.display = "block";
					const rect = frame.getBoundingClientRect();
					const tw = tip.offsetWidth || 0;
					const th = tip.offsetHeight || 0;
					let x = rect.left + point.x * zoom + 14;
					let y = rect.top + point.y * zoom + 18;
					if (x + tw > window.innerWidth - 8) x = rect.left + point.x * zoom - tw - 12;
					if (y + th > window.innerHeight - 8) y = rect.top + point.y * zoom - th - 12;
					tip.style.left = `${String(Math.max(8, x))}px`;
					tip.style.top = `${String(Math.max(8, y))}px`;
				};
				const pointFromEvent = (event) => {
					const rect = frame.getBoundingClientRect();
					return {
						x: clampNumber((event.clientX - rect.left) / zoom, 0, naturalWidth),
						y: clampNumber((event.clientY - rect.top) / zoom, 0, naturalHeight),
					};
				};
				const insideSelection = (point) => {
					const sel = state.selection;
					return sel !== null && sel.w >= 1 && sel.h >= 1 && point.x >= sel.x && point.x <= sel.x + sel.w && point.y >= sel.y && point.y <= sel.y + sel.h;
				};
				const updateHover = (point) => {
					if (state.busy || state.drag !== null) return;
					frame.style.cursor = "";
					const sel = state.selection;
					if (sel === null) return;
					const regionHandle = editorHandleAt(sel, point, 9 / zoom);
					if (regionHandle !== null) { frame.style.cursor = editorCursorForHandle(regionHandle); return; }
					if (state.tool !== "select") return;
					const op = selectedOp();
					if (op !== null && EDITOR_RESIZABLE.has(op.tool)) {
						const handle = editorHandleAt(editorOpBounds(op), point, 9 / zoom);
						if (handle !== null) { frame.style.cursor = editorCursorForHandle(handle); return; }
					}
					const tol = 6 / zoom;
					for (let index = state.ops.length - 1; index >= 0; index -= 1) {
						if (editorHitTestOp(state.ops[index], point, tol)) { frame.style.cursor = "move"; return; }
					}
					if (insideSelection(point)) frame.style.cursor = "move";
				};

				/* ---------- region drags ---------- */
				const finishRegionDrag = (drag) => {
					let rect = state.selection;
					if (rect === null) return;
					if (drag.kind !== "region-move" && settings?.autoSnapToWindow !== false && safeMeta.mode !== "lightbox" && snapWindows.length > 0) {
						rect = editorSnapRect(rect, snapWindows, SNAP_PX / zoom);
					}
					rect = editorClampFloatRect(rect, naturalWidth, naturalHeight, 1);
					rect = clampRect(rect, naturalWidth, naturalHeight);
					const minNatural = Math.max(1, MIN_REGION / zoom);
					const tooSmall = rect.w < minNatural || rect.h < minNatural;
					if ((drag.kind === "region-create" || drag.kind === "region-resize") && tooSmall) {
						state.selection = drag.before ?? { x: 0, y: 0, w: naturalWidth, h: naturalHeight };
					} else {
						state.selection = rect;
					}
					renderSelection();
				};

				/* ---------- annotation creation ---------- */
				const styleFor = (tool) => state.styles[tool] ?? { color: STATE_COLOR, weight: STATE_SIZE };
				const startDrawingOp = (point) => {
					const tool = state.tool;
					const style = styleFor(tool);
					const beforeOps = cloneEditorOps(state.ops);
					const op = { id: nextOpId++, tool, color: style.color, weight: style.weight, size: style.weight * state.unit };
					if (tool === "pen" || tool === "marker") op.points = [{ x: point.x, y: point.y }];
					else { op.x1 = point.x; op.y1 = point.y; op.x2 = point.x; op.y2 = point.y; }
					state.ops.push(op);
					state.drag = { kind: "op-create", opId: op.id, beforeOps };
					overlay.dataset.dragging = "true";
				};
				const updateDrawingOp = (point) => {
					const drag = state.drag;
					if (drag === null || drag.kind !== "op-create") return;
					const op = state.ops.find((item) => item.id === drag.opId);
					if (op === undefined) return;
					if (op.tool === "pen" || op.tool === "marker") {
						const last = op.points[op.points.length - 1];
						if (last === undefined || Math.hypot(point.x - last.x, point.y - last.y) * zoom >= 1.5) op.points.push({ x: point.x, y: point.y });
					} else {
						op.x2 = point.x;
						op.y2 = point.y;
					}
				};
				const finishDrawingOp = (drag) => {
					if (drag === null || drag === undefined || drag.kind !== "op-create") return;
					const index = state.ops.findIndex((item) => item.id === drag.opId);
					if (index < 0) { state.ops = drag.beforeOps; return; }
					const op = state.ops[index];
					let keep = true;
					if (op.tool === "pen" || op.tool === "marker") keep = op.points.length > 1;
					else if (op.tool === "arrow") keep = Math.hypot(op.x2 - op.x1, op.y2 - op.y1) > Math.max(2, 3 / zoom);
					else { const w = Math.abs(op.x2 - op.x1), h = Math.abs(op.y2 - op.y1); keep = w > Math.max(2, 3 / zoom) && h > Math.max(2, 3 / zoom); }
					if (!keep) state.ops = drag.beforeOps;
					else pushHistory(drag.beforeOps);
					repaint();
					renderObjectBox();
					refreshStyleControls();
				};
				const addStep = (point) => {
					const style = styleFor("step");
					const before = cloneEditorOps(state.ops);
					const index = state.ops.filter((op) => op.tool === "step").length + 1;
					state.ops.push({ id: nextOpId++, tool: "step", color: style.color, weight: style.weight, size: style.weight * state.unit, x: point.x, y: point.y, index });
					pushHistory(before);
					repaint();
					refreshStyleControls();
				};

				/* ---------- inline text ---------- */
				const updateTextInputSize = (input, op) => {
					const metrics = editorTextLayout({ ...op, text: input.value });
					input.style.width = `${String(Math.max(metrics.fontSize * 0.6, metrics.width + 4))}px`;
					input.style.height = `${String(metrics.height)}px`;
				};
				function cancelEditing() {
					const editing = state.editing;
					if (editing === null) return;
					state.editing = null;
					editing.input.remove();
					repaint();
				}
				function commitEditing() {
					const editing = state.editing;
					if (editing === null) return;
					state.editing = null;
					const input = editing.input;
					const value = String(input.value ?? "").replace(/\r\n/g, "\n").trim();
					input.remove();
					if (value === "") { repaint(); return; }
					const before = cloneEditorOps(state.ops);
					state.ops.push({ ...editing.op, text: value });
					pushHistory(before);
					repaint();
					refreshStyleControls();
				}
				const startText = (point) => {
					if (state.editing !== null) commitEditing();
					const style = styleFor("text");
					const size = style.weight * state.unit;
					const op = { id: nextOpId++, tool: "text", color: style.color, weight: style.weight, size, x: point.x, y: point.y, text: "" };
					const metrics = editorTextLayout(op);
					const input = document.createElement("textarea");
					input.className = "dsh-shot-ed-input";
					input.rows = 1;
					input.spellcheck = false;
					input.setAttribute("aria-label", textOf("edTextPrompt", en ? "Type text" : "输入文字"));
					input.style.left = `${String(point.x)}px`;
					input.style.top = `${String(point.y)}px`;
					input.style.fontFamily = EDITOR_FONT;
					input.style.fontWeight = "600";
					input.style.fontSize = `${String(metrics.fontSize)}px`;
					input.style.lineHeight = `${String(metrics.lineHeight)}px`;
					input.style.color = style.color;
					updateTextInputSize(input, op);
					input.addEventListener("input", () => updateTextInputSize(input, op));
					input.addEventListener("keydown", (event) => {
						if (event.isComposing || event.keyCode === 229) return;
						event.stopPropagation();
						if (event.key === "Enter" && !event.shiftKey) {
							event.preventDefault();
							commitEditing();
						} else if (event.key === "Escape") {
							event.preventDefault();
							cancelEditing();
						}
					});
					input.addEventListener("blur", () => {
						if (state.editing !== null && state.editing.input === input) commitEditing();
					});
					frame.append(input);
					state.editing = { input, op, point };
					input.focus();
				};

				/* ---------- moving / resizing objects ---------- */
				const updateOpTransform = (point, drag) => {
					const index = state.ops.findIndex((item) => item.id === drag.opId);
					if (index < 0) return;
					if (drag.kind === "op-move") {
						const b = drag.startBounds;
						const dx = clampNumber(point.x - drag.startPoint.x, -b.x, naturalWidth - (b.x + b.w));
						const dy = clampNumber(point.y - drag.startPoint.y, -b.y, naturalHeight - (b.y + b.h));
						state.ops[index] = editorTranslateOp(drag.startOp, dx, dy);
					} else {
						const minSize = Math.max(2, 8 / zoom);
						let rect = editorResizeRect(drag.startBounds, drag.handle, point.x, point.y, minSize);
						rect = editorClampFloatRect(rect, naturalWidth, naturalHeight, minSize);
						state.ops[index] = editorTransformOp(drag.startOp, drag.startBounds, rect);
					}
					renderObjectBox();
					repaint();
				};
				const finishOpTransform = (drag) => {
					if (JSON.stringify(state.ops) !== JSON.stringify(drag.beforeOps)) pushHistory(drag.beforeOps);
					renderObjectBox();
					repaint();
					refreshStyleControls();
				};

				/* ---------- pointer events ---------- */
				const onPointerDown = (event) => {
					if (state.busy) return;
					if (event.button !== 0 && event.button !== 1) return;
					if (state.editing !== null) commitEditing();
					const point = pointFromEvent(event);
					state.pointer = { ...point, clientX: event.clientX, clientY: event.clientY };
					if (event.button === 1 || state.spaceHeld) {
						event.preventDefault();
						state.drag = { kind: "pan", startClientX: event.clientX, startClientY: event.clientY, startPanX: panX, startPanY: panY };
						overlay.dataset.dragging = "true";
						hideTip();
						return;
					}
					if (event.button !== 0) return;
					event.preventDefault();
					const sel = state.selection;
					if (sel === null) return;
					const regionHandle = editorHandleAt(sel, point, 9 / zoom);
					if (regionHandle !== null) {
						clearSelected();
						state.drag = { kind: "region-resize", handle: regionHandle, before: { ...sel } };
						overlay.dataset.dragging = "true";
						frame.style.cursor = editorCursorForHandle(regionHandle);
						hideTip();
						return;
					}
					if (state.tool === "select") {
						const selected = selectedOp();
						if (selected !== null && EDITOR_RESIZABLE.has(selected.tool)) {
							const handle = editorHandleAt(editorOpBounds(selected), point, 9 / zoom);
							if (handle !== null) {
								state.drag = { kind: "op-resize", handle, opId: selected.id, startOp: cloneEditorOps([selected])[0], startBounds: editorOpBounds(selected), beforeOps: cloneEditorOps(state.ops) };
								overlay.dataset.dragging = "true";
								frame.style.cursor = editorCursorForHandle(handle);
								hideTip();
								return;
							}
						}
						const tol = 6 / zoom;
						let hit = null;
						for (let index = state.ops.length - 1; index >= 0; index -= 1) {
							if (editorHitTestOp(state.ops[index], point, tol)) { hit = state.ops[index]; break; }
						}
						if (hit !== null) {
							state.selectedId = hit.id;
							renderObjectBox();
							refreshStyleControls();
							state.drag = { kind: "op-move", opId: hit.id, startOp: cloneEditorOps([hit])[0], startBounds: editorOpBounds(hit), startPoint: { ...point }, beforeOps: cloneEditorOps(state.ops) };
							overlay.dataset.dragging = "true";
							frame.style.cursor = "move";
							hideTip();
							return;
						}
						if (state.selectedId !== null) clearSelected();
						if (insideSelection(point)) {
							state.drag = { kind: "region-move", startPoint: { ...point }, startSel: { ...sel }, before: { ...sel } };
							overlay.dataset.dragging = "true";
							frame.style.cursor = "move";
							hideTip();
							return;
						}
						if (state.ops.length === 0) {
							state.drag = { kind: "region-create", startPoint: { ...point }, before: { ...sel } };
							state.selection = { x: point.x, y: point.y, w: 0, h: 0 };
							renderSelection();
							overlay.dataset.dragging = "true";
							hideTip();
						}
						return;
					}
					if (!insideSelection(point)) return;
					if (state.tool === "text") { startText(point); return; }
					if (state.tool === "step") { addStep(point); return; }
					startDrawingOp(point);
					hideTip();
				};

				const onPointerMove = (event) => {
					if (naturalWidth <= 0 || naturalHeight <= 0) return;
					const point = pointFromEvent(event);
					state.pointer = { ...point, clientX: event.clientX, clientY: event.clientY };
					const drag = state.drag;
					if (drag === null) {
						updateHover(point);
						return;
					}
					if (drag.kind === "pan") {
						panX = drag.startPanX + (event.clientX - drag.startClientX);
						panY = drag.startPanY + (event.clientY - drag.startClientY);
						clampPan();
						renderTransform();
						return;
					}
					if (event.cancelable) event.preventDefault();
					if (drag.kind === "region-create") {
						const start = drag.startPoint;
						state.selection = clampRect({ x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), w: Math.abs(point.x - start.x), h: Math.abs(point.y - start.y) }, naturalWidth, naturalHeight);
						renderSelection();
						showTip(`${String(state.selection.w)} × ${String(state.selection.h)}`, point);
						return;
					}
					if (drag.kind === "region-move") {
						const x = clampNumber(drag.startSel.x + (point.x - drag.startPoint.x), 0, Math.max(0, naturalWidth - drag.startSel.w));
						const y = clampNumber(drag.startSel.y + (point.y - drag.startPoint.y), 0, Math.max(0, naturalHeight - drag.startSel.h));
						state.selection = { x: Math.round(x), y: Math.round(y), w: drag.startSel.w, h: drag.startSel.h };
						renderSelection();
						showTip(`${String(state.selection.w)} × ${String(state.selection.h)}`, point);
						return;
					}
					if (drag.kind === "region-resize") {
						const minSize = Math.max(1, MIN_REGION / zoom);
						let rect = editorResizeRect(drag.before, drag.handle, point.x, point.y, minSize);
						rect = editorClampFloatRect(rect, naturalWidth, naturalHeight, minSize);
						state.selection = clampRect(rect, naturalWidth, naturalHeight);
						renderSelection();
						showTip(`${String(state.selection.w)} × ${String(state.selection.h)}`, point);
						return;
					}
					if (drag.kind === "op-create") {
						updateDrawingOp(point);
						repaint();
						return;
					}
					if (drag.kind === "op-move" || drag.kind === "op-resize") updateOpTransform(point, drag);
				};

				const onPointerUp = (event) => {
					const drag = state.drag;
					if (drag === null) return;
					if (drag.kind === "pan") {
						state.drag = null;
						overlay.dataset.dragging = "false";
						updateHover(state.pointer);
						return;
					}
					const point = pointFromEvent(event);
					state.pointer = { ...point, clientX: event.clientX, clientY: event.clientY };
					state.drag = null;
					overlay.dataset.dragging = "false";
					if (drag.kind === "region-create" || drag.kind === "region-move" || drag.kind === "region-resize") finishRegionDrag(drag);
					else if (drag.kind === "op-create") finishDrawingOp(drag);
					else if (drag.kind === "op-move" || drag.kind === "op-resize") finishOpTransform(drag);
					hideTip();
					renderObjectBox();
					refreshStyleControls();
					updateHover(state.pointer);
				};

				const cancelDrag = () => {
					const drag = state.drag;
					if (drag === null) return;
					state.drag = null;
					overlay.dataset.dragging = "false";
					if (drag.kind === "region-create" || drag.kind === "region-move" || drag.kind === "region-resize") {
						if (drag.before) state.selection = { ...drag.before };
						renderSelection();
					} else if (drag.kind === "op-create" || drag.kind === "op-move" || drag.kind === "op-resize") {
						state.ops = drag.beforeOps;
						renderObjectBox();
						repaint();
						refreshStyleControls();
					}
					hideTip();
					updateHover(state.pointer);
				};
				const onPointerCancel = () => cancelDrag();

				const onPointerLeave = () => {
					hideTip();
					if (state.drag === null) frame.style.cursor = "";
				};

				/* ---------- wheel ---------- */
				const onWheel = (event) => {
					if (state.busy) return;
					event.preventDefault();
					let delta = event.deltaY;
					if (event.deltaMode === 1) delta *= 16;
					else if (event.deltaMode === 2) delta *= Math.max(1, stage.clientHeight);
					if (delta === 0) return;
					setZoom(zoom * Math.exp(-delta * 0.0015), { x: event.clientX, y: event.clientY });
				};

				/* ---------- window resize / blur ---------- */
				const onResize = () => {
					if (naturalWidth <= 0 || naturalHeight <= 0) return;
					const wasFit = state.zoomMode === "fit" || Math.abs(zoom - fitScale) < 1e-4;
					fitScale = computeFit();
					if (wasFit) {
						zoom = fitScale;
						panX = 0;
						panY = 0;
						state.zoomMode = "fit";
					} else {
						zoom = clampNumber(zoom, minZoom(), MAX_ZOOM);
					}
					clampPan();
					renderTransform();
				};
				const onWindowBlur = () => {
					state.spaceHeld = false;
					overlay.dataset.space = "false";
				};

				/* ---------- keyboard ---------- */
				const onKeyDown = (event) => {
					if (state.settled || state.editing !== null) return;
					if (event.isComposing || event.keyCode === 229) return;
					const target = event.target;
					if (target !== null && typeof target === "object" && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable === true)) return;
					if (state.busy) return;
					const key = event.key;
					const mod = event.ctrlKey === true || event.metaKey === true;
					if (key === " " || event.code === "Space") {
						if (!event.repeat) { state.spaceHeld = true; overlay.dataset.space = "true"; }
						event.preventDefault();
						event.stopPropagation();
						return;
					}
					if (mod) {
						const lower = key.toLowerCase();
						if (lower === "z") { event.preventDefault(); event.stopPropagation(); if (event.shiftKey) redo(); else undo(); return; }
						if (lower === "y") { event.preventDefault(); event.stopPropagation(); redo(); return; }
						if (lower === "c") { event.preventDefault(); event.stopPropagation(); void runAction("copy"); return; }
						if (lower === "s") { event.preventDefault(); event.stopPropagation(); void runAction("save"); return; }
						if (key === "=" || key === "+") { event.preventDefault(); event.stopPropagation(); zoomAtCenter(1.25); return; }
						if (key === "-") { event.preventDefault(); event.stopPropagation(); zoomAtCenter(1 / 1.25); return; }
						if (key === "0") { event.preventDefault(); event.stopPropagation(); fitView(); return; }
						if (key === "1") { event.preventDefault(); event.stopPropagation(); setZoom(1, null); return; }
						return;
					}
					if (event.altKey === true) return;
					if (key === "Escape") {
						event.preventDefault();
						event.stopPropagation();
						if (state.drag !== null) cancelDrag();
						else if (state.selectedId !== null) clearSelected();
						else cancelEditor();
						return;
					}
					if (key === "Enter") { event.preventDefault(); event.stopPropagation(); void runAction("composer"); return; }
					if (key === "Delete" || key === "Backspace") {
						if (state.selectedId !== null) { event.preventDefault(); event.stopPropagation(); deleteSelected(); }
						return;
					}
					const lower = key.toLowerCase();
					if (Object.prototype.hasOwnProperty.call(EDITOR_SHORTCUT_TOOLS, lower)) {
						event.preventDefault();
						event.stopPropagation();
						setTool(EDITOR_SHORTCUT_TOOLS[lower]);
						return;
					}
					if (/^[1-9]$/.test(key)) {
						const index = Number(key) - 1;
						const tools = ["arrow", "rect", "ellipse", "pen", "marker", "text", "step", "mosaic"];
						if (index < tools.length) { event.preventDefault(); event.stopPropagation(); setTool(tools[index]); }
					}
				};
				const onKeyUp = (event) => {
					if (event.key === " " || event.code === "Space") {
						state.spaceHeld = false;
						overlay.dataset.space = "false";
						if (state.editing === null) { event.preventDefault(); event.stopPropagation(); }
					}
				};

				/* ---------- output ---------- */
				const composite = () => new Promise((resolveComposite, rejectComposite) => {
					const sel = state.selection;
					if (sel === null || sel.w < 1 || sel.h < 1) {
						rejectComposite(new Error(textOf("edNoRegion", en ? "No region selected" : "没有选区")));
						return;
					}
					const width = Math.max(1, Math.round(sel.w));
					const height = Math.max(1, Math.round(sel.h));
					const canvas = document.createElement("canvas");
					canvas.width = width;
					canvas.height = height;
					const context = canvas.getContext("2d");
					if (context === null) {
						rejectComposite(new Error("canvas unavailable"));
						return;
					}
					try {
						context.drawImage(image, sel.x, sel.y, width, height, 0, 0, width, height);
						context.save();
						context.translate(-sel.x, -sel.y);
						const base = baseFor();
						for (const op of state.ops) paintOp(context, op, base, 1);
						context.restore();
					} catch (error) {
						rejectComposite(error);
						return;
					}
					canvasToFile(canvas).then((nextFile) => resolveComposite({ file: nextFile, width, height }), rejectComposite);
				});

				const settle = (result) => {
					if (state.settled) return;
					state.settled = true;
					cleanup();
					resolve(result);
				};
				function cancelEditor() {
					if (state.settled || state.busy) return;
					settle(null);
				}
				async function runAction(kind) {
					if (state.settled || state.busy) return;
					if (kind === "cancel") { cancelEditor(); return; }
					if (kind !== "composer" && kind !== "copy" && kind !== "save" && kind !== "pin" && kind !== "ocr") return;
					if (state.editing !== null) commitEditing();
					if (state.selection === null || state.selection.w < 1 || state.selection.h < 1) return;
					if (kind === "composer" && composerTarget() === null) return;
					setBusy(true);
					let composed;
					try {
						composed = await composite();
					} catch (error) {
						settle({ ok: false, act: "error", error: error instanceof Error ? error.message : String(error), meta: safeMeta });
						return;
					}
					const base = { file: composed.file, width: composed.width, height: composed.height, meta: safeMeta };
					try {
						if (kind === "composer") {
							settle({ ...base, act: "composer", ok: true });
							return;
						}
						if (kind === "copy") {
							const copied = await copyShot(composed.file);
							settle({ ...base, act: "copy", ok: copied });
							return;
						}
						const staged = await uploadPng(composed.file);
						if (kind === "save") {
							const saved = await postAction({ action: "save", path: staged.path }, copy);
							if (settings?.copyAfterSave === true) {
								try { await postAction({ action: "copy", path: staged.path }, copy); } catch { /* save already succeeded */ }
							}
							settle({ ...base, act: "save", ok: true, detail: saved });
							return;
						}
						if (kind === "pin") {
							const body = { action: "pin", path: staged.path, scale: 1 };
							if (typeof safeMeta.x === "number") body.x = Math.round(safeMeta.x + state.selection.x);
							if (typeof safeMeta.y === "number") body.y = Math.round(safeMeta.y + state.selection.y);
							const pinned = await postAction(body, copy);
							settle({ ...base, act: "pin", ok: true, detail: pinned });
							return;
						}
						if (kind === "ocr") {
							const ocr = await postAction({ action: "ocr", path: staged.path }, copy);
							const recognized = typeof ocr?.text === "string" ? ocr.text : "";
							if (recognized.trim() === "") {
								settle({ ...base, act: "ocr", ok: true, empty: true, detail: ocr });
								return;
							}
							let copied = false;
							try {
								if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
									await navigator.clipboard.writeText(recognized);
									copied = true;
								}
							} catch { copied = false; }
							settle({ ...base, act: "ocr", ok: true, copied, detail: ocr });
							return;
						}
					} catch (error) {
						settle({ ...base, act: kind, ok: false, error: error instanceof Error ? error.message : String(error) });
					}
				}

				/* ---------- snap windows ---------- */
				const loadSnapWindows = () => {
					if (safeMeta.mode === "lightbox") return;
					if (settings?.autoSnapToWindow === false) return;
					if (typeof fetch !== "function") return;
					fetch(`${ENDPOINT}?bounds=1`, { credentials: "same-origin" })
						.then((response) => (response.ok ? response.json() : null))
						.then((payload) => {
							if (payload?.ok !== true || !Array.isArray(payload.windows)) return;
							const offsetX = typeof safeMeta.x === "number" ? safeMeta.x : 0;
							const offsetY = typeof safeMeta.y === "number" ? safeMeta.y : 0;
							const list = [];
							for (const win of payload.windows) {
								if (win === null || typeof win !== "object") continue;
								if (typeof win.x !== "number" || typeof win.width !== "number") continue;
								if (typeof win.y !== "number" || typeof win.height !== "number") continue;
								if (win.minimized === true) continue;
								list.push({ x: win.x - offsetX, y: win.y - offsetY, w: win.width, h: win.height });
							}
							snapWindows = list;
						})
						.catch(() => { /* snapping is best-effort */ });
				};

				/* ---------- image load / cleanup ---------- */
				function cleanup() {
					document.removeEventListener("keydown", onKeyDown, true);
					document.removeEventListener("keyup", onKeyUp, true);
					document.removeEventListener("pointermove", onPointerMove);
					document.removeEventListener("pointerup", onPointerUp);
					document.removeEventListener("pointercancel", onPointerCancel);
					window.removeEventListener("blur", onWindowBlur);
					window.removeEventListener("resize", onResize);
					stage.removeEventListener("wheel", onWheel);
					stage.removeEventListener("pointerdown", onPointerDown);
					stage.removeEventListener("pointerleave", onPointerLeave);
					if (state.editing !== null) {
						try { state.editing.input.remove(); } catch { /* ignore */ }
						state.editing = null;
					}
					if (overlay.parentNode !== null && overlay.parentNode !== undefined) overlay.remove();
					if (tip.parentNode !== null && tip.parentNode !== undefined) tip.remove();
					if (objectUrl !== "") {
						try { URL.revokeObjectURL(objectUrl); } catch { /* ignore */ }
						objectUrl = "";
					}
					document.body.style.overflow = previousOverflow;
				}

				image.addEventListener("load", () => {
					if (naturalWidth <= 0) naturalWidth = image.naturalWidth;
					if (naturalHeight <= 0) naturalHeight = image.naturalHeight;
					if (!(naturalWidth > 0) || !(naturalHeight > 0)) { settle(null); return; }
					frame.style.width = `${String(naturalWidth)}px`;
					frame.style.height = `${String(naturalHeight)}px`;
					annotate.width = naturalWidth;
					annotate.height = naturalHeight;
					annotate.style.width = `${String(naturalWidth)}px`;
					annotate.style.height = `${String(naturalHeight)}px`;
					canvasContext = annotate.getContext("2d");
					fitScale = computeFit();
					zoom = fitScale;
					panX = 0;
					panY = 0;
					state.zoomMode = "fit";
					state.unit = 1 / Math.max(zoom, 0.05);
					clampPan();
					renderTransform();
					state.selection = { x: 0, y: 0, w: naturalWidth, h: naturalHeight };
					renderSelection();
					setTool("arrow");
					refreshActions();
				});
				image.addEventListener("error", () => { settle(null); });

				document.body.append(overlay, tip);
				document.body.style.overflow = "hidden";
				stage.addEventListener("wheel", onWheel, { passive: false });
				stage.addEventListener("pointerdown", onPointerDown);
				stage.addEventListener("pointerleave", onPointerLeave);
				document.addEventListener("pointermove", onPointerMove);
				document.addEventListener("pointerup", onPointerUp);
				document.addEventListener("pointercancel", onPointerCancel);
				document.addEventListener("keydown", onKeyDown, true);
				document.addEventListener("keyup", onKeyUp, true);
				window.addEventListener("blur", onWindowBlur);
				window.addEventListener("resize", onResize);
				refreshActions();
				loadSnapWindows();
				try {
					objectUrl = URL.createObjectURL(file);
					image.src = objectUrl;
				} catch {
					settle(null);
				}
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
					box.className = inline === null ? "dsh-shot-ed-panel dsh-shot-set-modal" : "dsh-shot-ed-panel";
					const draft = { ...current };

					/* native settings geometry: title, group headings, one card per group */
					const root = document.createElement("div");
					root.className = "dsh-shot-set";
					root.dataset.dshScreenshot = "settings.panel";
					/* Native pages render their own h2 (GeneralSection does), so the inline
					   section renders one too; the shell adds no title of its own. */
					const title = document.createElement("h2");
					title.className = "dsh-shot-set-title";
					title.textContent = copy.edSettings;
					root.append(title);

					let groupSeq = 0;
					const card = (labelText) => {
						/* native groups are <section aria-labelledby> so screen readers
						   announce the heading before the rows */
						groupSeq += 1;
						const section = document.createElement("section");
						section.className = "dsh-shot-set-group";
						const heading = document.createElement("h3");
						heading.className = "dsh-shot-set-group-title";
						heading.id = `dsh-shot-set-group-${String(groupSeq)}`;
						heading.textContent = labelText;
						section.setAttribute("aria-labelledby", heading.id);
						const body = document.createElement("div");
						body.className = "dsh-shot-set-card";
						section.append(heading, body);
						root.append(section);
						return body;
					};

					const row = (host, labelText, description, control) => {
						const line = document.createElement("div");
						line.className = "dsh-shot-set-row";
						const stack = document.createElement("div");
						stack.className = "dsh-shot-set-text";
						const name = document.createElement("div");
						name.className = "dsh-shot-set-row-title";
						name.textContent = labelText;
						stack.append(name);
						if (typeof description === "string" && description !== "") {
							const hint = document.createElement("div");
							hint.className = "dsh-shot-set-row-desc";
							hint.textContent = description;
							stack.append(hint);
						}
						line.append(stack, control);
						/* native cards separate rows with their own 1px divider element,
						   so the row itself carries no border and keeps the 76px height */
						if (host.children.length > 0) {
							const divider = document.createElement("div");
							divider.className = "dsh-shot-set-divider";
							divider.setAttribute("aria-hidden", "true");
							host.append(divider);
						}
						host.append(line);
						return line;
					};

					const select = (values, labels, value, onChange) => {
						const control = document.createElement("select");
						control.className = "dsh-shot-set-select";
						for (const item of values) {
							const option = document.createElement("option");
							option.value = item;
							option.textContent = labels[item] ?? item;
							control.append(option);
						}
						control.value = value;
						control.addEventListener("change", () => {
							onChange(control.value);
						});
						return control;
					};

					const input = (type, value, onChange, extra) => {
						const control = document.createElement("input");
						control.type = type;
						control.className = "dsh-shot-set-input";
						control.value = value;
						for (const key of Object.keys(extra ?? {})) control.setAttribute(key, String(extra[key]));
						control.addEventListener("input", () => {
							onChange(control.value);
						});
						return control;
					};

					const toggle = (checked, onChange) => {
						const control = document.createElement("button");
						control.type = "button";
						control.className = "dsh-shot-set-switch";
						control.setAttribute("role", "switch");
						control.setAttribute("aria-checked", checked ? "true" : "false");
						const thumb = document.createElement("span");
						thumb.className = "dsh-shot-set-thumb";
						control.append(thumb);
						control.addEventListener("click", () => {
							const next = control.getAttribute("aria-checked") !== "true";
							control.setAttribute("aria-checked", next ? "true" : "false");
							onChange(next);
						});
						return control;
					};

					const capture = card(copy.edGroupCapture);
					row(
						capture,
						copy.edDefaultMode,
						copy.edDescDefaultMode,
						select(
							["region", "window", "active", "screen"],
							{
								region: copy.edModeRegion,
								window: copy.edModeWindow,
								active: copy.edModeActive,
								screen: copy.edModeScreen,
							},
							typeof draft.defaultMode === "string" ? draft.defaultMode : "region",
							(value) => {
								draft.defaultMode = value;
							},
						),
					);
					row(
						capture,
						copy.edDelay,
						copy.edDescDelay,
						input("number", String(typeof draft.delayMs === "number" ? draft.delayMs : 0), (value) => {
							draft.delayMs = clampNumber(Number(value), 0, 10000);
						}, { min: 0, max: 10000, step: 500 }),
					);
					row(
						capture,
						copy.edSnap,
						copy.edDescSnap,
						toggle(draft.autoSnapToWindow === true, (value) => {
							draft.autoSnapToWindow = value;
						}),
					);
					row(
						capture,
						copy.edHideDsh,
						copy.edDescHideDsh,
						toggle(draft.hideDsh === true, (value) => {
							draft.hideDsh = value;
						}),
					);

					const saving = card(copy.edGroupSave);
					row(
						saving,
						copy.edFormat,
						copy.edDescFormat,
						select(["png", "jpg"], { png: "PNG", jpg: "JPG" }, draft.format === "jpg" ? "jpg" : "png", (value) => {
							draft.format = value;
						}),
					);
					row(
						saving,
						copy.edSaveDir,
						copy.edDescSaveDir,
						input("text", typeof draft.saveDir === "string" ? draft.saveDir : "", (value) => {
							draft.saveDir = value;
						}),
					);
					row(
						saving,
						copy.edNamePattern,
						copy.edDescNamePattern,
						input("text", typeof draft.fileNamePattern === "string" ? draft.fileNamePattern : "", (value) => {
							draft.fileNamePattern = value;
						}),
					);
					row(
						saving,
						copy.edCopyAfterSave,
						copy.edDescCopyAfterSave,
						toggle(draft.copyAfterSave === true, (value) => {
							draft.copyAfterSave = value;
						}),
					);

					const hotkey = card(copy.edGroupHotkey);
					row(
						hotkey,
						copy.edHotkeyKey,
						copy.edDescHotkeyEnabled,
						toggle(draft.globalHotkeyEnabled === true, (value) => {
							draft.globalHotkeyEnabled = value;
						}),
					);
					row(
						hotkey,
						copy.edHotkey,
						copy.edHotkeyHint,
						input("text", typeof draft.globalHotkey === "string" ? draft.globalHotkey : "Shift+Alt+S", (value) => {
							draft.globalHotkey = value;
						}),
					);

					const foot = document.createElement("div");
					foot.className = "dsh-shot-set-foot";
					/* native rows report through a status line beside the action, so the
					   button label never has to carry the outcome */
					const status = document.createElement("div");
					status.className = "dsh-shot-set-status";
					status.setAttribute("role", "status");
					status.setAttribute("aria-live", "polite");
					foot.append(status);
					let statusTimer = 0;
					const report = (message, tone) => {
						window.clearTimeout(statusTimer);
						status.textContent = message;
						if (typeof tone === "string") status.dataset.tone = tone;
						else delete status.dataset.tone;
						if (message !== "") {
							statusTimer = window.setTimeout(() => {
								status.textContent = "";
								delete status.dataset.tone;
							}, NOTE_MS);
						}
					};
					if (inline === null) {
						const closeButton = document.createElement("button");
						closeButton.type = "button";
						closeButton.className = "dsh-shot-set-secondary";
						closeButton.textContent = copy.edSettingsClose;
						closeButton.addEventListener("click", () => {
							close(null);
						});
						foot.append(closeButton);
					}
					const saveButton = document.createElement("button");
					saveButton.type = "button";
					saveButton.className = "dsh-shot-set-primary";
					saveButton.textContent = copy.edSettingsSave;
					saveButton.addEventListener("click", () => {
						saveButton.disabled = true;
						report("", null);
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
										report(copy.edSettingsSaved, "ok");
										return;
									}
									close(next);
								},
								() => {
									saveButton.disabled = false;
									report(copy.edSettingsFailed, "error");
								},
							);
					});
					foot.append(saveButton);
					root.append(foot);
					box.append(root);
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

		/* ---- _c14.js ---- */
		const EDITOR_CSS_EXTRA = `
.dsh-shot-ed-panel-shell { align-items:center; justify-content:center; }
.dsh-shot-ed-panel-shell .dsh-shot-ed-panel { position:relative; }

/* the same panel mounted as a settings page section */
.dsh-shot-section { display:block; width:100%; min-width:0; }
.dsh-shot-panel-inline .dsh-shot-ed-panel { position:static; width:100%; max-width:none; max-height:none; overflow:visible;
  box-sizing:border-box; padding:0; border:0; border-radius:0; background:transparent; box-shadow:none; }
.dsh-shot-lightbox-annotate { font-family:inherit; border:0; font-size:13px;
  background:var(--dsw-alias-brand-primary, #ef4444); color:var(--dsw-alias-label-on-color, #fff); }
.dsh-shot-lightbox-annotate:disabled { opacity:.55; cursor:default; }
.dsh-shot-ed input.dsh-shot-ed-toggle { flex:1; min-width:0; box-sizing:border-box; padding:5px 7px; border-radius:6px;
  font:inherit; font-size:12px; color:inherit; background:rgba(127,127,127,.14); border:1px solid rgba(127,127,127,.28); }
/* settings page: native card / row / switch geometry (dsw tokens, no fallbacks where the shell defines them) */
.dsh-shot-set { display:flex; flex-direction:column; gap:28px; width:100%; min-width:0; padding:8px 0;
  color:var(--dsw-alias-label-primary); }
.dsh-shot-set-title { margin:0 0 -4px; font-size:18px; line-height:28px; font-weight:500; }
.dsh-shot-set-group { display:flex; flex-direction:column; gap:10px; min-width:0; }
.dsh-shot-set-group-title { margin:0; font-size:13px; line-height:22px; font-weight:500; color:var(--dsw-alias-label-primary); }
.dsh-shot-set-card { min-width:0; padding:0 16px; border:0.5px solid var(--dsw-alias-settings-card-stroke, rgba(127,127,127,.24));
  border-radius:var(--dsw-radius-xl, 16px); background:var(--dsw-alias-settings-card-fill, transparent); }
.dsh-shot-set-row { display:flex; align-items:center; gap:8px; padding:16px 0; }
.dsh-shot-set-divider { flex:none; height:1px; box-sizing:border-box;
  border-top:0.5px solid var(--dsw-alias-border-l2, rgba(127,127,127,.18)); }
.dsh-shot-set-text { flex:1; min-width:0; display:flex; flex-direction:column; gap:4px; padding-right:48px; }
.dsh-shot-set-row-title { font-size:14px; font-weight:400; line-height:22px; color:var(--dsw-alias-label-primary); }
.dsh-shot-set-row-desc { font-size:12px; font-weight:400; line-height:18px;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, inherit)); }
.dsh-shot-set-select, .dsh-shot-set-input { box-sizing:border-box; font:inherit; font-size:14px; line-height:22px;
  color:var(--dsw-alias-label-primary); border-radius:var(--dsw-radius-md, 8px); }
/* native selector: 36px pill on the platform surface, chevron on the right */
.dsh-shot-set-select { flex:none; height:36px; min-width:132px; padding:0 34px 0 14px; border:none;
  appearance:none; -webkit-appearance:none; cursor:pointer;
  background-color:var(--dsw-alias-bg-module-platform, rgba(127,127,127,.14));
  background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16' fill='none' stroke='%23888f9c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M4 6.5 8 10.5 12 6.5'/%3E%3C/svg%3E");
  background-repeat:no-repeat; background-position:right 12px center; }
@media (hover:hover) { .dsh-shot-set-select:hover { background-color:var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.2)); } }
/* native has no bordered text field; its row controls are all the same
   platform-fill pill (select / stepper / shortcut button), so inputs join them */
.dsh-shot-set-input { flex:none; width:220px; height:36px; padding:0 14px; border:none;
  border-radius:var(--dsw-radius-md, 12px); background:var(--dsw-alias-bg-module-platform, #f5f6f7);
  outline:none; }
.dsh-shot-set-input:focus { box-shadow:inset 0 0 0 1px var(--dsw-alias-state-business-primary, #4f7dff); }
.dsh-shot-set-input[type="number"] { width:120px; }
.dsh-shot-set-select:focus-visible, .dsh-shot-set-primary:focus-visible, .dsh-shot-set-secondary:focus-visible,
.dsh-shot-set-switch:focus-visible { outline:var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4f7dff));
  outline-offset:2px; }
.dsh-shot-set-switch { appearance:none; flex:none; position:relative; width:36px; height:20px; padding:2px;
  box-sizing:border-box; border:0; border-radius:999px; corner-shape:round;
  background:var(--dsw-alias-border-l3, rgba(127,127,127,.4)); cursor:pointer; transition:background .15s ease; }
.dsh-shot-set-switch[aria-checked="true"] { background:var(--dsw-alias-brand-primary, #4f7dff); }
.dsh-shot-set-switch:disabled { opacity:.5; cursor:default; }
.dsh-shot-set-thumb { display:block; width:16px; height:16px; border-radius:50%; corner-shape:round;
  background:var(--dsw-alias-label-primary-foreground, #fff); transition:transform 120ms ease; }
.dsh-shot-set-switch[aria-checked="false"] .dsh-shot-set-thumb { background:var(--dsw-alias-switch-thumb, var(--dsw-alias-label-primary-foreground, #fff)); }
.dsh-shot-set-switch[aria-checked="true"] .dsh-shot-set-thumb { transform:translateX(16px); }
.dsh-shot-set-foot { display:flex; align-items:center; justify-content:flex-end; gap:8px; min-width:0; }
.dsh-shot-set-status { flex:1; min-width:0; overflow:hidden; font-size:12px; line-height:18px; text-align:left;
  color:var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, inherit)); text-overflow:ellipsis; white-space:nowrap; }
.dsh-shot-set-status[data-tone="error"] { color:var(--dsw-alias-state-error-primary, #f5544d); }
.dsh-shot-set-status[data-tone="ok"] { color:var(--dsw-alias-state-success-primary, var(--dsw-alias-label-secondary, inherit)); }
/* native primary button: fill and foreground are a matched pair, so the label
   stays readable when the shell flips the brand colour to near-white in dark */
/* native primary action (dialog confirm): radius 8, weight 400, 8x16 padding */
.dsh-shot-set-primary { appearance:none; flex:none; height:36px; padding:0 16px; border:0;
  border-radius:var(--dsw-radius-sm, 8px); background:var(--dsw-alias-button-primary-fill, rgb(15,17,21));
  color:var(--dsw-alias-label-primary-foreground, #fff); font:inherit; font-size:14px; line-height:22px;
  font-weight:400; cursor:pointer; }
@media (hover:hover) {
  .dsh-shot-set-primary:hover:not(:disabled) { background:var(--dsw-alias-button-primary-hover, #3c3c3d); }
}
.dsh-shot-set-primary:disabled { opacity:.5; cursor:default; }
/* native outline button: a transparent border keeps layout, the inset stroke
   stays crisp at fractional widths */
/* native outline action: transparent fill, hairline inset stroke, weight 400 */
.dsh-shot-set-secondary { appearance:none; flex:none; height:36px; padding:0 16px; border:0;
  border-radius:var(--dsw-radius-sm, 8px);
  box-shadow:inset 0 0 0 0.666667px var(--dsh-button-outline-color, rgba(0,0,0,.12));
  background:transparent; color:var(--dsw-alias-label-primary); font:inherit; font-size:14px;
  line-height:22px; font-weight:400; cursor:pointer; }
@media (hover:hover) {
  .dsh-shot-set-secondary:hover:not(:disabled) { background:var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.1)); }
}
.dsh-shot-ed-panel-shell .dsh-shot-ed-panel.dsh-shot-set-modal { position:relative; z-index:1; width:560px; max-width:calc(100vw - 48px);
  max-height:min(760px, 86vh); overflow:auto; padding:24px; border:0;
  border-radius:var(--dsw-radius-panel, 16px); background:var(--dsw-alias-bg-layer-2, #1c2027);
  color:var(--dsw-alias-label-primary, #e9eef7); box-shadow:var(--dsw-elevation-prominent, 0 24px 64px rgba(0,0,0,.5)); }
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
			return editorResult(edited, copy, meta);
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
					void annotatePreview(image, copy)
						.then((result) => {
							if (result !== null && typeof result.message === "string" && result.message !== "") note(result.message);
						})
						.catch((error) => note(reasonOf(error)))
						.finally(() => {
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
			if (edited.act === "composer") {
				const record = composerTarget();
				if (record !== null) return attachInto(record, edited.file, next, copy);
				if (await copyShot(edited.file)) {
					return { ok: true, phase: "done", message: `${copy.copied}${describe(next)}`, meta: next };
				}
				return { ok: false, phase: "error", message: copy.copyFailed, meta: next };
			}
			if (edited.act === "copy") {
				if (edited.ok === true) {
					return { ok: true, phase: "done", message: `${copy.copied}${describe(next)}`, meta: next };
				}
				return { ok: false, phase: "error", message: copy.copyFailed, meta: next };
			}
			return editorResult(edited, copy, next);
		}

		/**
		 * Translate an editor action other than composer/copy into the toast the
		 * surrounding flow reports. Save, pin and OCR already ran inside the editor.
		 */
		function editorResult(edited, copy, meta) {
			const next = { ...meta, width: edited.width, height: edited.height };
			const failed = (message) => ({ ok: false, phase: "error", message, meta: next });
			if (edited.act === "save") {
				if (edited.ok === true) return { ok: true, phase: "done", message: `${copy.edSaved}${describe(next)}`, meta: next, detail: edited.detail };
				return failed(edited.error ?? copy.edSaveFailed);
			}
			if (edited.act === "pin") {
				if (edited.ok === true) return { ok: true, phase: "done", message: `${copy.edPinned}${describe(next)}`, meta: next, detail: edited.detail };
				return failed(edited.error ?? copy.edPinFailed);
			}
			if (edited.act === "ocr") {
				if (edited.ok !== true) return failed(edited.error ?? copy.edOcrFailed);
				if (edited.empty === true) return { ok: true, phase: "done", message: copy.edOcrEmpty, meta: next, detail: edited.detail };
				if (edited.copied === true) return { ok: true, phase: "done", message: copy.edOcrDone, meta: next, detail: edited.detail };
				return { ok: true, phase: "done", message: copy.edOcrNotCopied, meta: next, detail: edited.detail };
			}
			return failed(edited.error ?? copy.failed);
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

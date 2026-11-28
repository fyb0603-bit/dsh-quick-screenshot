# dsh-quick-screenshot

[English](README.md) | 中文

仓库：https://github.com/fyb0603-bit/dsh-quick-screenshot · 许可：MIT

一键截取 DeepSeek Harness 窗口、指定应用窗口、整个桌面或框选区域，并直接放进输入框草稿。截取其他窗口/桌面时会先最小化 DSH 界面，避免 DSH 挡住目标。

它是一个自包含的 DSH bundle：Host 半边用平台自带的工具截取 DSH 窗口（或指定窗口、整个桌面），通过一条带鉴权的 Fetch 路由把 PNG 交给页面；Client 半边是手写的 `./client` bundle。

## 它加了什么

| 位置 | 结果 |
| --- | --- |
| `shell.overlay` | **浮在整个窗口上的**相机控件，因此在任意页面都能截图——不再局限于挂着 composer 的页面。可拖到任意位置，位置记在 `localStorage`。 |
| `conversation.input.left` | 同一个控件也放在输入框左侧工具行里，`+` 旁边 |

| 手势 | 截取目标 |
| --- | --- |
| 点击 | DeepSeek Harness 窗口（标题含 `DeepSeek Harness` 的最大可见窗口；找不到就用前台窗口） |
| Shift+点击 | 整个桌面（所有显示器），随后弹出框选遮罩 |
| Alt+点击 | 当前前台窗口 |
| `Ctrl+Shift+S` | 等同点击，在页面任意位置都可用 |
| 相机右侧 `▾`（或右键任一相机） | 打开窗口选择器，选择任意可见/最小化的应用窗口 |

Shift+点击后，整屏截图会先显示框选遮罩：拖动选择区域，`Enter` 或「添加选区」确认，`Esc` 取消；「使用整张」或双击图片则保留整屏。框选结果按原始像素裁切为新的 PNG，不经过二次缩放。操作栏固定在遮罩底部，避开 DSH 标题栏和窗口控制，按钮中心可直接点击。

窗口选择器（`GET /api/quick-screenshot?windows=1`）会列出标题、进程名、窗口尺寸和最小化状态；DSH 排在最前，其余按窗口的 z-order 排列，最小化窗口排在最后。工具窗口/托盘面板会被过滤掉。选中后按窗口句柄精确截取；窗口在列表打开后关闭时返回 `WINDOW_GONE`，不会悄悄改截前台窗口。最小化的目标会临时恢复，截完再最小化回去。

选择器支持键盘操作：`↑`/`↓` 移动，`Home`/`End` 跳到首尾，`Enter` 截取当前行，`Esc` 关闭；面板会随页面滚动重新定位，并始终夹在视口内。`▾` 再点一次是关闭，而不是关闭后立刻重开。

截取桌面、框选或其他应用窗口时，宿主会先最小化 DSH，截完再恢复，所以 DSH 的界面不会挡住内容。选择 DSH 窗口本身时不会最小化。DPI-unaware 的老应用会按逻辑尺寸绘制 `PrintWindow`，宿主会检测并缩放回物理像素，避免截图右侧/底部出现白边。

图片落到哪里取决于当前屏幕：挂着 composer 时进它的草稿（成为附件，下一条消息直接带着图）；页面上没有 composer 时进系统剪贴板，等你回到对话页粘贴。点击不会抢键盘——`mousedown` 已 preventDefault，光标留在原处。

控件就地汇报结果：宿主截图时转圈，之后几秒显示「已放入输入框」与截取尺寸，失败时显示宿主返回的原因；悬停提示里带着完整手势列表与最近一次结果。

## 截图直接进输入框

截图完成就结束：区域 / 窗口 / 桌面截完，PNG 直接成为 composer 草稿里的附件，下一条消息带着图发出去。**不再弹编辑器**——默认路径上没有任何多余点击。页面上没有 composer 时进系统剪贴板。

需要标注时，在对话框里点任意图片放大预览，预览右下角会出现「标注编辑」按钮，点它才进编辑器。工具栏上不再有 `✎`。

## 标注编辑器（从放大预览进入）

入口在对话图片的放大预览（lightbox）上：预览里点「标注编辑」，当前图片的像素直接作为编辑底图，改完点「完成」进入 composer 草稿（无 composer 时进剪贴板）。

只做三件事：裁切、圈画、箭头。

| 工具 | 快捷键 | 说明 |
| --- | --- | --- |
| 选择 | `1` | 移动/缩放选区，不画东西（默认工具） |
| 箭头 | `2` | 带实心三角头，自动随长度收放 |
| 画笔 | `3` | 自由折线，单点落笔成圆点 |

选区可 8 向调整（四角 + 四边手柄），松手时按 `autoSnapToWindow` 自动吸附到窗口边界；拖出不足 6px 视为取消，`Esc` 先清空选区、再按一次才退出。拖动时角落显示实际像素尺寸。

再点一次已经选中的工具（箭头或画笔）就退出绘制模式，回到「选择」——同一个按钮按第三下还会重新选中，来回切换不用去够别处。

标注颜色固定红色 `#FF3B30`，线宽固定 4px——不提供色板与粗细调节。`Ctrl+Z` / `Ctrl+Shift+Z`（或 `Ctrl+Y`）撤销重做，`Ctrl+C` 直接复制当前合成图。

按钮全在**底部一条横栏**：左边 `箭头`/`画笔`/`撤销`/`重做`，右边 `取消`/`复制`/`完成`。顶部只剩标题与尺寸读数。

「完成」（`Enter`）把合成图放进 composer 草稿（没有 composer 则进剪贴板）。

## 录屏

点相机旁的 `●`（或快捷键命令 `screenshot.record`）进入录屏框选，拖出矩形后开始录制：`ffmpeg` 用 `gdigrab` 抓该矩形，fragment 化 mp4 边录边落盘，停止时 remux 成标准 mp4（`-c copy -movflags +faststart`）；选 `gif` 时按 10fps 缩放编码并 `-loop 0`。浮动计时条显示 `mm:ss`，停止后路径进剪贴板，`Esc` 走取消分支并删除半成品。

录制矩形按虚拟屏坐标发送，多显示器负坐标也正确；帧率默认 10，`durationMs > 0` 时自动到时停止。

## 钉图

「钉图」把当前合成图贴成**置顶窗口**（WinForms，独立 PowerShell 进程）：可拖动、滚轮缩放在 0.2–8× 之间、双击复制并关闭、右键菜单调透明度与关闭。窗口标题为 `DSH-PIN-<pid>`，宿主用这个前缀做枚举，`unpin` 传具体 id 关一个、传 `0` 关全部。快捷键命令 `screenshot.pinLast` 直接钉最近一张。

## OCR

「OCR」走 Windows 自带 `Windows.Media.Ocr`，优先用户语言，其次 `zh-CN`、`en-US`；返回文本 + 逐行结果，客户端把整段写进剪贴板并显示行数。本机只装了 `zh-CN` 语言包，其它语言的识别需要先在系统里装对应 OCR 语言。

## 设置页

在 DSH 设置对话框的左侧导航里点「截图设置」（slot `settings.section`，id `screenshot`，order 40）。表单读 `GET /api/quick-screenshot?settings=1`，保存走 `POST {action:"settings"}`，落盘在 `~/.dsh/plugins/dsh-quick-screenshot/settings.json`（临时文件 + rename，未知键丢弃）；保存后按钮短暂显示「设置已保存」，页面不关闭。可调：默认模式、保存格式、录屏格式、保存目录、文件名模板、延时（0–10000ms）、全局快捷键、隐藏 DSH、保存后复制、窗口吸附、全局热键开关。标注颜色与线宽固定（红 `#FF3B30`、4px）。工具栏上不再有 `⚙`。

## 快捷键

客户端通过 `ctx.shortcuts` 注册三条命令，用户可在设置「快捷键」页改键：

| 命令 | 默认键（desktop） | 默认键（web） |
| --- | --- | --- |
| `screenshot.capture` | `Shift+Alt+A` | `Ctrl+Shift+S` |

应用内热键由 DSH 自己派发；设置面板里的「全局快捷键」（默认 `Shift+Alt+S`）是另一套机制，
两者可以不同。
| `screenshot.record` | 未绑定 | 未绑定 |
| `screenshot.pinLast` | 未绑定 | 未绑定 |

`ctx.shortcuts` 不可用时退回页面内 `keydown` 监听。

### 全局热键（可选，默认关闭）

Electron 主进程没有向渲染端暴露 `globalShortcut`，所以「DSH 不聚焦也能截图」由常驻 PowerShell 助手实现：开启后宿主拉起 `assets/hotkey-helper.ps1`，它用 `RegisterHotKey` + `IMessageFilter` 监听 `WM_HOTKEY`，触发时 `POST {action:"hotkeyFired"}` 到插件的免鉴权回环路由 `POST /api/quick-screenshot/hotkey`（助手在浏览器外运行、没有会话 cookie，走鉴权的 Fetch 路由会被 401；该回环路由拒绝非本机 `Host`）。页面每 800ms 轮询 `GET ?hotkeyEvent=1`（仅当 `globalHotkeyEnabled` 为 true 时启轮询；保存设置面板会连带 `POST {action:"hotkey",enabled}` 启停助手），拿到自增序号后执行截图。助手 pid/stop 文件在 `%TEMP%\dsh-screenshot\hotkey-helper.pid|.stop`，关闭开关或卸载时按 stop 文件优雅退出，1.5s 不退再强杀。助手**不带** `detached: true` 启动——Windows 上那会设 `DETACHED_PROCESS`，隐藏的 WinForms 消息泵几百毫秒内就死。若该组合已被别的程序占用，开启会返回 `409 HOTKEY_TAKEN`，而不是假装成功。

## 图片落到哪里

挂着 composer 时，Client 半边走的是 composer 自己粘贴/拖拽时的同一条路：

1. `POST /api/quick-screenshot` 返回 PNG 字节（外加一小段元数据响应头）。
2. `ctx.conversation.createDrafts(sessionId, [file])` 登记这个浏览器文件并返回草稿 id。
3. 标准 prop `inputActions` 用 `addAttachments(ids)` 把这些 id 收进当前草稿——附件栏随即出现缩略图，发送时图片随消息一起序列化。

页面上**没有** composer 时（插件页、轨迹、设置…），同一张截图会写进系统剪贴板，
结果气泡会说明这一点——等你到了对话页直接粘贴即可。如果剪贴板拒绝写入，
气泡会改成给出落盘的 PNG 路径。

这些服务不可用时，客户端退回在 `[data-composer-input="true"]` 上派发一个携带该文件的合成 `paste` 事件——和手动粘贴走的是同一条路。

## 宿主路由

`GET /api/quick-screenshot` 说明当前宿主能截什么（`supported`、`platform`、`tool`、`modes`、`directory`）；`GET /api/quick-screenshot?windows=1` 返回可截取的窗口列表；`POST /api/quick-screenshot` 接受可选 JSON 体并返回 PNG：

```json
{ "mode": "window", "hwnd": 123456, "hideDsh": true, "maxDimension": 0 }
```

| 字段 | 含义 |
| --- | --- |
| `mode` | `window`（默认）、`active` 或 `screen` |
| `titlePattern` | `window` 模式匹配的窗口标题，默认 `DeepSeek Harness` |
| `hwnd` | 可选；`window` 模式直接截取这个窗口句柄（窗口选择器使用） |
| `hideDsh` | `true` 时截图前最小化 DSH，截完恢复；截取 DSH 自己时自动忽略 |
| `maxDimension` | 可选的最长边上限；`0` 保持原始截取尺寸 |

响应是 `image/png`，带 `Cache-Control: no-store`，并用一个 `X-Screenshot` 头携带 percent-encoded JSON 元数据（`mode`、`method`、`window`、`width`、`height`、`bytes`、`path`）。失败时返回 JSON，带稳定的 `code`（`CAPTURE_UNSUPPORTED`、`CAPTURE_TIMEOUT`、`CAPTURE_FAILED`、`METHOD_NOT_ALLOWED`，以及窗口选择器的 `WINDOW_GONE`、`WINDOW_NOT_FOUND`、`WINDOW_GEOMETRY`、`WINDOW_RESTORE_FAILED`）与面向使用者的说明。两种方法都通过 `ctx.connection.fetch` 注册，因此共享的 `/api` 桥会先做 Host/Origin 校验与浏览器 cookie 鉴权。

### 动作路由（v2）

`POST /api/quick-screenshot` 带 `action` 字段时走动作分发，不再截图：

| action | 请求字段 | 返回 |
| --- | --- | --- |
| `upload` | `dataUrl`（PNG data URL） | `{ok,path,bytes,width,height}` |
| `ocr` | `path` | `{ok,path,text,lines,language,width,height}` |
| `pin` | `path`、`x`、`y`、`scale` | `{ok,pinId,path}` |
| `unpin` | `pinId`（`0` 表示全部） | `{ok,closed}` |
| `save` | `path`、可选 `saveDir`/`fileName` | `{ok,path,bytes}`，取消时 `code:"CANCELLED"` |
| `copy` | `path` | `{ok,path}` |
| `record` | `x`、`y`、`width`、`height`、`fps`、`format`、`durationMs` | `{ok,jobId,path,pid}` |
| `recordStop` / `recordCancel` | `jobId` | `{ok,path,bytes,format,durationMs}` |
| `settings` | 无（读）或 `settings`（写） | `{ok,settings}` |
| `hotkey` | `enabled` | `{ok,pid}` |
| `hotkeyFired` | — | `{ok,seq}` |

查询串：`?windows=1`、`?bounds=1`（虚拟屏矩形 + DPI + 全部窗口坐标，供吸附）、`?settings=1`、`?hotkeyEvent=1`。

## 截图后端

| 平台 | 工具 | 说明 |
| --- | --- | --- |
| Windows | `powershell.exe` + `System.Drawing` | 先 `PrintWindow(PW_RENDERFULLCONTENT)`，被遮挡的窗口也能截；结果是一片纯色时，把窗口提到前台再按同一矩形读屏。Per-monitor-v2 DPI aware。 |
| macOS | `screencapture -x -o` | 整屏截取；`window`/`active` 都落到当前显示器。 |
| Linux | 依次尝试 `gnome-screenshot`、`spectacle`、`grim`、`import`、`scrot` | 整屏截取。 |

`DSH_SCREENSHOT_POWERSHELL` 可覆盖 Windows 使用的 shell（只装了 PowerShell 7 时有用）。

截图暂存在 `<tmpdir>/dsh-screenshot/`，目录只保留最新 24 个文件，因此插件不持有持久状态、也不会无限增长。同一时刻只截一张：并发点击排队，而不是抢跑。

## 安装

用 DSH 插件管理器的 `install_bundle` 指向本目录（本地路径 spec），或先用 pnpm 装好再写进 profile 的 `dsh.profile.bundles`。bundle 的 patch 插入一行 `id: screenshot`，指向本包。

从 GitHub 直接装，无构建步骤：

```sh
dsh plugin --profile web add github:fyb0603-bit/dsh-quick-screenshot
```

## 发布到插件市场

市场列表来自精选仓库 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)，不在市场自己的仓库里——上架就是去那边提一个条目文件的 PR。[`PUBLISHING.md`](PUBLISHING.md) 写了完整路径（命名冲突、必需的 `dsh.bundle` manifest、`dsh-plugin` topic、仓库创建满 1 天的规则、条目 YAML、npm/tarball 选项与 CI 清单）。[`screenshots.json`](screenshots.json) 已经在本仓库内声明了商店截图。

新的 Loader 行会让 Host 半边随之加载。**之后修改 `lib/index.js` 需要重启一次 Host**，因为 Loader 在进程存活期间保留 Node 的模块缓存；`lib/client.js` 在行开关时会重新从磁盘读取（bundle 字节以 mtime、ctime、size 作为版本）。

## 测试

两套测试都离线运行、不需要浏览器：

```bash
node scripts/selftest.mjs        # 宿主路由与真实截图
node scripts/client-smoke.mjs    # 客户端 bundle、控件与附件流
```

`scripts/selftest.mjs` 用 Fetch `Request`/`Response` 驱动路由，不启动 PowerShell：capabilities、settings 读取、未知 action 返回 `BAD_ACTION`、热键事件序号自增、合法 PNG data URL 的上传落盘、非 PNG 被拒、越界录制矩形被拒。

`.github/workflows/test.yml` 在每次 push 与 PR 上带该标志跑两套测试，因此没有桌面的机器上仓库也能保持绿色。

`scripts/client-smoke.mjs` 用桩模块加载器与最小 React 桩来评估 bundle：断言 31 个导出齐全、`inject` 含 `shortcuts`、中英文案都在；`apply` 在**没有** shortcuts 服务时注册三个 slot（`shell.overlay`、`conversation.input.left`、`settings.section`）并挂上 keydown 兜底与 lightbox 观察器；**有** shortcuts 服务时注册出 `screenshot.capture` / `screenshot.record` / `screenshot.pinLast` 三条命令，并断言默认键为 desktop `Shift+Alt+A`、web `Ctrl+Shift+S`，每条 `resolve({modal:null})` 都返回可执行 handler，且 `modals: ["other"]` 让它在「没有声明快捷键作用域的普通弹窗」打开时也能触发。

## 已知限制

- **窗口截图排除遮挡它的其它窗口，但也不含弹窗。** `PrintWindow` 渲染的是该窗口自身的内容；独立弹窗里画出的右键菜单不属于它。
- **按矩形读屏的兜底需要窗口在最上面。** 它只在 `PrintWindow` 返回纯色图时启用，且会先把目标窗口提到前台。
- **macOS 与 Linux 截的是整屏**，不是某个选定的窗口。
- **图片需要支持视觉的模型。** 纯文本模型会在发送时由 composer 自己的错误条拒绝该附件。
- **组合键是 Web 侧的。** 浏览器若保留了 `Ctrl+Shift+S`（另存为），它在页面看到之前就被吞掉；按钮始终可用。
- **Electron 桌面壳的页面由 `http://127.0.0.1:<port>` 提供**，因此 Client 半边在那里同样是同源请求 `/api/quick-screenshot`。

## 归属

本包衍生自 [JackEngineer/dsh-quick-screenshot](https://github.com/JackEngineer/dsh-quick-screenshot)（v1.0.0，MIT）。上游版权声明保留在 [LICENSE](LICENSE) 中；2.x 的新增与修改由 [fyb0603-bit](https://github.com/fyb0603-bit) 完成。

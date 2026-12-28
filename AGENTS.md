# AGENTS.md — 电子护理记录系统

面向 AI 编码代理的项目说明。动手前先读这里，保持与现有架构一致。

## 项目是什么

Web 版电子护理记录系统，用于月子中心 / 妇产医院 / 月嫂机构，Pad / 手机 / PC 可用，可导出 A4 打印/PDF 归档。记录内容含：每日宝宝换尿片、喂养、训练（视觉/玩耍等）、自行护理、护理查房、产妇每日情况。

## 核心约束（务必遵守）

- **零依赖**：原生 HTML/CSS/JS 前端 + Node.js 原生 `http` 后端。不要引入 npm 包、框架、构建工具。
- **先不做数据库**：用 CSV 文件存储，但保留清晰的存储抽象层，方便将来替换成 SQL。
- **最小改动**：优先标准库和现有代码，能一行解决就不用五十行。
- 中文界面、中文注释；回复用户用中文。

## 目录结构

```
daily-check-in/
├─ frontend/
│  ├─ index.html                    # 前端结构与面板（含大字模式开关）
│  ├─ styles.css                    # 样式（含 .elder 适老模式、@media print）
│  └─ app.js                        # 前端逻辑（状态、渲染、事件、打印）
├─ start.bat                        # Windows 一键启动
├─ AGENTS.md                        # 本文件
├─ README.md                        # 需求与架构说明
└─ server/
   ├─ index.js                      # HTTP 服务 + REST API + 静态托管
   ├─ schema.js                     # 数据模型 + CSV↔快照双向映射（扩展点1）
   ├─ store.js                      # 存储抽象层 CsvStore（扩展点2）
   ├─ feishu.js                     # 可选：保存后单向同步到飞书多维表格
   ├─ notify.js                     # 可选：同步后将每日汇总推到飞书/企微群机器人
   ├─ asr.js                        # 可选：离线语音识别旁路（调用本机 ASR 引擎）
   ├─ asr.config.example.json       # 离线语音识别配置样例（真实 asr.json 已 gitignore）
   └─ data/*.csv                    # 运行时生成的 CSV 数据文件（当前 11 张表），feishu.json 为飞书同步状态
```

CSV 表：`mothers` / `babies` / `staff` / `records` / `diapers` / `feeds` / `trainings` / `self_care` / `rounds` / `mother_daily` / `notes`。带 BOM（Excel 中文不乱码）；布尔列用 `1/0`；`sign` 列存 base64 手写签名。

## 运行方式

```
双击 start.bat        # 或命令行：node server/index.js
浏览器打开 http://localhost:8787
```
本地双击 `frontend/index.html` 离线使用会自动降级为 `localStorage`。局域网 Pad/手机：`http://<本机IP>:8787`。

## API

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| GET | `/api/health` | 健康检查 |
| GET | `/api/state` | 读取全量快照（从 CSV 加载） |
| POST | `/api/state` | 保存全量快照（写入 CSV，串行防并发） |
| GET | `/api/feishu/status` | 飞书同步是否启用、上次同步结果 |
| POST | `/api/feishu/sync` | 立即补推当前快照到飞书 |
| GET | `/api/asr/status` | 离线语音识别是否启用、超时与最长录音秒数 |
| POST | `/api/asr/transcribe` | 上传 WAV，调用本机离线引擎返回转写文字 |
| — | 机器人通知 | 同步后推汇总到飞书/企微群机器人（可选，webhook 配置） |
| — | `/` 及静态资源 | 托管前端页面 |

## 四个扩展点（预留的“架子”）

1. **数据模型** `server/schema.js`：加字段改 `fields` 数组；`toSnapshot/fromSnapshot` 负责前端结构与 CSV 互转。
2. **存储抽象** `server/store.js`：`CsvStore` 实现 `load()/save()`；换数据库时照注释里的 `SqlStore` 写一个。
3. **服务入口** `server/index.js`：`const store = new CsvStore(...)` 一行换成 `new SqlStore(pool)`，路由不动。
4. **前端存储** `frontend/app.js`：`HAS_API` 自动嗅探后端，CSV 与 localStorage 无缝切换。

## 改动约定

- 加一张数据表：在 `schema.js` 的 `TABLES` 定义、`toSnapshot`、`fromSnapshot` 三处都要改；同步更新本文件的 CSV 表清单。
- 前端渲染函数命名 `renderXxx()`，新增面板后要在 `renderAll()` 里调用；打印模板在 `buildPrint()`。
- 新记录数组要在 `rec()` 默认值和旧数据兼容分支里同时初始化。
- 适老/大字模式：`styles.css` 的 `body.elder` 块 + `app.js` 的 `syncElderBtn()` / `localStorage.dsh_elder`。
- 一键带入：`quickPicks(path, options)` 生成按钮，点击走 `data-act="quick-pick"` 分支。
- Markdown 笔记：`notes` 表（`title`/`md`/`updated_at`），前端 `mdToHtml()` 先 HTML 转义再解析，笔记不受 `applyLock()` 锁定。
- 离线语音输入：`server/asr.js` 为可选旁路（未配置自动关闭，调用失败只报错不影响保存）；前端 `recordVoice()` 录音 → `wavFromBlob()` 16kHz 单声道 WAV → `insertVoiceText()` 派发 `input` 事件复用现有自动保存；按钮 `#voiceBtn`（当前光标文本框）与 `[data-act="voice-note"]`（笔记正文）。麦克风须 HTTPS 或 localhost。

## 验证清单（改完必跑）

```
node --check frontend/app.js
node --check server/schema.js
node --check server/store.js
node --check server/index.js
node --check server/feishu.js
node --check server/notify.js
node --check server/asr.js
node --test
```
改了 schema 还要跑 CSV 往返测试（中文、布尔、训练记录、旧数据缺列兼容）。涉及 UI 时可用无头 Chrome `--dump-dom` 检查关键标记是否渲染，但不要声称做了视觉审查，除非确实看过截图。

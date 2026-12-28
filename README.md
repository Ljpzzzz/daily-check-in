# 每日护理记录系统

Web 版电子护理记录系统原型，适用于月子中心、妇产医院或居家月嫂机构。支持 Pad / 手机 / PC 操作，可一键导出 A4 打印/PDF 归档。基于纸质《每日宝宝换尿片/喂养及产妇情况记录单》实现。

> **需求文档**：原始需求、功能拆解、技术栈建议、排期与交互细节见 [REQUIREMENTS.md](REQUIREMENTS.md)。
>
> **代理协作约定**：见 [AGENTS.md](AGENTS.md)。

---

## 1. 项目特性

- **零依赖**：原生 HTML/CSS/JS 前端 + Node.js 原生 `http` 后端，无 npm 包、无框架、无构建步骤。
- **先不做数据库**：用 CSV 文件存储，但保留清晰的存储抽象层，将来可一行替换为 SQL 实现。
- **双模式运行**：通过 Node 服务访问时数据写入 CSV；直接双击 `frontend/index.html` 时自动降级为 `localStorage`，离线照常使用。
- **适老化**：大字模式、常用值一键带入、填写示例、签名从档案复用。
- **权限与锁定**：主管/护士长/管理员可锁定与解锁；锁定后普通护理员输入项禁用。

## 2. 交付文件

| 文件 | 说明 |
| :--- | :--- |
| `frontend/index.html` | 单页应用入口（顶部选择区 + 功能标签页） |
| `frontend/styles.css` | 响应式样式，适配 Pad / 手机 / PC，含适老模式与 A4 打印样式 |
| `frontend/app.js` | 全部业务逻辑（原生 JS） |
| `server/index.js` | HTTP 服务 + REST API + 静态托管 |
| `server/feishu.js` | 可选：保存后单向同步到飞书多维表格 |
| `server/notify.js` | 可选：同步后将每日汇总推到飞书/企微群机器人 |
| `server/asr.js` | 可选：离线语音识别旁路（调用本机 ASR 引擎） |
| `server/schema.js` | 数据模型 + CSV↔快照双向映射（扩展点 1） |
| `server/store.js` | 存储抽象层 `CsvStore`（扩展点 2） |
| `server/data/*.csv` | 运行时生成的 CSV 数据文件（`feishu.json` 为飞书同步状态） |
| `test/*.test.js` | `node --test` 直接运行，无依赖 |
| `start.bat` | Windows 一键启动 |
| `REQUIREMENTS.md` | 原始需求规格说明书 |
| `AGENTS.md` | 面向 AI 编码代理的项目说明 |

## 3. 运行方式

**推荐（Node 服务 + CSV 持久化）：**
```
双击 start.bat        # 或命令行：node server/index.js
浏览器打开 http://localhost:8787
```
局域网其他 Pad / 手机可用 `http://<本机IP>:8787` 访问（多端共用同一份 CSV 数据）。

**离线（无需 Node）：**
直接双击 `frontend/index.html`，数据保存在浏览器 `localStorage`（键 `daily-care-v1`）。

**打印归档：**
点击右上角「打印 / 导出PDF」调用浏览器打印，选择"另存为 PDF"即可。

## 4. 已实现功能

- ✅ **基础档案管理**：产妇 / 宝宝 / 护理人员增删改，宝宝关联产妇，护理员角色与手写签名采集。
- ✅ **每日护理主单**：按「宝宝 + 日期」生成唯一记录（`recKey`），顶部可切换。
- ✅ **换尿片**：动态增删、复制上一条、默认当前时间；小便 / 大便勾选；勾选大便后展开色 / 味 / 形 / 奶瓣标准字典；签名。
- ✅ **喂养**：动态增删、复制上一条；母乳 ml + 亲喂备注、配方奶 ml、进水时间 + 进水量、呕吐勾选；签名。
- ✅ **每日训练记录**：视觉 / 玩耍 / 抬头 / 音乐抚触等类型，含内容、时长、宝宝反应、签名；打印单同步展示。
- ✅ **自行护理（固定 2 条）**：时间 + 家属签名 + 护理签名。
- ✅ **护理查房（固定 2 条）**：巡视时间 + 签名。
- ✅ **产妇每日情况**：恶露（正常 / 异常 + 备注）、乳腺多选、会阴 / 腹部伤口、特色护理多选 + 执行签名、其他备注、无异常一键勾选。
- ✅ **权限与锁定**：主管 / 护士长 / 管理员可锁定与解锁；锁定后普通护理员输入项禁用。
- ✅ **快捷录入**：默认当前时间、复制上一条、无异常一键勾选、填写示例一键带入。
- ✅ **当日汇总看板**：小便 / 大便次数、母乳 / 配方 / 进水总量、喂养 / 呕吐次数、训练次数。
- ✅ **Markdown 笔记**：独立笔记页，新建 / 切换 / 删除、输入即自动保存，网页实时渲染 Markdown（标题、加粗、斜体、列表、引用、代码块、链接），可下载 `.md` 文件；不受当日记录锁定影响。
- ✅ **A4 打印 / PDF**：一键生成与原纸质排版一致的打印视图（换尿片 / 喂养各固定 10 行，未填留空），含签名图片。

### 4.1 适老化操作适配

面向年长护理员 / 家属，目标是「看得清、点得准、少打字」，全部零依赖实现：

- **大字模式**：顶部「大字模式」按钮一键切换，字号、输入框、按钮、触控目标整体放大（触控目标 ≥ 44px）；选择自动记忆到 `localStorage`，下次打开保持一致。再次点击「恢复标准字号」关闭。
- **选项一键带入**：常用字段下方提供圆角小按钮，点一下即填入，无需打字 — 尿片的颜色（黄 / 金黄 / 绿）与形状（糊状 / 稀水 / 成形 / 干硬）、喂养奶量（60 / 90 / 120 / 150 ml）、训练类型 / 时长 / 宝宝反应。记录被锁定时这些按钮自动禁用。
- **布局对齐**：各记录的「一键带入」区统一为「标签 + 按钮」对齐区块，示例提示统一挂在字段下方，视觉一致、不跳动。
- **签名从档案选择**：换尿片 / 喂养 / 训练 / 查房 / 产妇执行签名，点击后弹出档案里已采集的护理员签名，选中即带入，不必每次手写；需要新签名时弹窗内仍可手写。先在「档案管理 → 护理人员 → 手写签名」采集一次即可复用。
- **填写示例**：每个记录面板顶部「填写示例」按钮，一键生成一条完整示例记录（可修改或删除）；关键输入框下方有灰色示例提示（如母乳量「60～120」、训练内容「红球追视 5 分钟」）。
- **防误操作**：删除按钮改为「删除本次」并加二次确认；提示条（toast）字号更大、停留更久（3.2 秒）；手写签名笔画加粗到 3px、画布在适老模式下加高，更好写。
- **少滚动**：右下角「↑ 回到顶部」悬浮按钮；切换标签页自动滚回顶部，长表单不迷路。
- **打印不受影响**：大字模式仅在屏幕生效，A4 打印样式独立，不会把大字号带进归档单。

## 5. 架构与数据流

```
daily-check-in/
├─ frontend/
│  ├─ index.html / styles.css / app.js   # 前端（原生 JS，无构建）
├─ start.bat                             # Windows 一键启动
├─ server/
│  ├─ index.js                           # HTTP 服务 + REST API + 静态托管
│  ├─ schema.js                          # 数据模型 + CSV↔快照双向映射（扩展点 1）
│  ├─ store.js                           # 存储抽象层 CsvStore（扩展点 2）
│  └─ data/*.csv                         # CSV 数据文件（11 张表，含 notes）
├─ AGENTS.md
├─ REQUIREMENTS.md
└─ README.md
```

前端 `save()` 写 `localStorage` 即时缓存，并防抖异步 POST `/api/state` 写入 CSV；`HAS_API` 根据协议自动嗅探后端，两种存储无缝切换，业务代码不改。

**API 接口**

| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| GET | `/api/health` | 健康检查 |
| GET | `/api/state` | 读取全量快照（从 CSV 加载） |
| POST | `/api/state` | 保存全量快照（写入 CSV，串行防并发） |
| GET | `/api/feishu/status` | 飞书同步是否启用、上次同步结果 |
| POST | `/api/feishu/sync` | 立即补推当前快照到飞书（返回同步结果） |
| GET | `/api/asr/status` | 离线语音识别是否启用及超时/时长上限 |
| POST | `/api/asr/transcribe` | 上传 16kHz 单声道 WAV，返回转写文字 |
| — | `/` 及静态资源 | 托管 `frontend/` 下的前端页面 |

**飞书同步（可选）**

保存后自动把每条「宝宝 + 日期」记录单向同步到飞书多维表格（主管查看/归档用），不回写本地，也不传手写签名图片。

1. 在飞书开放平台创建企业自建应用，记录 `App ID`、`App Secret`，并开通多维表格权限 `bitable:app`（如需自动设置链接可读，再加云文档分享相关权限）。
2. 在 `server/feishu.json`（已 gitignore）写入：
   ```json
   { "appId": "cli_xxx", "appSecret": "xxx" }
   ```
   或设置环境变量 `FEISHU_APP_ID` / `FEISHU_APP_SECRET`。
3. 启动服务并保存一次记录，应用会自动创建「每日护理记录」多维表格和数据表，表格/字段信息记在 `server/data/feishu.json`，并尽量把链接设为组织内可读；若失败可在飞书里手动分享，或自己建表并把应用加为可编辑协作者，再把 `appToken`、`tableId` 写进 `server/feishu.json`。
4. 未配置时功能完全关闭，不影响本地使用；本地删除的记录不会从飞书删除。

配置样例见 `server/feishu.config.example.json`（复制为 `server/feishu.json` 并填写；含密钥，已 gitignore）。也可用环境变量覆盖：`FEISHU_APP_ID` / `FEISHU_APP_SECRET` / `FEISHU_APP_TOKEN` / `FEISHU_TABLE_ID`。同步使用应用身份 `tenant_access_token`，只操作应用自己创建的内容；本地 CSV 仍是唯一数据源，飞书仅单向归档、不回写。

**机器人通知（可选）**

同步成功（或失败）后，把当日汇总自动发到群机器人，主管无需打开本系统即可看到进度。

1. 飞书：在群设置里添加「自定义机器人」，拿到 webhook 地址，填入 `server/feishu.json` 的 `webhookUrl`（或环境变量 `FEISHU_WEBHOOK_URL`）。
2. 企微：群机器人 webhook 填入 `wecomWebhookUrl`（或 `WECOM_WEBHOOK_URL`）。
3. 两类可同时配置；未配置则完全关闭。消息仅为文本摘要（宝宝、妈妈、尿片/喂养/训练次数、同步结果），**不含手写签名图片**。
4. 通知失败只写日志，不影响护理记录保存与飞书同步。

**小爱同学接入（间接方案，本系统不写专用代码）**

小爱开放能力主要面向硬件设备技能，纯软件系统没有通用技能商店。可行路径是「小爱 + 飞书/企微机器人」：把上面的机器人 webhook 作为消息入口，通过小爱音箱的「自定义技能/IFTTT 类联动」或飞书/企微的小爱插件转发语音指令（如“播报今日护理汇总”）到群，再由群内机器人卡片/文本呈现。本系统只需保证 webhook 可被转发调用即可，语音解析与播报由小爱平台侧完成。

> **隐私提醒**：护理记录含婴幼儿健康信息。飞书多维表格链接与群机器人消息仅对授权主管/护理人员可见，请控制群成员与文档分享范围；签名原件仍留本地，不上云。

**离线语音输入（可选，全程不出本机）**

点顶栏「🎙 语音输入」把说的话插入当前光标所在的文本框；在「Markdown 笔记」里也可点「🎙 语音写入正文」直接追加到正文。浏览器录音后离线编码为 16kHz 单声道 WAV，POST 给本机服务调用离线 ASR 引擎，结果与文字编辑一样走自动保存；音频只写系统临时目录并在转写后删除，不入库、不联网。

#### 快速安装 sherpa-onnx（Windows，约 5 分钟）

本系统零 npm 依赖；sherpa-onnx 引擎需单独下载，无需编译、无需 Python。

1. **下载预编译 Windows x64 引擎**：打开官方 [Windows x64 预编译包索引](https://k2-fsa.github.io/sherpa/onnx/install/windows/generated/download/windows_x64.html)，选 `static` 版（免配 DLL），例如 `sherpa-onnx-v2.0.4-win-x64-static-MD-RelWithDebInfo.tar.bz2`，下载到 `C:\tools\` 并解压（Windows 自带 `tar` 或 7-Zip 均可）：
   ```powershell
   mkdir C:\tools\sherpa-onnx
   tar -xf C:\tools\sherpa-onnx-v2.0.4-win-x64-static-MD-RelWithDebInfo.tar.bz2 -C C:\tools\sherpa-onnx
   ```
   解压后确认 `C:\tools\sherpa-onnx\bin\sherpa-onnx-offline.exe` 存在（版本不同目录名可能带版本号，按实际路径调整）。Linux / macOS 见官方 [安装文档](https://k2-fsa.github.io/sherpa/onnx/install/index.html)。

2. **下载中文离线模型**（SenseVoice int8，中英日韩粤，官方发布）：
   ```powershell
   mkdir C:\tools\sherpa-models
   curl -L -o C:\tools\sherpa-models\sense-voice.tar.bz2 https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2
   tar -xf C:\tools\sherpa-models\sense-voice.tar.bz2 -C C:\tools\sherpa-models
   ```
   应得到 `C:\tools\sherpa-models\sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17\model.int8.onnx` 和 `tokens.txt`，以及自带测试音频 `test_wavs\zh.wav`。

3. **先单独验证引擎**（不依赖本系统）：
   ```powershell
   & "C:\tools\sherpa-onnx\bin\sherpa-onnx-offline.exe" `
     --sense-voice-model="C:\tools\sherpa-models\sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17\model.int8.onnx" `
     --tokens="C:\tools\sherpa-models\sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17\tokens.txt" `
     --sense-voice-language=zh --num-threads=1 `
     "C:\tools\sherpa-models\sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17\test_wavs\zh.wav"
   ```
   终端输出中文即代表引擎与模型可用。

4. **接入本系统**：复制 `server/asr.config.example.json` 为 `server/asr.json`（已 gitignore），`engine` 填上面的 `sherpa-onnx-offline.exe` 路径，`model` 填 `model.int8.onnx`，`tokens` 填 `tokens.txt`（路径建议用正斜杠 `C:/tools/...`，避免 JSON 反斜杠转义）。启动 `node server/index.js`，看到「离线语音识别: 已启用」即成功；浏览器打开 `http://localhost:8787`，点「🎙 语音输入」说一句话即可测试。也可用环境变量 `ASR_ENGINE` / `ASR_MODEL` / `ASR_ARGS`（JSON 数组）/ `ASR_HOTWORDS` / `ASR_TIMEOUT_MS` 覆盖配置；`args` 中 `<audio>` `<model>` `<tokens>` `<hotwords>` 为占位符。

5. **麦克风安全上下文前提**：浏览器只允许在 `https://` 或 `localhost` 录音。若需用手机/Pad 通过 `http://<本机IP>:8787` 访问，可在 `server/asr.json` 配 `https: { "cert": "证书路径", "key": "私钥路径" }`（或 `HTTPS_CERT` / `HTTPS_KEY`），并在各终端信任自签证书；否则顶栏会提示改用 localhost，或直接使用设备系统自带的离线输入法听写。

6. **排错与关闭**：未配置引擎/模型时自动关闭，按钮提示未启用，不影响其他功能；转写失败只提示，不会改动已填内容。启动日志或 `GET /api/asr/status` 可看启用状态；若命令行已识别但页面报错，重点核对 `server/asr.json` 的路径与浏览器是否为 localhost/HTTPS。想换 `whisper.cpp` 时把 `engine` 指向 `whisper-cli.exe`，`args` 按样例中的 `--model ... --language zh --no-timestamps <audio>` 填写即可。

**CSV 数据表（11 张，字段见 `server/schema.js`）**

`mothers` / `babies` / `staff` / `records` / `diapers` / `feeds` / `trainings` / `self_care` / `rounds` / `mother_daily` / `notes`（Markdown 笔记：`title` / `md` / `updated_at`）。带 BOM，Excel 直接打开中文不乱码；布尔列用 `1/0`；`sign` 列存 base64 手写签名。

## 6. 四个扩展点（预留的“架子”）

1. **数据模型** `server/schema.js`：加字段改 `fields` 数组；`toSnapshot/fromSnapshot` 负责前端结构与 CSV 互转。
2. **存储抽象** `server/store.js`：`CsvStore` 实现 `load()/save()`；换数据库时照注释里的 `SqlStore` 写一个即可。
3. **服务入口** `server/index.js`：`const store = new CsvStore(...)` 一行替换成 `new SqlStore(pool)`，路由不动。
4. **前端存储** `frontend/app.js`：`HAS_API` 自动嗅探后端，CSV 与 localStorage 无缝切换。

## 7. 验证

```bash
node --check frontend/app.js
node --check server/schema.js
node --check server/store.js
node --check server/index.js
node --check server/feishu.js
node --check server/notify.js
node --check server/asr.js
node --test
```

- 全部 JS：`node --check` 通过。
- CSV 往返：中文 / 布尔值 / 固定行数 / 关联关系均正确，生成 11 个 CSV 文件。
- HTTP：健康检查、读取、静态页面、POST 写 CSV 全部实测通过。
- UI：无头 Chrome 加载后档案、标签页、一键带入、签名选择弹窗等均正确渲染，无运行时错误。

## 8. 与原计划的技术栈差异

最初建议 Vue/React + MySQL。按实际要求改为**零依赖 Node + CSV 文件存储**，保留清晰的存储抽象层。将来需要多用户并发 / 事务 / 统计时，接 MySQL 只需替换 `store` 实现，前端与数据模型均不用重写。

## 9. 后续增强（未做，按需）

- 家属扫码签名、二维码分享、服务端账号鉴权。
- 大便色 / 味 / 形"自定义"输入与排便健康趋势统计。
- 数据导出 Excel、按宝宝历史查询、CSV 分表按日期归档。

# 飞书单向同步 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 每次保存护理记录后，按「宝宝 + 日期」把当天记录异步新增或更新到飞书多维表格，供主管查看归档。

**Architecture:** 新增 `server/feishu.js`（配置读取、行数据拼装、飞书 API 调用与 token 缓存、串行同步队列），在 `server/index.js` 保存 CSV 成功后防抖触发同步，并新增状态/手动补推两个接口。零依赖，测试用 Node 内置 `node:test` + 假 `fetch`。

**Tech Stack:** Node.js 24（原生 `fetch`、`node:test`），原生 `http`，CSV 存储不变。

**Spec:** `docs/superpowers/specs/2026-12-18-feishu-sync-design.md`

## Global Constraints

- 零 npm 依赖；不新增包、不建 package.json。
- 中文注释、中文界面文案。
- 同步失败/未配置绝不阻断 `POST /api/state` 和本地 CSV 读写。
- `server/feishu.json` 和 `server/data/feishu.json` 含密钥/运行态，必须进 `.gitignore`。
- 不传手写签名 base64，只传护理员姓名和「已签/未签」。
- 记录键为 `babyId|date`（日期为快照里的 key 后半段）。

## Review Focus

- 飞书未配置或网络异常时，保存接口仍返回 `{ ok: true }`，状态接口能看出失败原因。
- 同一条记录反复保存只更新对应行，不重复新增。
- 连续快速保存不并发建表、不交叉写映射文件。
- token 过期或失效时刷新一次后重试成功。
- 宝宝/妈妈档案缺失、字段为空、明细为空时行数据不抛异常。

---

### Task 1: 配置读取与行数据拼装

**Files:**
- Create: `server/feishu.js`
- Test: `test/feishu.test.js`
- Create: `.gitignore`

**Interfaces:**
- Consumes: 快照结构（`server/schema.js` 的 `toSnapshot` 返回值）：`{ mothers, babies, records: { 'babyId|date': rec } }`。
- Produces:
  - `loadConfig({ env = process.env, configPath }) -> { appId, appSecret, appToken?, tableId? } | null`
  - `buildRows(snapshot, nowMs) -> Array<{ key: string, fields: object }>`，`fields` 的键固定为：`宝宝, 日期, 妈妈, 房间/床, 换尿片, 喂养, 训练, 自护, 查房, 产妇情况, 锁定, 更新时间, 记录键`。
    - `日期`：`Date.parse(date + 'T00:00:00')` 毫秒数（date 非法时为 `0`）。
    - `锁定`：布尔值。
    - `更新时间`：`new Date(nowMs).toISOString()`。
  - `FIELDS`：飞书建表字段定义数组，顺序同上面键顺序；`宝宝` 为多行文本(1)，`日期` 为日期(5)，`锁定` 为复选框(7)，其余为多行文本(1)。

- [ ] **Step 1: 写失败的测试** `test/feishu.test.js`

```js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildRows, loadConfig, FIELDS } = require('../server/feishu');

const snap = {
  mothers: [{ id: 'm1', name: '李妈妈', room: '301', bed: '2' }],
  babies: [{ id: 'b1', name: '小豆', motherId: 'm1' }],
  records: {
    'b1|2026-12-18': {
      diaper: [{ time: '08:00', urine: true, stool: true, color: '黄', smell: '无', shape: '糊状', curd: '无', nurse: '王护士' }],
      feed: [{ time: '08:30', breastMl: '60', formulaMl: '30', vomit: false, nurse: '王护士' }],
      selfCare: [{ time: '09:00', familySign: 'x', nurseSign: '', nurse: '王护士' }],
      round: [{ time: '10:00', sign: 'x' }],
      training: [{ time: '11:00', type: '视觉', content: '黑白卡', duration: '5分钟', response: '跟随', nurse: '王护士' }],
      mother: { lochia: '正常', breast: { stasis: false, crack: true, retract: false }, woundPerineal: '好', therapy: { infrared: true }, note: '注意休息' },
      locked: true
    },
    'b2|2026-12-18': { diaper: [], feed: [], selfCare: [], round: [], training: [], mother: { lochia: '正常', breast: {}, therapy: {} }, locked: false }
  }
};

test('buildRows 每宝宝每天一行，字段齐全且含中文内容', () => {
  const rows = buildRows(snap, Date.UTC(2026, 11, 18, 6, 0, 0));
  assert.equal(rows.length, 2);
  const r = rows.find(x => x.key === 'b1|2026-12-18');
  assert.ok(r);
  assert.equal(rows[0].fields.宝宝, '小豆');
  assert.equal(rows[0].fields.妈妈, '李妈妈');
  assert.equal(rows[0].fields['房间/床'], '301 2');
  assert.match(rows[0].fields.换尿片, /08:00/);
  assert.match(rows[0].fields.喂养, /60/);
  assert.match(rows[0].fields.训练, /黑白卡/);
  assert.match(rows[0].fields.自护, /家属已签/);
  assert.match(rows[0].fields.查房, /10:00/);
  assert.match(rows[0].fields.产妇情况, /皲裂/);
  assert.equal(rows[0].fields.锁定, true);
  assert.equal(rows[0].fields.记录键, 'b1|2026-12-18');
  assert.equal(rows[0].fields.日期, Date.parse('2026-12-18T00:00:00'));
  assert.equal(rows[0].fields.更新时间, '2026-12-18T06:00:00.000Z');
  // 缺档案不崩
  const r2 = rows.find(x => x.key === 'b2|2026-12-18');
  assert.ok(r2);
  assert.equal(typeof r2.fields.换尿片, 'string');
});

test('FIELDS 建表定义包含所有字段键', () => {
  const keys = FIELDS.map(f => f.field_name);
  assert.deepEqual(keys, ['宝宝', '日期', '妈妈', '房间/床', '换尿片', '喂养', '训练', '自护', '查房', '产妇情况', '锁定', '更新时间', '记录键']);
  assert.equal(FIELDS.find(f => f.field_name === '日期').type, 5);
  assert.equal(FIELDS.find(f => f.field_name === '锁定').type, 7);
});

test('loadConfig 环境变量优先，其次读文件，都没有返回 null', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-cfg-'));
  const file = path.join(dir, 'feishu.json');
  assert.equal(loadConfig({ env: {}, configPath: file }), null);
  fs.writeFileSync(file, JSON.stringify({ appId: 'fid', appSecret: 'fsec' }));
  assert.deepEqual(loadConfig({ env: {}, configPath: file }), { appId: 'fid', appSecret: 'fsec' });
  assert.deepEqual(loadConfig({ env: { FEISHU_APP_ID: 'eid', FEISHU_APP_SECRET: 'esec' }, configPath: file }), { appId: 'eid', appSecret: 'esec' });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test test/feishu.test.js`
Expected: FAIL，`Cannot find module '../server/feishu'`。

- [ ] **Step 3: 实现配置、字段定义、行拼装**

在 `server/feishu.js` 实现：`FIELDS`、`loadConfig`（env 两个都填且非空才生效，允许额外 `FEISHU_APP_TOKEN`/`FEISHU_TABLE_ID`；文件读 `appId/appSecret/appToken/tableId`；异常或字段不全返回 `null`）、`buildRows`。拼装规则：

- 宝宝名取 `babies` 中 `id === babyId`，找不到用 `babyId`；妈妈按 `baby.motherId` 找 `mothers`；`房间/床` = `[room, bed].filter(Boolean).join(' ')`。
- 换尿片：`N次` 前缀（0 次为 `无`）+ 每条一行 `[time] 尿/便标识 颜色 气味 形状 奶瓣 护士`，空项跳过。
- 喂养：汇总 `喂N次 母乳Xml 配方奶Yml`（数值累加，非数字按 0；0 次为 `无`）+ 每条 `[time] 母乳Xml(备注) 配方奶Xml 水 time ml 吐奶(备注) 护士`。
- 训练：每条 `[time] 类型 内容 时长 反应 护士`。
- 自护：每条 `[time] 家属已签/未签 护士已签/未签 护士`。
- 查房：每条 `[time] 已签/未签`。
- 产妇情况：`恶露:lochia 备注；乳房:堵奶/皲裂/凹陷（都没有写“无异常”）；伤口:会阴/腹部；理疗:红外/中药擦洗/中药浴；备注`。
- 各文本字段用 `\n` 连接，无内容为 `''`。
- 导出时先在文件末尾写 `module.exports = { loadConfig, buildRows, FIELDS };`（Task 2 再追加导出）。

同时创建 `.gitignore`：

```
server/feishu.json
server/data/feishu.json
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test test/feishu.test.js`
Expected: 3 个测试全部 PASS。

- [ ] **Step 5: 提交**

```bash
git add server/feishu.js test/feishu.test.js .gitignore
git commit -m "feat: 飞书同步配置读取与行数据拼装"
```

---

### Task 2: 飞书同步引擎

**Files:**
- Modify: `server/feishu.js`
- Test: `test/feishu.test.js`

**Interfaces:**
- Produces: `createFeishu({ env = process.env, configPath, statePath, fetchImpl = fetch, now = () => Date.now(), log = console } = {}) -> { enabled: boolean, sync(snapshot) -> Promise<{ ok, skipped?, count?, error? }>, trigger(snapshot) -> void, status() -> { enabled, lastSync } }`。
  - `lastSync` 为 `{ at, ok, count, error? } | null`，随状态文件持久化在 `state.last`。
  - 状态文件结构：`{ appToken, tableId, records: { [key]: recordId }, last }`。
  - 未启用时 `sync` 立即返回 `{ ok: false, skipped: true }`，不发任何请求。
  - `sync` 永不 reject；错误记日志并写入 `lastSync`。
  - `trigger` 防抖 2000ms 后调用 `sync`；连续触发只同步最后一次快照。
- Consumes: Task 1 的 `loadConfig`、`buildRows`、`FIELDS`。

- [ ] **Step 1: 追加失败测试**（同一测试文件；用假 `fetchImpl` 返回 `{ ok: true, json: async () => ... }` 的 Response 对象 `{ code: 0, data }`）

```js
const { createFeishu } = require('../server/feishu');
function mockFetch(handler) {
  const calls = [];
  const f = async (url, opts = {}) => {
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push({ url: String(url), method: opts.method || 'GET', body });
    const out = handler(String(url), opts.method || 'GET', body);
    return { ok: true, status: 200, json: async () => out };
  };
  f.calls = calls;
  return f;
}

test('未配置时 sync 跳过且不发请求', async () => {
  const f = mockFetch(() => { throw new Error('should not fetch'); });
  const fe = createFeishu({ env: {}, statePath: path.join(os.tmpdir(), 'no-such-feishu-state.json'), fetchImpl: f, log: { error() {} } });
  assert.equal(fe.enabled, false);
  assert.deepEqual(await fe.sync(snap), { ok: false, skipped: true });
  assert.equal(f.calls.length, 0);
});

test('首次同步建表并新增，第二次同步更新同一行', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-state-'));
  const statePath = path.join(dir, 'feishu.json');
  let n = 0;
  const f = mockFetch((url, method, body) => {
    if (url.endsWith('/tenant_access_token/internal')) return { code: 0, tenant_access_token: 'tok', expire: 7200 };
    if (url.endsWith('/bitable/v1/apps')) return { code: 0, data: { app: { app_token: 'app1' } } };
    if (url.endsWith('/tables')) return { code: 0, data: { table_id: 'tbl1' } };
    if (url.endsWith('/records/batch_create')) return { code: 0, data: { records: body.records.map(() => ({ record_id: 'rec' + (++n) })) } };
    if (url.endsWith('/records/batch_update')) return { code: 0, data: { records: [] } };
    if (url.includes('/permissions/')) return { code: 0, data: {} };
    throw new Error('unexpected ' + url);
  });
  const fe = createFeishu({ env: { FEISHU_APP_ID: 'id', FEISHU_APP_SECRET: 'sec' }, statePath, fetchImpl: f, now: () => 1000, log: { error() {} } });
  assert.equal(fe.enabled, true);
  const r1 = await fe.sync(snap);
  assert.equal(r1.ok, true);
  assert.equal(r1.count, 2);
  const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  assert.equal(saved.appToken, 'app1');
  assert.equal(saved.tableId, 'tbl1');
  assert.equal(saved.records['b1|2026-12-18'], 'rec1');
  const r2 = await fe.sync(snap);
  assert.equal(r2.ok, true);
  assert.equal(f.calls.filter(c => c.url.endsWith('/records/batch_update')).length, 1);
  assert.equal(f.calls.filter(c => c.url.endsWith('/records/batch_create')).length, 1);
  // 重启后不重新建表
  const fe2 = createFeishu({ env: { FEISHU_APP_ID: 'id', FEISHU_APP_SECRET: 'sec' }, statePath, fetchImpl: f, now: () => 2000, log: { error() {} } });
  await fe2.sync(snap);
  assert.equal(f.calls.filter(c => c.url.endsWith('/bitable/v1/apps')).length, 1);
  assert.equal(fe.status().lastSync.ok, true);
});

test('token 失效重试一次后成功', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-state-'));
  const statePath = path.join(dir, 'feishu.json');
  let tokCalls = 0, recCalls = 0;
  const f = mockFetch((url, method, body) => {
    if (url.endsWith('/tenant_access_token/internal')) { tokCalls++; return { code: 0, tenant_access_token: 't' + tokCalls, expire: 7200 }; }
    if (url.endsWith('/bitable/v1/apps')) return { code: 0, data: { app: { app_token: 'app1' } } };
    if (url.endsWith('/tables')) return { code: 0, data: { table_id: 'tbl1' } };
    if (url.includes('/records/batch_create')) {
      recCalls++;
      if (recCalls === 1) return { code: 99991663, msg: 'token invalid' };
      return { code: 0, data: { records: body.records.map((_, i) => ({ record_id: 'r' + i })) } };
    }
    if (url.includes('/permissions/')) return { code: 0, data: {} };
    throw new Error('unexpected ' + url);
  });
  const fe = createFeishu({ env: { FEISHU_APP_ID: 'id', FEISHU_APP_SECRET: 'sec' }, statePath, fetchImpl: f, log: { error() {} } });
  const r = await fe.sync(snap);
  assert.equal(r.ok, true);
  assert.equal(tokCalls, 2);
});

test('网络异常不抛出，记录错误到 status', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-state-'));
  const fe = createFeishu({ env: { FEISHU_APP_ID: 'id', FEISHU_APP_SECRET: 'sec' }, statePath: path.join(dir, 's.json'), fetchImpl: async () => { throw new Error('boom'); }, log: { error() {} } });
  const r = await fe.sync(snap);
  assert.equal(r.ok, false);
  assert.match(r.error, /boom/);
  assert.equal(fe.status().lastSync.ok, false);
});
```

- [ ] **Step 2: 运行测试确认新测试失败**

Run: `node --test test/feishu.test.js`
Expected: FAIL，`createFeishu is not a function`（或未定义）。

- [ ] **Step 3: 实现 `createFeishu`**

固定地址 `https://open.feishu.cn`，各接口：

- token：`POST /open-apis/auth/v3/tenant_access_token/internal`，body `{ app_id, app_secret }`，取 `tenant_access_token`、`expire`；内存缓存，距今不足 60 秒时刷新。
- 建表（仅当状态文件缺 `appToken` 或 `tableId`）：先 `POST /open-apis/bitable/v1/apps` body `{ name: '每日护理记录' }` 取 `data.app.app_token`；再 `POST /open-apis/bitable/v1/apps/{appToken}/tables` body `{ table: { name: '护理记录', fields: FIELDS } }` 取 `data.table_id`；随后尽力 `PATCH /open-apis/drive/v1/permissions/{appToken}/public?type=bitable` body `{ link_share_entity: 'tenant_readable' }`，失败仅 `log.error`。建完立即写状态文件（防后续步失败丢失表 ID）。
- 若配置里直接给了 `appToken` + `tableId`，跳过建表直接用。
- 同步：`buildRows(snapshot, now())`；按状态 `records` 分 `updates`（有映射）与 `creates`（无映射）；`PUT .../tables/{tableId}/records/batch_update` body `{ records: updates.map(u => ({ record_id: u.id, fields: u.fields })) }`；`POST .../records/batch_create` body `{ records: creates.map(c => ({ fields: c.fields })) }`，用返回 `data.records[i].record_id` 按顺序写回映射。每批最多 500 条。空数组不发请求。
- 鉴权失败（`code === 99991663 || code === 99991661 || code === 99991668` 或 token 接口外返回 HTTP 401）时清空 token 缓存并重试该请求一次；重试仍失败按错误处理。
- `code !== 0` 视为失败，抛出含 `code` 与 `msg` 的错误。
- `sync` 内部用 promise 链串行化：`chain = chain.then(run).catch(e => ({ ok: false, error: e.message }))`；成功与失败都更新 `last = { at: new Date(now()).toISOString(), ok, count, error }` 并写状态文件，成功记 `log` 可选的一行日志。
- `trigger`：未启用直接返回；记录最新快照，`clearTimeout` 后 `setTimeout(..., 2000)`，定时器 `.unref?.()`。
- 状态文件写入用 `fs.writeFileSync(path, JSON.stringify(state, null, 2))`，目录不存在则 `mkdirSync(..., { recursive: true })`。
- 文件末尾导出改为 `module.exports = { loadConfig, buildRows, FIELDS, createFeishu };`。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test test/feishu.test.js`
Expected: 全部 PASS。

- [ ] **Step 5: 提交**

```bash
git add server/feishu.js test/feishu.test.js
git commit -m "feat: 飞书多维表格同步引擎"
```

---

### Task 3: 接入服务、路由与文档

**Files:**
- Modify: `server/index.js`
- Create: `test/feishu-server.test.js`
- Modify: `README.md`、`AGENTS.md`

**Interfaces:**
- Consumes: Task 2 的 `createFeishu`（`enabled`、`sync`、`trigger`、`status`）和现有 `store.save`/`store.load`。
- Produces: `POST /api/state` 成功后调用 `feishu.trigger(body)`；`GET /api/feishu/status` 返回 `feishu.status()`；`POST /api/feishu/sync` 读取已保存快照并 `await feishu.sync(snap)` 返回结果；启动日志端口改为 `server.address().port`（支持 `PORT=0` 测试）。

- [ ] **Step 1: 写失败的集成测试** `test/feishu-server.test.js`

```js
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('未配置飞书时保存成功、status 返回 enabled:false', async () => {
  const proc = spawn(process.execPath, ['server/index.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env, PORT: '0', FEISHU_APP_ID: '', FEISHU_APP_SECRET: '',
      DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'care-data-'))
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    const port = await new Promise((resolve, reject) => {
      let buf = '';
      proc.stdout.on('data', d => { buf += d; const m = buf.match(/localhost:(\d+)/); if (m) resolve(Number(m[1])); });
      proc.on('exit', c => reject(new Error('exit ' + c)));
      setTimeout(() => reject(new Error('timeout ' + buf)), 5000);
    });
    const base = `http://127.0.0.1:${port}`;
    const st = await (await fetch(base + '/api/feishu/status')).json();
    assert.equal(st.enabled, false);
    const saved = await (await fetch(base + '/api/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mothers: [], babies: [], staff: [], records: {} }) })).json();
    assert.equal(saved.ok, true);
    const synced = await (await fetch(base + '/api/feishu/sync', { method: 'POST' })).json();
    assert.equal(synced.skipped, true);
  } finally {
    proc.kill();
  }
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test test/feishu-server.test.js`
Expected: FAIL，`/api/feishu/status` 返回 404 或端口解析超时。

- [ ] **Step 3: 实现服务接入**

- `server/index.js`：`const { createFeishu } = require('./feishu');`，`const feishu = createFeishu();`；`DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'))`。
- `POST /api/state`：`await serial(() => store.save(body)); json(res, 200, { ok: true }); feishu.trigger(body);`（先回包再触发；`trigger` 外层包 try/catch 仅 `console.error`）。
- 新增路由（放在 `/api/state` 之后）：
  - `GET /api/feishu/status` → `json(res, 200, feishu.status())`
  - `POST /api/feishu/sync` → `const r = await feishu.sync(store.load()); return json(res, 200, r);`
- 启动日志改为监听回调里用 `server.address().port`。
- `loadConfig` 把空字符串环境变量视为未填。
- 文档：
  - `README.md` 增加「飞书同步（可选）」小节：在飞书开放平台建企业自建应用 → 开通权限 `bitable:app`（以及设置链接分享所需权限，若失败可手动把应用加为表协作者）→ 把 app_id/app_secret 写进 `server/feishu.json`（示例 `{"appId":"cli_xxx","appSecret":"xxx"}`）或环境变量 `FEISHU_APP_ID`/`FEISHU_APP_SECRET`，同时可填 `appToken`/`tableId` 直接同步到已有表 → 重启后保存即同步；接口 `GET /api/feishu/status`、`POST /api/feishu/sync`；说明签名不传、本地删除不同步删除。
  - `AGENTS.md` 目录结构补 `server/feishu.js`、API 表补两个新接口、验证清单补 `node --check server/feishu.js` 和 `node --test test/`。

- [ ] **Step 4: 运行全部检查**

Run: `node --check frontend/app.js && node --check server/schema.js && node --check server/store.js && node --check server/index.js && node --check server/feishu.js && node --test test/`
Expected: 语法检查无报错；`test/` 下全部 PASS。

- [ ] **Step 5: 提交**

```bash
git add server/index.js server/feishu.js test README.md AGENTS.md
git commit -m "feat: 保存后同步到飞书并补充配置说明"
```

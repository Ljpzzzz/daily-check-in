'use strict';

/**
 * 飞书单向同步（可选）：本地 CSV -> 飞书多维表格。
 * 配置：环境变量 FEISHU_APP_ID / FEISHU_APP_SECRET（可选 FEISHU_APP_TOKEN / FEISHU_TABLE_ID），
 * 或 server/feishu.json { appId, appSecret, appToken?, tableId? }。
 */
const fs = require('fs');
const path = require('path');

// 飞书多维表格字段定义：1 多行文本，5 日期，7 复选框
const FIELDS = [
  { field_name: '宝宝', type: 1 },
  { field_name: '日期', type: 5 },
  { field_name: '妈妈', type: 1 },
  { field_name: '房间/床', type: 1 },
  { field_name: '换尿片', type: 1 },
  { field_name: '喂养', type: 1 },
  { field_name: '训练', type: 1 },
  { field_name: '自护', type: 1 },
  { field_name: '查房', type: 1 },
  { field_name: '产妇情况', type: 1 },
  { field_name: '锁定', type: 7 },
  { field_name: '更新时间', type: 1 },
  { field_name: '记录键', type: 1 }
];

const DEFAULT_CONFIG_PATH = path.join(__dirname, 'feishu.json');

function loadConfig({ env = process.env, configPath = DEFAULT_CONFIG_PATH } = {}) {
  if (env.FEISHU_APP_ID && env.FEISHU_APP_SECRET) {
    const cfg = { appId: env.FEISHU_APP_ID, appSecret: env.FEISHU_APP_SECRET };
    if (env.FEISHU_APP_TOKEN) cfg.appToken = env.FEISHU_APP_TOKEN;
    if (env.FEISHU_TABLE_ID) cfg.tableId = env.FEISHU_TABLE_ID;
    return cfg;
  }
  try {
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (!cfg || !cfg.appId || !cfg.appSecret) return null;
    return cfg;
  } catch {
    return null;
  }
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function line(parts) {
  return parts.filter(Boolean).join(' ');
}

function diaperText(list = []) {
  if (!list.length) return '';
  const lines = list.map(x => line([
    `[${x.time || '-'}]`,
    x.urine || x.stool ? [x.urine && '尿', x.stool && '便'].filter(Boolean).join('/') : '无',
    x.color, x.smell, x.shape, x.curd, x.nurse
  ]));
  return [`${list.length}次`, ...lines].join('\n');
}

function feedText(list = []) {
  if (!list.length) return '';
  const breast = list.reduce((s, x) => s + num(x.breastMl), 0);
  const formula = list.reduce((s, x) => s + num(x.formulaMl), 0);
  const lines = list.map(x => line([
    `[${x.time || '-'}]`,
    x.breastMl || x.breastNote ? `母乳${x.breastMl || 0}ml${x.breastNote ? `(${x.breastNote})` : ''}` : '',
    x.formulaMl ? `配方奶${x.formulaMl}ml` : '',
    x.waterTime || x.waterMl ? `水${x.waterTime ? ' ' + x.waterTime : ''}${x.waterMl ? ' ' + x.waterMl + 'ml' : ''}` : '',
    x.vomit ? `吐奶${x.vomitNote ? `(${x.vomitNote})` : ''}` : '',
    x.nurse
  ]));
  return [`喂${list.length}次 母乳${breast}ml 配方奶${formula}ml`, ...lines].join('\n');
}

function trainingText(list = []) {
  return list.map(x => line([
    `[${x.time || '-'}]`, x.type, x.content, x.duration, x.response, x.nurse
  ])).join('\n');
}

function selfCareText(list = []) {
  return list
    .filter(x => x && (x.time || x.familySign || x.nurseSign || x.nurse))
    .map(x => line([
      `[${x.time || '-'}]`,
      x.familySign ? '家属已签' : '家属未签',
      x.nurseSign ? '护士已签' : '护士未签',
      x.nurse
    ])).join('\n');
}

function roundText(list = []) {
  return list
    .filter(x => x && (x.time || x.sign))
    .map(x => line([`[${x.time || '-'}]`, x.sign ? '已签' : '未签']))
    .join('\n');
}

function motherText(m = {}) {
  const breast = m.breast || {};
  const therapy = m.therapy || {};
  const issues = [breast.stasis && '堵奶', breast.crack && '皲裂', breast.retract && '凹陷'].filter(Boolean);
  const therapyList = [therapy.infrared && '红外', therapy.herbWash && '中药擦洗', therapy.herbBath && '中药浴'].filter(Boolean);
  const wounds = [m.woundPerineal && `会阴:${m.woundPerineal}`, m.woundAbdominal && `腹部:${m.woundAbdominal}`].filter(Boolean);
  const parts = [
    `恶露:${m.lochia || '正常'}${m.lochiaNote ? `(${m.lochiaNote})` : ''}`,
    `乳房:${issues.length ? issues.join('/') : '无异常'}`
  ];
  if (wounds.length) parts.push(`伤口:${wounds.join(' ')}`);
  if (therapyList.length) parts.push(`理疗:${therapyList.join('/')}`);
  if (m.note) parts.push(`备注:${m.note}`);
  return parts.join('；');
}

function buildRows(snapshot, nowMs = Date.now()) {
  const babies = new Map((snapshot.babies || []).map(b => [b.id, b]));
  const mothers = new Map((snapshot.mothers || []).map(m => [m.id, m]));
  const updatedAt = new Date(nowMs).toISOString();
  return Object.entries(snapshot.records || {}).map(([key, rec]) => {
    const [babyId, date = ''] = key.split('|');
    const baby = babies.get(babyId) || {};
    const mother = mothers.get(baby.motherId) || {};
    const ts = Date.parse(`${date}T00:00:00`);
    return {
      key,
      fields: {
        '宝宝': baby.name || babyId,
        '日期': Number.isFinite(ts) ? ts : 0,
        '妈妈': mother.name || '',
        '房间/床': [mother.room, mother.bed].filter(Boolean).join(' '),
        '换尿片': diaperText(rec.diaper),
        '喂养': feedText(rec.feed),
        '训练': trainingText(rec.training),
        '自护': selfCareText(rec.selfCare),
        '查房': roundText(rec.round),
        '产妇情况': motherText(rec.mother),
        '锁定': !!rec.locked,
        '更新时间': updatedAt,
        '记录键': key
      }
    };
  });
}

const API = 'https://open.feishu.cn/open-apis';
const AUTH_CODES = new Set([99991661, 99991663, 99991668]);

function createFeishu({
  env = process.env,
  configPath = DEFAULT_CONFIG_PATH,
  statePath = path.join(__dirname, 'data', 'feishu.json'),
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  log = console,
  notifier = null
} = {}) {
  const config = loadConfig({ env, configPath });
  const enabled = !!(config && config.appId && config.appSecret);

  function readState() {
    try {
      const s = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      return { appToken: s.appToken || '', tableId: s.tableId || '', records: s.records || {}, last: s.last || null, shared: !!s.shared };
    } catch {
      return { appToken: '', tableId: '', records: {}, last: null, shared: false };
    }
  }
  let state = readState();
  let token = '';
  let tokenExpireAt = 0;
  let chain = Promise.resolve();
  let timer = null;
  let pending = null;

  function saveState() {
    try {
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
    } catch (e) {
      log.error('飞书同步状态保存失败:', e.message);
    }
  }

  async function ensureToken() {
    if (token && now() < tokenExpireAt - 60000) return token;
    const res = await fetchImpl(`${API}/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ app_id: config.appId, app_secret: config.appSecret })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.code !== 0 || !data.tenant_access_token) {
      throw new Error(`飞书获取 tenant_access_token 失败 ${data.code ?? res.status}: ${data.msg || ''}`);
    }
    token = data.tenant_access_token;
    tokenExpireAt = now() + (Number(data.expire) || 7200) * 1000;
    return token;
  }

  async function request(method, urlPath, { body, auth = true, retry = true } = {}) {
    if (auth) await ensureToken();
    const res = await fetchImpl(API + urlPath, {
      method,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        ...(auth && token ? { Authorization: `Bearer ${token}` } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await res.json().catch(() => ({}));
    if (auth && retry && (AUTH_CODES.has(data.code) || res.status === 401)) {
      token = '';
      tokenExpireAt = 0;
      return request(method, urlPath, { body, auth, retry: false });
    }
    if (!res.ok || data.code !== 0) {
      const err = new Error(`飞书接口错误 ${data.code ?? res.status}: ${data.msg || urlPath}`);
      err.code = data.code;
      throw err;
    }
    return data.data || {};
  }

  async function ensureBase() {
    if (!state.appToken && config.appToken && config.tableId) {
      state.appToken = config.appToken;
      state.tableId = config.tableId;
      state.shared = true; // 用户自己的表，链接分享不用动
    }
    if (!state.appToken) {
      const created = await request('POST', '/bitable/v1/apps', { body: { name: '每日护理记录' } });
      state.appToken = created.app && created.app.app_token;
      if (!state.appToken) throw new Error('飞书创建多维表格未返回 app_token');
      saveState(); // 先落盘，避免建表失败后重试又建新表
    }
    if (!state.tableId) {
      const t = await request('POST', `/bitable/v1/apps/${state.appToken}/tables`, {
        body: { table: { name: '护理记录', fields: FIELDS } }
      });
      state.tableId = t.table_id;
      if (!state.tableId) throw new Error('飞书创建数据表未返回 table_id');
      saveState();
    }
    if (!state.shared) {
      try {
        await request('PATCH', `/drive/v1/permissions/${state.appToken}/public?type=bitable`, {
          body: { link_share_entity: 'tenant_readable' }
        });
      } catch (e) {
        log.error('飞书设置文档链接可读失败（可在飞书里手动分享）:', e.message);
      }
      state.shared = true; // 失败也不每次重试，避免刷日志
      saveState();
    }
  }

  async function syncOnce(snapshot) {
    await ensureBase();
    const rows = buildRows(snapshot, now());
    const updates = [];
    const creates = [];
    for (const r of rows) {
      const id = state.records[r.key];
      if (id) updates.push({ record_id: id, fields: r.fields });
      else creates.push(r);
    }
    const base = `/bitable/v1/apps/${state.appToken}/tables/${state.tableId}/records`;
    for (let i = 0; i < updates.length; i += 500) {
      await request('PUT', `${base}/batch_update`, { body: { records: updates.slice(i, i + 500) } });
    }
    for (let i = 0; i < creates.length; i += 500) {
      const batch = creates.slice(i, i + 500);
      const data = await request('POST', `${base}/batch_create`, {
        body: { records: batch.map(r => ({ fields: r.fields })) }
      });
      const got = data.records || [];
      batch.forEach((r, idx) => {
        const rec = got[idx];
        if (rec && rec.record_id) state.records[r.key] = rec.record_id;
      });
    }
    if (creates.length) saveState();
    return { ok: true, count: rows.length };
  }

  function sync(snapshot) {
    if (!enabled) return Promise.resolve({ ok: false, skipped: true });
    const run = () => syncOnce(snapshot)
      .then(r => {
        state.last = { at: new Date(now()).toISOString(), ok: true, count: r.count };
        saveState();
        if (notifier) {
          try { Promise.resolve(notifier.notify(snapshot, r)).catch(e => log.error('机器人通知失败:', e.message)); }
          catch (e) { log.error('机器人通知失败:', e.message); }
        }
        return r;
      })
      .catch(e => {
        const error = e.message || String(e);
        state.last = { at: new Date(now()).toISOString(), ok: false, count: 0, error };
        saveState();
        log.error('飞书同步失败:', error);
        if (notifier) {
          try { Promise.resolve(notifier.notify(snapshot, { error })).catch(ne => log.error('机器人通知失败:', ne.message)); }
          catch (ne) { log.error('机器人通知失败:', ne.message); }
        }
        return { ok: false, error };
      });
    chain = chain.then(run, run);
    return chain;
  }

  function trigger(snapshot) {
    if (!enabled) return;
    pending = snapshot;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const snap = pending;
      pending = null;
      sync(snap);
    }, 2000);
    if (timer.unref) timer.unref();
  }

  function status() {
    return { enabled, lastSync: state.last };
  }

  return { enabled, sync, trigger, status };
}

module.exports = { loadConfig, buildRows, FIELDS, createFeishu };

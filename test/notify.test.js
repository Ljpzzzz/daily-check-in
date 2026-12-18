'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadWebhooks, buildSummaryText, createNotifier } = require('../server/notify');

const snap = {
  babies: [{ id: 'b1', name: '小豆', motherId: 'm1' }],
  mothers: [{ id: 'm1', name: '李妈妈' }],
  records: {
    'b1|2026-12-18': { diaper: [{}], feed: [{}, {}], training: [], locked: false },
    'b1|2026-12-17': { diaper: [{}], feed: [], training: [], locked: false }
  }
};

test('未配置 webhook 时 loadWebhooks 返回空', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-'));
  const cfg = path.join(dir, 'feishu.json');
  assert.deepEqual(loadWebhooks({ env: {}, configPath: cfg }), []);
});

test('环境变量优先，识别飞书与企微两类', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notify-'));
  const cfg = path.join(dir, 'feishu.json');
  const hooks = loadWebhooks({
    env: { FEISHU_WEBHOOK_URL: 'https://f', WECOM_WEBHOOK_URL: 'https://w' },
    configPath: cfg
  });
  assert.deepEqual(hooks, [
    { kind: 'feishu', url: 'https://f' },
    { kind: 'wecom', url: 'https://w' }
  ]);
});

test('buildSummaryText 只汇总当天记录', () => {
  const text = buildSummaryText(snap, { ok: true, count: 1 }, '2026-12-18');
  assert.ok(text.includes('护理记录日报 2026-12-18'));
  assert.ok(text.includes('小豆'));
  assert.ok(text.includes('尿片:1次'));
  assert.ok(text.includes('喂养:2次'));
  assert.ok(!text.includes('2026-12-17'));
});

test('同步失败时文本给出失败原因', () => {
  const text = buildSummaryText(snap, { error: 'token 过期' }, '2026-12-18');
  assert.ok(text.includes('飞书同步失败：token 过期'));
});

test('notify 按飞书/企微格式发送，失败不抛错', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, status: 200, json: async () => ({ code: 0, errcode: 0 }) };
  };
  const notifier = createNotifier({
    env: { FEISHU_WEBHOOK_URL: 'https://f', WECOM_WEBHOOK_URL: 'https://w' },
    configPath: path.join(os.tmpdir(), 'none.json'),
    fetchImpl,
    log: { error() {} }
  });
  const r = await notifier.notify(snap, { ok: true, count: 1 });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.msg_type, 'text');
  assert.equal(calls[1].body.msgtype, 'text');
});

test('网络异常时 notify 返回 ok:false 且不抛出', async () => {
  const fetchImpl = async () => { throw new Error('network down'); };
  const notifier = createNotifier({
    env: { FEISHU_WEBHOOK_URL: 'https://f' },
    configPath: path.join(os.tmpdir(), 'none.json'),
    fetchImpl,
    log: { error() {} }
  });
  const r = await notifier.notify(snap, { ok: true, count: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.results[0].error, 'network down');
});

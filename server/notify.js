'use strict';

/**
 * 机器人通知（可选）：飞书同步成功后，把每日汇总推到群机器人。
 * 零依赖，用 Node 原生 fetch。失败只记日志，绝不影响护理记录主流程。
 *
 * 配置来源（环境变量优先，其次 server/feishu.json）：
 *   FEISHU_WEBHOOK_URL / webhookUrl   飞书自定义机器人
 *   WECOM_WEBHOOK_URL  / wecomWebhookUrl  企业微信群机器人
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG_PATH = path.join(__dirname, 'feishu.json');

function loadWebhooks({ env = process.env, configPath = DEFAULT_CONFIG_PATH } = {}) {
  let fileCfg = {};
  try {
    fileCfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) || {};
  } catch {
    // 没有配置文件是正常的，机器人通知只是可选项
  }
  const hooks = [];
  const feishu = env.FEISHU_WEBHOOK_URL || fileCfg.webhookUrl;
  const wecom = env.WECOM_WEBHOOK_URL || fileCfg.wecomWebhookUrl;
  if (feishu) hooks.push({ kind: 'feishu', url: feishu });
  if (wecom) hooks.push({ kind: 'wecom', url: wecom });
  return hooks;
}

// 拼当天汇总文本（纯函数，方便单测）。snapshot 结构与 schema.toSnapshot 一致。
function buildSummaryText(snapshot, syncResult, today = new Date().toISOString().slice(0, 10)) {
  const babies = new Map((snapshot.babies || []).map(b => [b.id, b]));
  const mothers = new Map((snapshot.mothers || []).map(m => [m.id, m]));
  const records = Object.entries(snapshot.records || {})
    .filter(([key]) => key.split('|')[1] === today)
    .map(([key, rec]) => {
      const [babyId] = key.split('|');
      const baby = babies.get(babyId) || {};
      const mother = mothers.get(baby.motherId) || {};
      const parts = [
        baby.name || babyId,
        mother.name ? `妈妈:${mother.name}` : '',
        `尿片:${(rec.diaper || []).length}次`,
        `喂养:${(rec.feed || []).length}次`,
        `训练:${(rec.training || []).length}次`,
        rec.locked ? '已锁定' : ''
      ].filter(Boolean);
      return parts.join(' ');
    });

  const head = `【护理记录日报 ${today}】`;
  if (syncResult && syncResult.error) {
    return `${head}\n飞书同步失败：${syncResult.error}`;
  }
  const body = records.length
    ? `同步 ${syncResult && syncResult.count != null ? syncResult.count : records.length} 条：\n${records.join('\n')}`
    : '今日暂无护理记录';
  return `${head}\n${body}`;
}

function createNotifier({ env = process.env, configPath = DEFAULT_CONFIG_PATH, fetchImpl = globalThis.fetch, log = console } = {}) {
  const hooks = loadWebhooks({ env, configPath });
  const enabled = hooks.length > 0;

  function bodyFor(kind, text) {
    return kind === 'feishu'
      ? { msg_type: 'text', content: { text } }
      : { msgtype: 'text', text: { content: text } };
  }

  async function notify(snapshot, syncResult) {
    if (!enabled) return { ok: false, skipped: true };
    const text = buildSummaryText(snapshot, syncResult);
    const results = [];
    for (const hook of hooks) {
      try {
        const res = await fetchImpl(hook.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify(bodyFor(hook.kind, text))
        });
        const data = await res.json().catch(() => ({}));
        // 飞书成功 code=0；企微成功 errcode=0
        const ok = res.ok && (data.code === 0 || data.errcode === 0);
        if (!ok) log.error('机器人通知失败：', hook.kind, data.code ?? data.errcode ?? res.status, data.msg || '');
        results.push({ kind: hook.kind, ok });
      } catch (e) {
        log.error('机器人通知异常：', hook.kind, e.message);
        results.push({ kind: hook.kind, ok: false, error: e.message });
      }
    }
    return { ok: results.some(r => r.ok), results };
  }

  return { enabled, hooks: hooks.map(h => h.kind), notify };
}

module.exports = { loadWebhooks, buildSummaryText, createNotifier };

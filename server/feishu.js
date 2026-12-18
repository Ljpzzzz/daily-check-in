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

module.exports = { loadConfig, buildRows, FIELDS };

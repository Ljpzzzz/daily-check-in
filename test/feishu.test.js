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

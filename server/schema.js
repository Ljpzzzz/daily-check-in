'use strict';

/**
 * 数据模型 / 表结构定义（扩展点 1）
 * ------------------------------------------------------------------
 * - 每张表对应一个 CSV 文件，fields 即 CSV 列名。
 * - 新增字段：在 fields 末尾追加即可；旧 CSV 缺列会在读取时补空。
 * - bools 声明布尔列，CSV 中用 1/0 存储，映射时转成 true/false。
 * - toSnapshot / fromSnapshot 负责「规范化 CSV 表」↔「前端嵌套结构」转换。
 *   将来换成数据库时，只需替换 store 实现，本文件与前端均无需改动。
 */

const TABLES = {
  mothers: {
    pk: 'id',
    fields: ['id', 'name', 'room', 'bed', 'delivery', 'checkin', 'notes'],
    bools: []
  },
  babies: {
    pk: 'id',
    fields: ['id', 'name', 'sex', 'birthday', 'mother_id', 'notes'],
    bools: []
  },
  staff: {
    pk: 'id',
    fields: ['id', 'name', 'role', 'code', 'sign'],
    bools: []
  },
  records: {
    pk: 'id',
    fields: ['id', 'baby_id', 'date', 'locked'],
    bools: ['locked']
  },
  diapers: {
    pk: 'id',
    fields: ['id', 'record_id', 'seq', 'time', 'urine', 'stool', 'color', 'smell', 'shape', 'curd', 'nurse', 'sign'],
    bools: ['urine', 'stool']
  },
  feeds: {
    pk: 'id',
    fields: ['id', 'record_id', 'seq', 'time', 'breast_ml', 'breast_note', 'formula_ml', 'water_time', 'water_ml', 'vomit', 'vomit_note', 'nurse', 'sign'],
    bools: ['vomit']
  },
  self_care: {
    pk: 'id',
    fields: ['id', 'record_id', 'seq', 'time', 'family_sign', 'nurse_sign', 'nurse'],
    bools: []
  },
  rounds: {
    pk: 'id',
    fields: ['id', 'record_id', 'seq', 'time', 'sign'],
    bools: []
  },
  trainings: {
    pk: 'id',
    fields: ['id', 'record_id', 'seq', 'time', 'type', 'content', 'duration', 'response', 'nurse', 'sign'],
    bools: []
  },
  mother_daily: {
    pk: 'record_id',
    fields: ['record_id', 'lochia', 'lochia_note', 'breast_stasis', 'breast_crack', 'breast_retract',
             'wound_perineal', 'wound_abdominal', 'therapy_infrared', 'therapy_herb_wash',
             'therapy_herb_bath', 'therapy_sign', 'note'],
    bools: ['breast_stasis', 'breast_crack', 'breast_retract', 'therapy_infrared', 'therapy_herb_wash', 'therapy_herb_bath']
  },
  notes: {
    pk: 'id',
    fields: ['id', 'title', 'md', 'updated_at'],
    bools: []
  }
};

const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const isTrue = v => v === true || v === 1 || v === '1';
const bit = v => (isTrue(v) ? '1' : '0');

// ---------- CSV 表 -> 前端快照 ----------
function toSnapshot(tables) {
  const rows = t => tables[t] || [];
  const emptyCare = () => ({ time: '', familySign: '', nurseSign: '', nurse: '' });
  const emptyRound = () => ({ time: '', sign: '' });

  const records = {};
  const mdMap = new Map(rows('mother_daily').map(r => [r.record_id, r]));

  for (const rec of rows('records')) {
    const rid = rec.id;
    const pick = t => rows(t).filter(x => x.record_id === rid)
                            .sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0));

    const selfCare = pick('self_care').map(x => ({
      time: x.time || '', familySign: x.family_sign || '',
      nurseSign: x.nurse_sign || '', nurse: x.nurse || ''
    }));
    while (selfCare.length < 2) selfCare.push(emptyCare());

    const round = pick('rounds').map(x => ({ time: x.time || '', sign: x.sign || '' }));
    while (round.length < 2) round.push(emptyRound());

    const md = mdMap.get(rid) || {};
    records[`${rec.baby_id}|${rec.date}`] = {
      diaper: pick('diapers').map(x => ({
        time: x.time || '', urine: isTrue(x.urine), stool: isTrue(x.stool),
        color: x.color || '', smell: x.smell || '', shape: x.shape || '',
        curd: x.curd || '', nurse: x.nurse || '', sign: x.sign || ''
      })),
      feed: pick('feeds').map(x => ({
        time: x.time || '', breastMl: x.breast_ml || '', breastNote: x.breast_note || '',
        formulaMl: x.formula_ml || '', waterTime: x.water_time || '', waterMl: x.water_ml || '',
        vomit: isTrue(x.vomit), vomitNote: x.vomit_note || '',
        nurse: x.nurse || '', sign: x.sign || ''
      })),
      selfCare,
      round,
      training: pick('trainings').map(x => ({
        time: x.time || '', type: x.type || '', content: x.content || '',
        duration: x.duration || '', response: x.response || '',
        nurse: x.nurse || '', sign: x.sign || ''
      })),
      mother: {
        lochia: md.lochia || '正常',
        lochiaNote: md.lochia_note || '',
        breast: {
          stasis: isTrue(md.breast_stasis),
          crack: isTrue(md.breast_crack),
          retract: isTrue(md.breast_retract)
        },
        woundPerineal: md.wound_perineal || '',
        woundAbdominal: md.wound_abdominal || '',
        therapy: {
          infrared: isTrue(md.therapy_infrared),
          herbWash: isTrue(md.therapy_herb_wash),
          herbBath: isTrue(md.therapy_herb_bath)
        },
        therapySign: md.therapy_sign || '',
        note: md.note || ''
      },
      locked: isTrue(rec.locked)
    };
  }

  return {
    mothers: rows('mothers').map(r => ({
      id: r.id, name: r.name || '', room: r.room || '', bed: r.bed || '',
      delivery: r.delivery || '', checkin: r.checkin || '', notes: r.notes || ''
    })),
    babies: rows('babies').map(r => ({
      id: r.id, name: r.name || '', sex: r.sex || '', birthday: r.birthday || '',
      motherId: r.mother_id || '', notes: r.notes || ''
    })),
    staff: rows('staff').map(r => ({
      id: r.id, name: r.name || '', role: r.role || '', code: r.code || '', sign: r.sign || ''
    })),
    records,
    notes: rows('notes').map(r => ({
      id: r.id, title: r.title || '', md: r.md || '', updatedAt: r.updated_at || ''
    }))
  };
}

// ---------- 前端快照 -> CSV 表 ----------
function fromSnapshot(snap) {
  const records = [], diapers = [], feeds = [], self_care = [], rounds = [], trainings = [], mother_daily = [];

  for (const [key, r] of Object.entries(snap.records || {})) {
    const [babyId, date] = key.split('|');
    const rid = uid();

    records.push({ id: rid, baby_id: babyId || '', date: date || '', locked: bit(r.locked) });

    (r.diaper || []).forEach((x, i) => diapers.push({
      id: uid(), record_id: rid, seq: String(i), time: x.time || '',
      urine: bit(x.urine), stool: bit(x.stool), color: x.color || '', smell: x.smell || '',
      shape: x.shape || '', curd: x.curd || '', nurse: x.nurse || '', sign: x.sign || ''
    }));

    (r.feed || []).forEach((x, i) => feeds.push({
      id: uid(), record_id: rid, seq: String(i), time: x.time || '',
      breast_ml: x.breastMl || '', breast_note: x.breastNote || '', formula_ml: x.formulaMl || '',
      water_time: x.waterTime || '', water_ml: x.waterMl || '',
      vomit: bit(x.vomit), vomit_note: x.vomitNote || '',
      nurse: x.nurse || '', sign: x.sign || ''
    }));

    (r.selfCare || []).forEach((x, i) => self_care.push({
      id: uid(), record_id: rid, seq: String(i), time: x.time || '',
      family_sign: x.familySign || '', nurse_sign: x.nurseSign || '', nurse: x.nurse || ''
    }));

    (r.round || []).forEach((x, i) => rounds.push({
      id: uid(), record_id: rid, seq: String(i), time: x.time || '', sign: x.sign || ''
    }));

    (r.training || []).forEach((x, i) => trainings.push({
      id: uid(), record_id: rid, seq: String(i), time: x.time || '',
      type: x.type || '', content: x.content || '', duration: x.duration || '',
      response: x.response || '', nurse: x.nurse || '', sign: x.sign || ''
    }));

    const m = r.mother || {};
    mother_daily.push({
      record_id: rid,
      lochia: m.lochia || '正常', lochia_note: m.lochiaNote || '',
      breast_stasis: bit(m.breast && m.breast.stasis),
      breast_crack: bit(m.breast && m.breast.crack),
      breast_retract: bit(m.breast && m.breast.retract),
      wound_perineal: m.woundPerineal || '', wound_abdominal: m.woundAbdominal || '',
      therapy_infrared: bit(m.therapy && m.therapy.infrared),
      therapy_herb_wash: bit(m.therapy && m.therapy.herbWash),
      therapy_herb_bath: bit(m.therapy && m.therapy.herbBath),
      therapy_sign: m.therapySign || '', note: m.note || ''
    });
  }

  return {
    mothers: (snap.mothers || []).map(m => ({
      id: m.id || uid(), name: m.name || '', room: m.room || '', bed: m.bed || '',
      delivery: m.delivery || '', checkin: m.checkin || '', notes: m.notes || ''
    })),
    babies: (snap.babies || []).map(b => ({
      id: b.id || uid(), name: b.name || '', sex: b.sex || '', birthday: b.birthday || '',
      mother_id: b.motherId || '', notes: b.notes || ''
    })),
    staff: (snap.staff || []).map(s => ({
      id: s.id || uid(), name: s.name || '', role: s.role || '', code: s.code || '', sign: s.sign || ''
    })),
    records, diapers, feeds, self_care, rounds, trainings, mother_daily,
    notes: (snap.notes || []).map(n => ({
      id: n.id || uid(), title: n.title || '', md: n.md || '', updated_at: n.updatedAt || ''
    }))
  };
}

module.exports = { TABLES, uid, toSnapshot, fromSnapshot };

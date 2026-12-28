// 合并官网科室列表与医生详情快照，生成网页可直接离线加载的数据文件
// 用法：node tools/build-data.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'data');
const base = JSON.parse(fs.readFileSync(path.join(root, 'doctors.json'), 'utf8'));
const detailDir = path.join(root, 'details');
const details = new Map();
if (fs.existsSync(detailDir)) {
  for (const file of fs.readdirSync(detailDir)) {
    if (!file.endsWith('.json') || file === 'all.json' || file === 'test.json') continue;
    try {
      const obj = JSON.parse(fs.readFileSync(path.join(detailDir, file), 'utf8'));
      for (const [url, item] of Object.entries(obj)) details.set(url, item);
    } catch (e) {
      console.error('忽略无法解析的详情文件', file, e.message);
    }
  }
}

// 官网科室代码 → 规范科室名；列表卡片偶有把职称/亚专科写成科室，按 URL 代码归一
const DEPT_CODES = {
  zyk: '中医科', ek: '儿科/新生儿科', ck: '产科', fk: '妇科', jrwk: '甲乳外科', nk: '内科',
  wgk: '口腔科', yk: '眼科', fnbjk: '妇女保健科', etbjk: '儿童保健科', tjk: '体检科',
  jyk: '检验科', csyxk: '超声医学科', fsk: '放射科', mzk: '麻醉科', pfk: '皮肤科',
  yjk: '药剂科', qkyxk: '全科医学科', lcxlk: '临床心理科', rbhk: '耳鼻喉科', ylmrk: '医疗美容科'
};
const CANONICAL = new Set(Object.values(DEPT_CODES));

const byUrl = new Map(base.doctors.map(d => [d.detailUrl, d]));
const byName = new Map();
for (const d of base.doctors) byName.set(`${d.dept}|${d.name}`, d);

let matched = 0;
let withSchedule = 0;
for (const [url, item] of details) {
  const doctor = byUrl.get(url) || byName.get(`${item.dept}|${item.name}`);
  if (!doctor) continue;
  matched++;
  for (const k of ['photo', 'name', 'bookUrl', 'dept', 'title', 'education', 'specialty', 'schedule', 'intro', 'place', 'achievement']) {
    if (item[k] !== undefined && item[k] !== '') doctor[k] = item[k];
  }
  doctor.detailFetchedAt = item.fetchedAt || '';
}
for (const d of base.doctors) {
  const code = (String(d.detailUrl || '').match(/\/kszj\/([a-z]+)\//) || [])[1];
  if (code && DEPT_CODES[code] && !CANONICAL.has(d.dept)) d.dept = DEPT_CODES[code];
  const s = d.schedule || {};
  const has = ['am', 'pm', 'night'].some(t => Array.isArray(s[t]) && s[t].some(Boolean));
  d.hasSchedule = has;
  if (has) withSchedule++;
}
base.count = base.doctors.length;
base.detailCount = matched;
base.scheduleCount = withSchedule;
base.builtAt = new Date().toISOString().slice(0, 10);

fs.writeFileSync(path.join(root, 'doctors.json'), JSON.stringify(base, null, 2), 'utf8');
fs.writeFileSync(path.join(root, 'doctors.js'), 'window.DOCTOR_DATA = ' + JSON.stringify(base, null, 2) + ';\n', 'utf8');
console.log(`合并完成：医生 ${base.count} 位，详情 ${matched} 份，官网公布排班 ${withSchedule} 位 → data/doctors.js`);

// 把官网科室专家列表页的 Markdown 快照解析成 doctors.json（零依赖）
// 用法：node tools/parse-raw.js
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'data', 'raw');
const DEPTS = {
  zyk: '中医科', ek: '儿科/新生儿科', ck: '产科', fk: '妇科', jrwk: '甲乳外科',
  nk: '内科', wgk: '口腔科', yk: '眼科', fnbjk: '妇女保健科', etbjk: '儿童保健科',
  tjk: '体检科', jyk: '检验科', csyxk: '超声医学科', fsk: '放射科', mzk: '麻醉科',
  pfk: '皮肤科', yjk: '药剂科', qkyxk: '全科医学科', lcxlk: '临床心理科',
  rbhk: '耳鼻喉科', ylmrk: '医疗美容科'
};

const CARD = /\[\s*\n\s*!\[photo\]\(([^)]+)\)\s*\n\s*([^\n]+?)\s*\n\s*科室：([^\n]*?)\s+职称：([^\n]*?)\s*\n\s*([\s\S]*?)\n\s*\]\((https:\/\/www\.szftfy\.cn\/kszj\/[^)\s]+)\s+"([^"]+)"\s*\)/g;

function clean(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

const doctors = [];
const counts = {};
for (const [code, deptName] of Object.entries(DEPTS)) {
  const file = path.join(RAW_DIR, code + '.md');
  if (!fs.existsSync(file)) { console.log('缺少快照:', code); continue; }
  const text = fs.readFileSync(file, 'utf8');
  const seen = new Set();
  let n = 0;
  for (const m of text.matchAll(CARD)) {
    const [, photo, name, dept, title, summary, url, titleAttr] = m;
    const key = clean(name) + '|' + url;
    if (seen.has(key)) continue;
    seen.add(key);
    doctors.push({
      name: clean(name),
      dept: clean(dept) || deptName,
      title: clean(title),
      specialty: clean(summary),
      photo: clean(photo),
      detailUrl: clean(url),
      // 官网详情页「出诊安排」表多数为空，实时号源以 91160 为准
      schedule: {},
      education: '',
      intro: '',
      bookUrl: '',
      place: '',
      achievement: '',
      fetAt: ''
    });
    n++;
  }
  counts[deptName] = n;
}

// 把已补齐的详情页信息（如有）合并进来
const detailFile = path.join(ROOT, 'data', 'details.json');
if (fs.existsSync(detailFile)) {
  const details = JSON.parse(fs.readFileSync(detailFile, 'utf8'));
  for (const d of doctors) {
    const x = details[d.detailUrl];
    if (x) Object.assign(d, x);
  }
}

const out = {
  hospital: '深圳市福田区妇幼保健院',
  source: 'https://www.szftfy.cn/kszj/',
  fetchedAt: new Date().toISOString().slice(0, 10),
  notice: '官网出诊安排表多数未填写，实时排班与号源请以「点击预约就诊」跳转的 91160 平台为准',
  count: doctors.length,
  doctors
};
fs.writeFileSync(path.join(ROOT, 'data', 'doctors.json'), JSON.stringify(out, null, 2), 'utf8');
console.log('总计', doctors.length, '位医生');
console.log(counts);

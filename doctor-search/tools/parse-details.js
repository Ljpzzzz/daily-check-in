// 解析官网医生详情页快照（Markdown）→ data/details/<组名>.json（零依赖）
// 用法：node tools/parse-details.js <组名>
// 输入：data/raw/details/<组名>-*.md，每份为一个 web_fetch 的详情页全文
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const group = process.argv[2] || 'all';
const inDir = path.join(ROOT, 'data', 'raw', 'details');
const outDir = path.join(ROOT, 'data', 'details');
fs.mkdirSync(outDir, { recursive: true });

const DAYS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
const SHIFTS = [['am', '上午'], ['pm', '下午'], ['night', '夜诊']];

function clean(s) {
  return String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/\s+/g, ' ').trim();
}

// 把 "| 上午 |  | 出诊 | ... |" 转成 { am: ['星期二'], pm: [], night: [] }
function parseSchedule(line) {
  const rows = String(line || '').replace(/\\\|/g, '|').split(/<br\s*\/?>/i);
  const out = {};
  for (const [key, label] of SHIFTS) {
    const row = rows.find(r => r.split('|').some(c => c.trim() === label)) || '';
    const cols = row.split('|').map(c => c.trim());
    const idx = cols.findIndex(c => c === label);
    out[key] = idx < 0 ? [] : DAYS.filter((_, i) => /出诊|专家|普通|特需/.test(cols[idx + 1 + i] || ''));
  }
  return out;
}

function parseDetail(text) {
  const url = (text.match(/^Fetched\s+(https:\/\/\S+)/m) || [])[1] || '';
  if (!url) return null;
  const fieldRow = (label) => {
    const m = text.match(new RegExp('^\\|\\s*' + label + '([^|]*?)\\s*\\|$', 'm'));
    return m ? clean(m[1]) : '';
  };
  const valueRow = (label) => {
    const m = text.match(new RegExp('^\\|\\s*' + label + '\\s*\\|(.+?)\\s*\\|$', 'm'));
    return m ? clean(m[1]) : '';
  };
  const head = text.match(/^\|\s*!\[photo\]\(([^)]+)\)\s*\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|/m) || [];
  const schedLine = (text.match(/^\|\s*出诊安排\s*\|.*$/m) || [])[0] || '';
  const bookUrl = ((clean(head[3]).match(/https?:\/\/[^)\s]+/) || [''])[0]);
  return {
    url,
    photo: clean(head[1]),
    name: clean(head[2]),
    bookUrl: /91160\.com\/doctors\/index\/docid-\d/.test(bookUrl) ? bookUrl : '',
    dept: fieldRow('科室：'),
    title: fieldRow('职称：'),
    education: fieldRow('学历：'),
    specialty: fieldRow('擅长：'),
    schedule: parseSchedule(schedLine),
    intro: valueRow('简介'),
    place: valueRow('出诊地点'),
    achievement: valueRow('学术成就')
  };
}

const result = {};
if (fs.existsSync(inDir)) {
  for (const file of fs.readdirSync(inDir)) {
    if (!file.endsWith('.md')) continue;
    if (group !== 'all' && !file.startsWith(group + '-')) continue;
    const text = fs.readFileSync(path.join(inDir, file), 'utf8');
    const d = parseDetail(text);
    if (d) result[d.url] = d;
  }
}
const outFile = path.join(outDir, group + '.json');
fs.writeFileSync(outFile, JSON.stringify(result, null, 2), 'utf8');
console.log('解析', Object.keys(result).length, '份详情 →', path.relative(ROOT, outFile));

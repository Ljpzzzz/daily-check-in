/* 每日护理记录系统 — 零依赖单页应用（frontend/ 目录）
 * 存储策略（扩展点 4）：
 *   1. 通过 Node 服务访问  -> 数据持久化到 server/data/*.csv
 *   2. 直接双击打开 html   -> 降级为 localStorage，离线照常使用
 * 上层业务代码只调用 save()/DB，不感知底层存储。
 */
'use strict';

const KEY = 'daily-care-v1';
const $  = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const uid = () => Math.random().toString(36).slice(2, 9);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nowTime = () => new Date().toTimeString().slice(0, 5);
const nowStamp = () => `${today()} ${nowTime()}`;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
};

const TRAINING_TYPES = ['视觉训练','玩耍训练','抬头训练','翻身训练','音乐抚触','追视训练','抓握训练','语言刺激','其他'];
const TRAINING_RESPONSES = ['配合','一般','不配合','兴奋','嗜睡'];

const STOOL_COLORS = ['黄','金黄','绿','黑','陶土色','血丝','白','其他'];
const STOOL_SMELLS = ['无味','酸臭','腥臭','恶臭','其他'];
const STOOL_SHAPES = ['糊状','稀水样','成形','奶瓣','蛋花汤样','其他'];
const YESNO = ['无','有'];

const seed = () => {
  const mid = uid();
  return {
    mothers: [{ id: mid, name: '示例产妇', room: '201', bed: 'A', delivery: '顺产', checkin: today(), notes: '' }],
    babies:  [{ id: uid(), name: '示例宝宝', sex: '男', birthday: today(), motherId: mid, notes: '' }],
    staff:   [{ id: uid(), name: '示例护士', role: '护士', code: 'N001', sign: '' }],
    records: {}
  };
};

// 是否运行在后端服务上（file:// 协议时为 false）
const HAS_API = location.protocol !== 'file:';

let DB;
const normalize = d => {
  if (!d || !d.mothers || !d.babies || !d.staff || !d.records) return null;
  if (d.babies.length && d.mothers.length && !d.babies[0].motherId) d.babies[0].motherId = d.mothers[0].id;
  if (!Array.isArray(d.notes)) d.notes = []; // 兼容旧数据
  return d;
};

// save()：写 localStorage 作为即时缓存，同时异步同步到 CSV 后端
let saveTimer = null;
const save = () => {
  localStorage.setItem(KEY, JSON.stringify(DB));
  if (!HAS_API) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch('/api/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(DB)
    }).catch(() => {});
  }, 200); // 防抖，避免频繁勾选时狂写磁盘
};

async function boot() {
  if (HAS_API) {
    try {
      const res = await fetch('/api/state');
      const remote = normalize(await res.json());
      if (remote) { DB = remote; return; }
      // 后端首次启动无数据：用示例种子初始化一次
      DB = normalize(JSON.parse(localStorage.getItem(KEY))) || seed();
      save();
      return;
    } catch (_) { /* 回退到本地 */ }
  }
  try { DB = normalize(JSON.parse(localStorage.getItem(KEY))); } catch (_) {}
  if (!DB) DB = seed();
}


const S = { tab: 'diaper', noteId: null, lastInput: null };

function currentStaff() { return DB.staff.find(x => x.id === $('#staffSelect').value) || DB.staff[0]; }
function currentBaby()  { return DB.babies.find(x => x.id === $('#babySelect').value) || DB.babies[0]; }
function recKey() { const b = currentBaby(); return `${b ? b.id : 'none'}|${$('#dateInput').value}`; }
function rec() {
  const k = recKey();
  if (!DB.records[k]) {
    DB.records[k] = {
      diaper: [], feed: [], training: [],
      selfCare: [{ time:'', familySign:'', nurseSign:'' }, { time:'', familySign:'', nurseSign:'' }],
      round: [{ time:'', sign:'' }, { time:'', sign:'' }],
      mother: { lochia:'正常', lochiaNote:'', breast:{ stasis:false, crack:false, retract:false },
                woundPerineal:'', woundAbdominal:'',
                therapy:{ infrared:false, herbWash:false, herbBath:false }, therapySign:'', note:'' },
      locked: false
    };
    save();
  }
  if (!Array.isArray(DB.records[k].training)) DB.records[k].training = []; // 兼容旧数据
  return DB.records[k];
}
function canEdit() {
  const r = rec(), s = currentStaff();
  if (!r.locked) return true;
  return s && /主管|护士长|管理员/.test(s.role);
}
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

/* ---------- 离线语音输入（录音 → 本机 WAV 转写 → 插入当前文本框） ---------- */
const VOICE = { recorder: null, stream: null, chunks: [], target: null };
const VOICE_LABEL = '🎙 语音输入';

function setVoiceLabel(label) {
  const b = $('#voiceBtn'); if (b) b.textContent = label;
  $$('[data-act="voice-note"]').forEach(x => x.textContent = label.startsWith('⏹') ? label : '🎙 语音写入正文');
}
function pickVoiceTarget(mode) {
  if (mode === 'note') return $('#noteMd');
  const el = S.lastInput;
  return (el && el.isConnected && !el.disabled) ? el : null;
}
// 浏览器解码录音后离线重采样为 16kHz 单声道 PCM，封装 WAV（服务端无需 ffmpeg）
async function wavFromBlob(blob, rate = 16000) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ac = new AC();
  try {
    const audio = await ac.decodeAudioData(await blob.arrayBuffer());
    const len = Math.max(1, Math.round(audio.duration * rate));
    const buf = new ArrayBuffer(44 + len * 2), dv = new DataView(buf);
    const wr = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    wr(0, 'RIFF'); dv.setUint32(4, 36 + len * 2, true); wr(8, 'WAVE'); wr(12, 'fmt ');
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true);
    dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    wr(36, 'data'); dv.setUint32(40, len * 2, true);
    const ch = audio.getChannelData(0), step = audio.length / len;
    for (let i = 0; i < len; i++) {
      const s = Math.max(-1, Math.min(1, ch[Math.floor(i * step)]));
      dv.setInt16(44 + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
    }
    return new Blob([buf], { type: 'audio/wav' });
  } finally { ac.close(); }
}
function insertVoiceText(el, text) {
  const start = el.selectionStart ?? el.value.length, end = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, start) + text + el.value.slice(end);
  el.focus();
  const pos = start + text.length;
  try { el.setSelectionRange(pos, pos); } catch {}
  el.dispatchEvent(new Event('input', { bubbles: true })); // 复用现有自动保存与笔记预览
}
async function recordVoice(target) {
  if (VOICE.recorder && VOICE.recorder.state === 'recording') { VOICE.recorder.stop(); return; }
  if (!HAS_API) return toast('语音输入需要连接本机服务，离线文件模式不可用');
  if (!target) return toast('请先点一下要输入的文本框，再按语音输入');
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    return toast('当前地址不能录音：请改用 localhost 或 HTTPS 访问（见 README）');
  }
  let st;
  try { st = await (await fetch('/api/asr/status')).json(); } catch { return toast('无法连接本机语音服务'); }
  if (!st.enabled) return toast('离线语音识别未启用，请配置 server/asr.json');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch { return toast('麦克风未授权或不可用'); }
  const mime = ['audio/webm;codecs=opus', 'audio/webm', ''].find(m => !m || MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  VOICE.recorder = rec; VOICE.stream = stream; VOICE.chunks = []; VOICE.target = target;
  rec.ondataavailable = e => { if (e.data.size) VOICE.chunks.push(e.data); };
  rec.onstop = () => finishVoice();
  rec.start();
  setVoiceLabel('⏹ 停止录音');
  toast(`正在听…再点一次停止（最长 ${st.maxSeconds || 60} 秒）`);
  setTimeout(() => { if (VOICE.recorder === rec && rec.state === 'recording') rec.stop(); }, (st.maxSeconds || 60) * 1000);
}
async function finishVoice() {
  const stream = VOICE.stream, target = VOICE.target, chunks = VOICE.chunks;
  VOICE.recorder = null; VOICE.stream = null; VOICE.target = null; VOICE.chunks = [];
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (!target || !chunks.length) { setVoiceLabel(VOICE_LABEL); return toast('未录到声音'); }
  setVoiceLabel('识别中…');
  try {
    const wav = await wavFromBlob(new Blob(chunks, { type: chunks[0].type || 'audio/webm' }));
    const res = await fetch('/api/asr/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav });
    const d = await res.json();
    if (!d.ok || !d.text) return toast('识别失败：' + (d.error || '未识别到文字'));
    insertVoiceText(target, d.text);
    toast('已插入语音文字，请核对');
  } catch (e) { toast('语音识别出错：' + e.message); }
  finally { setVoiceLabel(VOICE_LABEL); }
}

/* ---------- 通用绑定：data-path 指向 record 内路径 ---------- */
function setPath(obj, path, val) {
  const parts = path.split('.');
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
  o[parts[parts.length - 1]] = val;
}
function bind(path, value, extra = '') {
  const dis = canEdit() ? '' : 'disabled';
  return `data-path="${path}" ${dis} ${extra}`;
}
function chk(path, checked, label) {
  return `<label class="chk"><input type="checkbox" ${bind(path, checked)} ${checked ? 'checked' : ''}>${label}</label>`;
}
function sel(path, options, value) {
  const opts = options.map(o => `<option value="${esc(o)}" ${o === value ? 'selected' : ''}>${esc(o)}</option>`).join('');
  return `<select ${bind(path, value)}>${opts}</select>`;
}
function inp(path, value, type = 'text', cls = '') {
  return `<input type="${type}" value="${esc(value)}" ${bind(path, value)} class="${cls}">`;
}

/* ---------- 顶部 ---------- */
function initTop() {
  $('#dateInput').value = today();
  renderTopOptions();
  $('#staffSelect').onchange = () => { $('#roleBadge').textContent = currentStaff()?.role || '—'; applyLock(); };
  $('#babySelect').onchange = () => { renderAll(); };
  $('#dateInput').onchange = () => { renderAll(); };
  $('#lockBtn').onclick = () => {
    const r = rec(), s = currentStaff();
    if (r.locked && !(s && /主管|护士长|管理员/.test(s.role))) return toast('仅主管/护士长可解锁');
    r.locked = !r.locked; save(); renderAll();
    toast(r.locked ? '记录已锁定' : '记录已解锁');
  };
  $('#printBtn').onclick = buildPrint;
  $('#voiceBtn').onclick = () => recordVoice(pickVoiceTarget('active'));
  $('#backTopBtn').onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  // 长辈友好：大字模式（记忆上次选择）
  try { if (localStorage.getItem('dsh_elder') === '1') document.body.classList.add('elder'); } catch(e) {}
  syncElderBtn();
  $('#elderBtn').onclick = () => {
    const on = document.body.classList.toggle('elder');
    try { localStorage.setItem('dsh_elder', on ? '1' : '0'); } catch(e) {}
    syncElderBtn(); toast(on ? '已开启大字模式' : '已关闭大字模式');
  };
  $('#tabs').onclick = e => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    S.tab = b.dataset.tab;
    $$('#tabs button').forEach(x => x.classList.toggle('active', x === b));
    $$('.panel').forEach(p => p.classList.toggle('active', p.dataset.panel === S.tab));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
}
function syncElderBtn() {
  const on = document.body.classList.contains('elder');
  const b = $('#elderBtn'); if (b) { b.textContent = on ? '恢复标准字号' : '大字模式'; b.classList.toggle('btn-primary', on); }
}

/* ---------- 长辈友好：一键带入 + 填写示例 ---------- */
// 一组常用选项按钮：点一下即把值带入对应字段
function quickPicks(path, options) {
  return `<div class="quick-picks">${options.map(o =>
    `<button type="button" class="qp" data-act="quick-pick" data-path="${path}" data-val="${esc(o)}">${esc(o)}</button>`
  ).join('')}</div>`;
}
// 填写示例提示（placeholder + 灰字说明）
function hint(text) { return `<div class="field-hint">示例：${esc(text)}</div>`; }
// 统一对齐的一键带入区：一组「标签 + 按钮」，所有卡片用同一结构
function quickBar(items) {
  return `<div class="quick-bar">${items.map(([label, path, options]) =>
    `<div class="quick-item"><span class="quick-label">${esc(label)}</span>${quickPicks(path, options)}</div>`
  ).join('')}</div>`;
}
// 把字段标签和示例提示拼成统一对齐的一行
function field(label, control, example, cls = '') {
  return `<div class="field${cls ? ' ' + cls : ''}"><label>${label}</label>${control}${example ? hint(example) : ''}</div>`;
}

function renderTopOptions() {
  $('#staffSelect').innerHTML = DB.staff.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  $('#babySelect').innerHTML = DB.babies.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('');
  $('#roleBadge').textContent = currentStaff()?.role || '—';
  const b = currentBaby(), m = DB.mothers.find(x => x.id === b?.motherId);
  $('#motherInfo').textContent = m ? `产妇：${m.name}（${m.room}-${m.bed}）` : '产妇：未关联';
}

/* ---------- 档案管理 ---------- */
function renderArchive() {
  const motherCards = DB.mothers.map(m => `
    <div class="form-card">
      <h3>产妇档案</h3>
      ${arow(m,'name','姓名')}${arow(m,'room','房号')}${arow(m,'bed','床号')}
      <div class="form-row"><label>分娩方式</label>${selA('mothers',m.id,'delivery',['顺产','剖宫产'],m.delivery)}</div>
      ${arow(m,'checkin','入住日期','date')}${arow(m,'notes','备注')}
      <div class="form-actions"><button class="btn btn-mini" data-act="stamp" data-id="${m.id}">打印信息</button><button class="btn btn-mini btn-danger" data-act="del-mother" data-id="${m.id}">删除</button></div>
    </div>`).join('');
  const babyCards = DB.babies.map(b => `
    <div class="form-card">
      <h3>宝宝档案</h3>
      ${arow(b,'name','姓名')}
      <div class="form-row"><label>性别</label>${selA('babies',b.id,'sex',['男','女'],b.sex)}</div>
      ${arow(b,'birthday','出生日期','date')}
      <div class="form-row"><label>关联产妇</label><select data-entity="babies" data-id="${b.id}" data-field="motherId">${DB.mothers.map(m=>`<option value="${m.id}" ${m.id===b.motherId?'selected':''}>${esc(m.name)}</option>`).join('')}</select></div>
      ${arow(b,'notes','注意事项')}
      <div class="form-actions"><button class="btn btn-mini btn-danger" data-act="del-baby" data-id="${b.id}">删除</button></div>
    </div>`).join('');
  const staffCards = DB.staff.map(s => `
    <div class="form-card">
      <h3>护理人员</h3>
      ${arow(s,'name','姓名')}${arow(s,'code','工号')}
      <div class="form-row"><label>角色</label>${selA('staff',s.id,'role',['护士','月嫂','主管','护士长','管理员'],s.role)}</div>
      <div class="form-row"><label>电子签名</label>${s.sign?`<img class="sign-img" src="${s.sign}" alt="签名">`:'<span class="muted">未采集</span>'}</div>
      <div class="form-actions"><button class="btn btn-mini" data-act="sign-staff" data-id="${s.id}">手写签名</button><button class="btn btn-mini btn-danger" data-act="del-staff" data-id="${s.id}">删除</button></div>
    </div>`).join('');
  $('#archiveBox').innerHTML = `
    <div class="panel-head"><h2>基础档案</h2><div class="actions">
      <button class="btn" data-act="add-mother">＋产妇</button>
      <button class="btn" data-act="add-baby">＋宝宝</button>
      <button class="btn" data-act="add-staff">＋护理员</button>
    </div></div>
    <div class="hint">档案修改后自动保存。宝宝需关联产妇，打印单会自动带出产妇信息。</div>
    <h3 style="margin:8px 0;color:var(--muted)">产妇</h3><div class="card-grid">${motherCards}</div>
    <h3 style="margin:14px 0 8px;color:var(--muted)">宝宝</h3><div class="card-grid">${babyCards}</div>
    <h3 style="margin:14px 0 8px;color:var(--muted)">护理人员</h3><div class="card-grid">${staffCards}</div>`;
}
function arow(o, field, label, type='text') {
  return `<div class="form-row"><label>${label}</label><input type="${type}" value="${esc(o[field])}" data-entity="${entityOf(o)}" data-id="${o.id}" data-field="${field}"></div>`;
}
function entityOf(o) { return DB.mothers.includes(o) ? 'mothers' : DB.babies.includes(o) ? 'babies' : 'staff'; }
function selA(entity, id, field, options, value) {
  return `<select data-entity="${entity}" data-id="${id}" data-field="${field}">${options.map(o=>`<option ${o===value?'selected':''}>${esc(o)}</option>`).join('')}</select>`;
}

/* ---------- 换尿片 ---------- */
function renderDiaper() {
  const rows = rec().diaper;
  $('#diaperList').innerHTML = rows.length ? rows.map((r, i) => `
    <div class="row-card">
      <div class="row-head"><span class="idx">${i+1}</span><b>第 ${i+1} 次</b>
        <button class="btn btn-mini btn-danger del" data-act="del-diaper" data-i="${i}">删除本次</button></div>
      <div class="fields">
        <div class="field"><label>时间</label>${inp(`diaper.${i}.time`, r.time, 'time')}</div>
        <div class="field"><label>排泄</label><div style="display:flex;gap:8px">
          ${chk(`diaper.${i}.urine`, r.urine, '小便')}${chk(`diaper.${i}.stool`, r.stool, '大便')}</div></div>
        <div class="field"><label>护理员</label>${inp(`diaper.${i}.nurse`, r.nurse)}</div>
      </div>
       <div class="sub-block ${r.stool ? '' : 'off'}" data-stool="${i}">
         ${field('色', sel(`diaper.${i}.color`, STOOL_COLORS, r.color))}
         ${field('味', sel(`diaper.${i}.smell`, STOOL_SMELLS, r.smell))}
         ${field('形', sel(`diaper.${i}.shape`, STOOL_SHAPES, r.shape))}
         ${field('奶瓣', sel(`diaper.${i}.curd`, YESNO, r.curd))}
       </div>
       ${quickBar([
         ['常用色', `diaper.${i}.color`, ['黄','金黄','绿']],
         ['常用形状', `diaper.${i}.shape`, ['糊状','稀水','成形','干硬']]
       ])}
        <div class="sign-line">签名：${r.sign?`<img class="sign-img" src="${r.sign}">`:'<span class="muted">未签</span>'}
         <button class="btn btn-mini" data-act="sign-row" data-kind="diaper" data-i="${i}">选择/手写签名</button></div>
    </div>`).join('') : '<div class="empty">暂无记录，点击“新增一条”开始</div>';
}

/* ---------- 喂养 ---------- */
function renderFeed() {
  const rows = rec().feed;
  $('#feedList').innerHTML = rows.length ? rows.map((r, i) => `
    <div class="row-card">
      <div class="row-head"><span class="idx">${i+1}</span><b>第 ${i+1} 次</b>
        <button class="btn btn-mini btn-danger del" data-act="del-feed" data-i="${i}">删除本次</button></div>
      <div class="fields">
         ${field('进食时间', inp(`feed.${i}.time`, r.time, 'time'))}
         ${field('母乳 ml', inp(`feed.${i}.breastMl`, r.breastMl, 'number'), '60～120')}
         ${field('亲喂时长/备注', inp(`feed.${i}.breastNote`, r.breastNote, 'text', 'wide'))}
         ${field('配方奶 ml', inp(`feed.${i}.formulaMl`, r.formulaMl, 'number'), '90')}
         ${field('进水时间', inp(`feed.${i}.waterTime`, r.waterTime, 'time'))}
         ${field('进水量 ml', inp(`feed.${i}.waterMl`, r.waterMl, 'number'))}
      </div>
      <div class="fields" style="margin-top:8px">
        ${chk(`feed.${i}.vomit`, r.vomit, '呕吐')}
        ${field('呕吐次数/量', inp(`feed.${i}.vomitNote`, r.vomitNote))}
        ${field('护理员', inp(`feed.${i}.nurse`, r.nurse))}
      </div>
        <div class="sign-line">签名：${r.sign?`<img class="sign-img" src="${r.sign}">`:'<span class="muted">未签</span>'}
         <button class="btn btn-mini" data-act="sign-row" data-kind="feed" data-i="${i}">选择/手写签名</button></div>
       ${quickBar([['常用奶量', `feed.${i}.formulaMl`, ['60','90','120','150']]])}
     </div>`).join('') : '<div class="empty">暂无记录，点击“新增一条”开始</div>';
}

/* ---------- 训练记录 ---------- */
function renderTraining() {
  const rows = rec().training;
  $('#trainingList').innerHTML = rows.length ? rows.map((r, i) => `
    <div class="row-card">
      <div class="row-head"><span class="idx">${i+1}</span><b>第 ${i+1} 次训练</b>
        <button class="btn btn-mini btn-danger del" data-act="del-training" data-i="${i}">删除本次</button></div>
      <div class="fields">
        ${field('时间', inp(`training.${i}.time`, r.time, 'time'))}
        ${field('训练类型', sel(`training.${i}.type`, TRAINING_TYPES, r.type))}
        ${field('具体内容', inp(`training.${i}.content`, r.content, 'text', 'wide'), '红球追视 5 分钟', 'wide')}
        ${field('时长(分钟)', inp(`training.${i}.duration`, r.duration, 'number'))}
        ${field('宝宝反应', sel(`training.${i}.response`, ['', ...TRAINING_RESPONSES], r.response))}
        ${field('护理员', inp(`training.${i}.nurse`, r.nurse))}
      </div>
       <div class="sign-line">签名：${r.sign?`<img class="sign-img" src="${r.sign}">`:'<span class="muted">未签</span>'}
         <button class="btn btn-mini" data-act="sign-row" data-kind="training" data-i="${i}">选择/手写签名</button></div>
       ${quickBar([
         ['常用类型', `training.${i}.type`, ['视觉训练','玩耍训练','音乐抚触']],
         ['常用时长', `training.${i}.duration`, ['5','10','15']],
         ['常用反应', `training.${i}.response`, ['配合','一般','兴奋']]
       ])}
     </div>`).join('') : '<div class="empty">暂无记录，点击“新增一条”开始</div>';
}

/* ---------- 自行护理 / 查房 ---------- */
function renderFixed() {
  $('#selfList').innerHTML = rec().selfCare.map((r,i) => `
    <div class="row-card"><div class="row-head"><span class="idx">${i+1}</span><b>第 ${i+1} 条</b></div>
      <div class="fields">
        <div class="field"><label>自行护理时间</label>${inp(`selfCare.${i}.time`, r.time, 'time')}</div>
        <div class="field"><label>护理员</label>${inp(`selfCare.${i}.nurse`, r.nurse || '')}</div>
      </div>
      <div class="sign-line">家属签名：${r.familySign?`<img class="sign-img" src="${r.familySign}">`:'<span class="muted">未签</span>'}
        <button class="btn btn-mini" data-act="sign-row" data-kind="selfCare" data-i="${i}" data-sub="familySign">家属签名</button>
        护理签名：${r.nurseSign?`<img class="sign-img" src="${r.nurseSign}">`:'<span class="muted">未签</span>'}
        <button class="btn btn-mini" data-act="sign-row" data-kind="selfCare" data-i="${i}" data-sub="nurseSign">护理签名</button></div>
    </div>`).join('');
  $('#roundList').innerHTML = rec().round.map((r,i) => `
    <div class="row-card"><div class="row-head"><span class="idx">${i+1}</span><b>第 ${i+1} 次查房</b></div>
      <div class="fields"><div class="field"><label>巡视时间</label>${inp(`round.${i}.time`, r.time, 'time')}</div></div>
      <div class="sign-line">签名：${r.sign?`<img class="sign-img" src="${r.sign}">`:'<span class="muted">未签</span>'}
        <button class="btn btn-mini" data-act="sign-row" data-kind="round" data-i="${i}">选择/手写签名</button></div>
    </div>`).join('');
}

/* ---------- 产妇情况 ---------- */
function renderMother() {
  const m = rec().mother;
  $('#motherForm').innerHTML = `
    <div class="row-card">
      <div class="fields">
        <div class="field"><label>恶露观察</label>${sel('mother.lochia', ['正常','异常'], m.lochia)}</div>
        <div class="field wide"><label>异常备注</label>${inp('mother.lochiaNote', m.lochiaNote, 'text', 'wide')}</div>
      </div>
      <div class="sub-block" style="margin-top:10px">
        <b style="font-size:13px">乳腺情况</b>
        ${chk('mother.breast.stasis', m.breast.stasis, '淤积')}
        ${chk('mother.breast.crack', m.breast.crack, '乳头皲裂')}
        ${chk('mother.breast.retract', m.breast.retract, '乳头凹陷')}
      </div>
      <div class="fields" style="margin-top:10px">
        <div class="field"><label>会阴伤口</label>${inp('mother.woundPerineal', m.woundPerineal)}</div>
        <div class="field"><label>腹部伤口</label>${inp('mother.woundAbdominal', m.woundAbdominal)}</div>
      </div>
      <div class="sub-block" style="margin-top:10px">
        <b style="font-size:13px">特色护理</b>
        ${chk('mother.therapy.infrared', m.therapy.infrared, '红外照灯')}
        ${chk('mother.therapy.herbWash', m.therapy.herbWash, '中药洗头')}
        ${chk('mother.therapy.herbBath', m.therapy.herbBath, '中药擦浴')}
        <div class="sign-line">执行签名：${m.therapySign?`<img class="sign-img" src="${m.therapySign}">`:'<span class="muted">未签</span>'}
          <button class="btn btn-mini" data-act="sign-mother">选择/手写签名</button></div>
      </div>
      <div class="form-row" style="margin-top:10px"><label>其他备注</label><textarea rows="3" ${bind('mother.note', m.note)}>${esc(m.note)}</textarea></div>
    </div>`;
}

/* ---------- 汇总 ---------- */
function renderSummary() {
  const r = rec(), f = r.feed, d = r.diaper;
  const num = v => Number(v) || 0;
  const st = [
    ['小便次数', d.filter(x=>x.urine).length],
    ['大便次数', d.filter(x=>x.stool).length],
    ['母乳总量 ml', f.reduce((a,x)=>a+num(x.breastMl),0)],
    ['配方奶总量 ml', f.reduce((a,x)=>a+num(x.formulaMl),0)],
    ['进水总量 ml', f.reduce((a,x)=>a+num(x.waterMl),0)],
    ['喂养次数', f.length],
    ['呕吐次数', f.filter(x=>x.vomit).length],
    ['训练次数', (r.training||[]).length]
  ];
  $('#summaryBox').innerHTML = `<div class="stat-grid">${st.map(([k,v])=>`<div class="stat"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('')}</div>`;
}

function renderAll() {
  renderTopOptions(); renderArchive(); renderDiaper(); renderFeed(); renderTraining(); renderFixed(); renderMother(); renderSummary(); renderNotes(); applyLock();
  $$('#tabs button').forEach(x => x.classList.toggle('active', x.dataset.tab === S.tab));
  $$('.panel').forEach(p => p.classList.toggle('active', p.dataset.panel === S.tab));
}
function applyLock() {
  const dis = !canEdit();
  $$('main .panel:not([data-panel="archive"]) input, main .panel:not([data-panel="archive"]) select, main .panel:not([data-panel="archive"]) textarea, main .panel .qp, main .panel .btn-demo, main .panel [data-act^="add-"], main .panel [data-act^="copy-"]').forEach(el => el.disabled = dis);
  // 笔记独立于当日护理记录锁定，始终可编辑
  $$('[data-panel="notes"] input, [data-panel="notes"] textarea, [data-panel="notes"] button').forEach(el => el.disabled = false);
  $('#lockBtn').textContent = rec().locked ? (canEdit() ? '解锁' : '已锁定') : '锁定';
}

/* ---------- Markdown 笔记（零依赖极简渲染：先转义再解析，防 XSS） ---------- */
function mdInline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}
function mdToHtml(src) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let code = null, listTag = '', items = [];
  const flushList = () => {
    if (listTag) out.push(`<${listTag}>${items.join('')}</${listTag}>`);
    listTag = ''; items = [];
  };
  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      if (code !== null) { out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`); code = null; }
      else { flushList(); code = []; }
      continue;
    }
    if (code !== null) { code.push(line); continue; }
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      const tag = ul ? 'ul' : 'ol';
      if (listTag !== tag) { flushList(); listTag = tag; }
      items.push(`<li>${mdInline((ul || ol)[1])}</li>`);
      continue;
    }
    flushList();
    if (!line.trim()) continue;
    if (/^(---+|\*\*\*+)\s*$/.test(line.trim())) { out.push('<hr>'); continue; }
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) { out.push(`<h${h[1].length}>${mdInline(h[2])}</h${h[1].length}>`); continue; }
    const q = line.match(/^>\s?(.*)$/);
    if (q) { out.push(`<blockquote>${mdInline(q[1])}</blockquote>`); continue; }
    out.push(`<p>${mdInline(line)}</p>`);
  }
  if (code !== null) out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
  flushList();
  return out.join('') || '<p class="muted">还没有内容，在上方输入 Markdown…</p>';
}
function currentNote() { return DB.notes.find(x => x.id === S.noteId) || DB.notes[0] || null; }
function renderNoteList() {
  const n = currentNote();
  if (n) S.noteId = n.id;
  $('#noteList').innerHTML = DB.notes.length
    ? DB.notes.map(x => `<button type="button" class="note-item ${x.id === S.noteId ? 'active' : ''}" data-act="pick-note" data-id="${esc(x.id)}"><div class="t">${esc(x.title || '未命名笔记')}</div><div class="d">${esc(x.updatedAt || '')}</div></button>`).join('')
    : '<div class="muted">暂无笔记，点「新建笔记」开始记录。</div>';
}
function renderNotes() {
  const n = currentNote();
  renderNoteList();
  $('#noteWork').innerHTML = n ? `
    <input id="noteTitle" class="note-title" type="text" data-note-field="title" placeholder="笔记标题" value="${esc(n.title)}">
    <textarea id="noteMd" class="note-md" data-note-field="md" placeholder="# 标题&#10;&#10;用 Markdown 写点什么…">${esc(n.md)}</textarea>
    <div><button type="button" class="btn btn-voice" data-act="voice-note">🎙 语音写入正文</button></div>
    <div class="hint">预览（Markdown 渲染）</div>
    <div id="notePreview" class="md-body">${mdToHtml(n.md)}</div>` : '';
}
function handleNoteAction(b) {
  const act = b.dataset.act;
  if (act === 'add-note') {
    const n = { id: uid(), title: '', md: '', updatedAt: nowStamp() };
    DB.notes.unshift(n); S.noteId = n.id; save(); renderNotes();
    const t = $('#noteTitle'); if (t) t.focus();
  } else if (act === 'del-note') {
    const n = currentNote();
    if (!n) return toast('没有可删除的笔记');
    if (!confirm('确定删除笔记「' + (n.title || '未命名笔记') + '」吗？')) return;
    DB.notes = DB.notes.filter(x => x.id !== n.id);
    S.noteId = DB.notes.length ? DB.notes[0].id : null;
    save(); renderNotes();
  } else if (act === 'pick-note') {
    S.noteId = b.dataset.id; renderNotes();
  } else if (act === 'export-note') {
    const n = currentNote();
    if (!n) return toast('没有可下载的笔记');
    const name = (n.title || '未命名笔记').replace(/[\\/:*?"<>|]/g, '_') + '.md';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([n.md], { type: 'text/markdown;charset=utf-8' }));
    a.download = name; a.click(); URL.revokeObjectURL(a.href);
  }
}

/* ---------- 事件 ---------- */
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.noteField !== undefined) {
    const n = currentNote();
    if (n) {
      n[el.dataset.noteField] = el.value;
      n.updatedAt = nowStamp();
      save();
      if (el.dataset.noteField === 'title') renderNoteList();
      else { const p = $('#notePreview'); if (p) p.innerHTML = mdToHtml(n.md); }
    }
    return;
  }
  if (el.dataset.path !== undefined) {
    if (el.type === 'checkbox') setPath(rec(), el.dataset.path, el.checked);
    else setPath(rec(), el.dataset.path, el.value);
    save();
    if (el.dataset.path.startsWith('feed') || el.dataset.path.startsWith('diaper') || el.dataset.path.startsWith('training')) renderSummary();
  }
  if (el.dataset.entity) {
    const arr = DB[el.dataset.entity], o = arr.find(x => x.id === el.dataset.id);
    if (o) { o[el.dataset.field] = el.value; save(); if (el.dataset.entity==='babies'||el.dataset.entity==='mothers') renderTopOptions(); }
  }
});
document.addEventListener('focusin', e => {
  const el = e.target;
  if ((el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type === 'text')) &&
      (el.dataset.path !== undefined || el.dataset.noteField !== undefined || el.dataset.entity !== undefined)) {
    S.lastInput = el; // 供顶栏「语音输入」插入当前光标所在文本框
  }
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.path && el.type === 'checkbox' && el.dataset.path.includes('.stool')) {
    const i = el.dataset.path.split('.')[1];
    const block = $(`[data-stool="${i}"]`);
    if (block) block.classList.toggle('off', !el.checked);
  }
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  if (b.dataset.act === 'voice-note') { recordVoice(pickVoiceTarget('note')); return; }
  if (['add-note','del-note','pick-note','export-note'].includes(b.dataset.act)) return handleNoteAction(b);
  const act = b.dataset.act, r = rec(), s = currentStaff();
  if (!canEdit() && !['stamp'].includes(act)) return toast('记录已锁定，仅主管可修改');
  switch (act) {
    case 'quick-pick':
      setPath(r, b.dataset.path, b.dataset.val); save(); renderAll(); toast('已带入：' + b.dataset.val); break;
    case 'add-diaper':
      r.diaper.push({ time:nowTime(), urine:true, stool:false, color:'黄', smell:'无味', shape:'糊状', curd:'无', nurse:s?.name||'', sign:'' });
      save(); renderDiaper(); break;
    case 'copy-diaper': {
      const last = r.diaper[r.diaper.length-1];
      if (!last) return toast('没有可复制的记录');
      r.diaper.push({ ...last, time:nowTime(), sign:'' }); save(); renderDiaper(); break;
    }
    case 'del-diaper': if (confirm('确定删除本次换尿片记录吗？')) { r.diaper.splice(+b.dataset.i,1); save(); renderDiaper(); } break;
    case 'demo-diaper':
      r.diaper.push({ time:nowTime(), urine:true, stool:true, color:'黄', smell:'无味', shape:'糊状', curd:'无', nurse:s?.name||'', sign:'' });
      save(); renderDiaper(); renderSummary(); toast('已填入一条示例，可修改或删除'); break;
    case 'add-feed':
      r.feed.push({ time:nowTime(), breastMl:'', breastNote:'', formulaMl:'', waterTime:'', waterMl:'', vomit:false, vomitNote:'', nurse:s?.name||'', sign:'' });
      save(); renderFeed(); break;
    case 'copy-feed': {
      const last = r.feed[r.feed.length-1];
      if (!last) return toast('没有可复制的记录');
      r.feed.push({ ...last, time:nowTime(), sign:'' }); save(); renderFeed(); break;
    }
    case 'del-feed': if (confirm('确定删除本次喂养记录吗？')) { r.feed.splice(+b.dataset.i,1); save(); renderFeed(); renderSummary(); } break;
    case 'demo-feed':
      r.feed.push({ time:nowTime(), breastMl:'90', breastNote:'亲喂10分钟', formulaMl:'', waterTime:'', waterMl:'', vomit:false, vomitNote:'', nurse:s?.name||'', sign:'' });
      save(); renderFeed(); renderSummary(); toast('已填入一条示例，可修改或删除'); break;
    case 'add-training':
      r.training.push({ time:nowTime(), type:'视觉训练', content:'', duration:'', response:'配合', nurse:s?.name||'', sign:'' });
      save(); renderTraining(); renderSummary(); break;
    case 'copy-training': {
      const last = r.training[r.training.length-1];
      if (!last) return toast('没有可复制的记录');
      r.training.push({ ...last, time:nowTime(), sign:'' }); save(); renderTraining(); renderSummary(); break;
    }
    case 'del-training': if (confirm('确定删除本次训练记录吗？')) { r.training.splice(+b.dataset.i,1); save(); renderTraining(); renderSummary(); } break;
    case 'demo-training':
      r.training.push({ time:nowTime(), type:'视觉训练', content:'红球追视 5 分钟', duration:'5', response:'配合', nurse:s?.name||'', sign:'' });
      save(); renderTraining(); renderSummary(); toast('已填入一条示例，可修改或删除'); break;
    case 'sign-row': pickSign(dataURL => {
      const kind = b.dataset.kind, i = +b.dataset.i, sub = b.dataset.sub;
      if (sub) r[kind][i][sub] = dataURL; else r[kind][i].sign = dataURL;
      save(); kind==='diaper'?renderDiaper():kind==='feed'?renderFeed():kind==='training'?renderTraining():renderFixed();
    }); break;
    case 'sign-mother': pickSign(d => { r.mother.therapySign = d; save(); renderMother(); }); break;
    case 'mother-normal':
      r.mother.lochia='正常'; r.mother.lochiaNote='';
      r.mother.breast={stasis:false,crack:false,retract:false};
      r.mother.woundPerineal='正常'; r.mother.woundAbdominal='正常'; save(); renderMother(); toast('已按无异常填写'); break;
    case 'add-mother': DB.mothers.push({id:uid(),name:'新产妇',room:'',bed:'',delivery:'顺产',checkin:today(),notes:''}); save(); renderArchive(); break;
    case 'add-baby': DB.babies.push({id:uid(),name:'新宝宝',sex:'男',birthday:today(),motherId:DB.mothers[0]?.id||'',notes:''}); save(); renderArchive(); renderTopOptions(); break;
    case 'add-staff': DB.staff.push({id:uid(),name:'新护理员',role:'护士',code:'',sign:''}); save(); renderArchive(); renderTopOptions(); break;
    case 'del-mother': if(confirm('删除该产妇？')){DB.mothers=DB.mothers.filter(x=>x.id!==b.dataset.id);save();renderArchive();renderTopOptions();} break;
    case 'del-baby': if(confirm('删除该宝宝？')){DB.babies=DB.babies.filter(x=>x.id!==b.dataset.id);save();renderArchive();renderTopOptions();} break;
    case 'del-staff': if(confirm('删除该护理员？')){DB.staff=DB.staff.filter(x=>x.id!==b.dataset.id);save();renderArchive();renderTopOptions();} break;
    case 'sign-staff': openSign(d => { const st=DB.staff.find(x=>x.id===b.dataset.id); if(st){st.sign=d;save();renderArchive();} }); break;
    case 'stamp': toast('打印时自动带出档案信息'); break;
  }
});

/* ---------- 手写签名弹窗 ---------- */
// 从档案选择签名：优先复用已采集的签名，不用每次手写
function pickSign(done) {
  const signed = DB.staff.filter(s => s.sign);
  const opts = signed.length
    ? signed.map(s => `<button type="button" class="sign-option" data-act="pick-sign" data-id="${s.id}">
         <img class="sign-img" src="${s.sign}" alt="签名"><span>${esc(s.name)}（${esc(s.role||'')}）</span></button>`).join('')
    : '<div class="muted" style="padding:8px">档案里还没有已采集的签名，请到「档案管理」先采集，或用下方手写。</div>';
  $('#modalRoot').innerHTML = `
    <div class="modal-mask"><div class="modal">
      <h3>选择签名</h3>
      <div class="sign-options">${opts}</div>
      <div class="sign-divider">— 或从档案重新手写 —</div>
      <div class="modal-actions">
        <button class="btn" id="pickCancel">取消</button>
        <button class="btn btn-primary" id="pickWrite">手写新签名</button>
      </div>
    </div></div>`;
  $('#pickCancel').onclick = () => $('#modalRoot').innerHTML = '';
  $('#pickWrite').onclick = () => openSign(done);
  // 档案签名点击：直接带入
  $('#modalRoot').addEventListener('click', e => {
    const b = e.target.closest('[data-act="pick-sign"]'); if (!b) return;
    const st = DB.staff.find(x => x.id === b.dataset.id);
    $('#modalRoot').innerHTML = '';
    if (st && st.sign) { done(st.sign); toast('已带入「' + st.name + '」的签名'); }
  });
}
function openSign(done) {
  $('#modalRoot').innerHTML = `
    <div class="modal-mask"><div class="modal">
      <h3>手写签名</h3><div class="canvas-wrap"><canvas id="signCanvas"></canvas></div>
      <div class="modal-actions">
        <button class="btn" id="signClear">清除</button>
        <button class="btn" id="signCancel">取消</button>
        <button class="btn btn-primary" id="signOk">确认签名</button>
      </div></div></div>`;
  const cv = $('#signCanvas'), rect = cv.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cv.width = rect.width * dpr; cv.height = 160 * dpr;
  const ctx = cv.getContext('2d'); ctx.scale(dpr,dpr); ctx.lineWidth=3; ctx.strokeStyle='#1f2937'; ctx.lineJoin='round'; ctx.lineCap='round';
  let drawing=false;
  const pos = e => { const r=cv.getBoundingClientRect(); return {x:(e.touches?e.touches[0].clientX:e.clientX)-r.left, y:(e.touches?e.touches[0].clientY:e.clientY)-r.top}; };
  const start = e => { e.preventDefault(); drawing=true; const p=pos(e); ctx.beginPath(); ctx.moveTo(p.x,p.y); };
  const move = e => { if(!drawing)return; e.preventDefault(); const p=pos(e); ctx.lineTo(p.x,p.y); ctx.stroke(); };
  const end = () => { drawing=false; };
  cv.addEventListener('mousedown',start); cv.addEventListener('mousemove',move); window.addEventListener('mouseup',end);
  cv.addEventListener('touchstart',start,{passive:false}); cv.addEventListener('touchmove',move,{passive:false}); window.addEventListener('touchend',end);
  $('#signClear').onclick = () => ctx.clearRect(0,0,cv.width,cv.height);
  $('#signCancel').onclick = () => $('#modalRoot').innerHTML='';
  $('#signOk').onclick = () => {
    const d = cv.toDataURL('image/png'); $('#modalRoot').innerHTML=''; done(d); toast('签名已保存');
  };
}

/* ---------- A4 打印 ---------- */
function buildPrint() {
  const r = rec(), b = currentBaby(), m = DB.mothers.find(x=>x.id===b?.motherId);
  const date = $('#dateInput').value;
  const cell = v => esc(v ?? '');
  const diaperRows = Array.from({length:10},(_,i)=>{
    const x=r.diaper[i];
    return `<tr><td>${x?cell(x.time):''}</td><td>${x?.urine?'√':''}</td><td>${x?.stool?'√':''}</td><td>${x?cell(x.color):''}</td><td>${x?cell(x.smell):''}</td><td>${x?cell(x.shape):''}</td><td>${x?cell(x.curd):''}</td><td>${x?.sign?`<img src="${x.sign}" class="ps">`:''}</td></tr>`;
  }).join('');
  const feedRows = Array.from({length:10},(_,i)=>{
    const x=r.feed[i];
    return `<tr><td>${x?cell(x.time):''}</td><td>${x?cell(x.breastMl):''}</td><td>${x?cell(x.breastNote):''}</td><td>${x?cell(x.formulaMl):''}</td><td>${x?cell(x.waterTime):''}</td><td>${x?cell(x.waterMl):''}</td><td>${x?.vomit?'√':''}</td><td>${x?.sign?`<img src="${x.sign}" class="ps">`:''}</td></tr>`;
  }).join('');
  const trainingRows = Array.from({length:10},(_,i)=>{
    const x=r.training[i];
    return `<tr><td>${x?cell(x.time):''}</td><td>${x?cell(x.type):''}</td><td>${x?cell(x.content):''}</td><td>${x?cell(x.duration):''}</td><td>${x?cell(x.response):''}</td><td>${x?.sign?`<img src="${x.sign}" class="ps">`:''}</td></tr>`;
  }).join('');
  const selfRows = r.selfCare.map(x=>`<tr><td>${cell(x.time)}</td><td>${x.familySign?`<img src="${x.familySign}" class="ps">`:''}</td><td>${x.nurseSign?`<img src="${x.nurseSign}" class="ps">`:''}</td></tr>`).join('');
  const roundRows = r.round.map(x=>`<tr><td>${cell(x.time)}</td><td>${x.sign?`<img src="${x.sign}" class="ps">`:''}</td></tr>`).join('');
  const mo=r.mother;
  $('#printRoot').innerHTML = `
    <style>
      .pwrap{font-family:"Microsoft YaHei","SimSun",sans-serif;color:#000}
      .pwrap h1{text-align:center;font-size:18px;margin:0 0 6px}
      .pwrap .meta{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:12px;margin-bottom:8px;border-bottom:1px solid #000;padding-bottom:6px}
      .pwrap h2{font-size:14px;margin:12px 0 4px}
      .pwrap table{width:100%;border-collapse:collapse;font-size:11px;table-layout:fixed}
      .pwrap th,.pwrap td{border:1px solid #000;padding:4px 3px;text-align:center;height:24px;word-break:break-all}
      .pwrap th{background:#f2f2f2}
      .pwrap .l{text-align:left}
      .pwrap .ps{max-height:22px;max-width:80px;vertical-align:middle}
      .pwrap .signrow{margin-top:10px;font-size:12px}
      .pwrap .box{border:1px solid #000;padding:6px;min-height:40px;font-size:12px}
    </style>
    <div class="pwrap">
      <h1>每日宝宝换尿片 / 喂养 / 训练及产妇情况记录单</h1>
      <div class="meta">
        <span>宝宝：<b>${cell(b?.name)}</b></span><span>性别：${cell(b?.sex)}</span>
        <span>出生：${cell(b?.birthday)}</span><span>产妇：<b>${cell(m?.name)}</b></span>
        <span>房/床：${cell(m?.room)}-${cell(m?.bed)}</span><span>日期：<b>${cell(date)}</b></span>
        <span>分娩方式：${cell(m?.delivery)}</span>
      </div>
      <h2>一、每日宝宝换尿片情况</h2>
      <table><thead><tr><th style="width:10%">时间</th><th style="width:8%">小便</th><th style="width:8%">大便</th><th style="width:12%">色</th><th style="width:12%">味</th><th style="width:14%">形</th><th style="width:10%">奶瓣</th><th style="width:26%">护理员签名</th></tr></thead><tbody>${diaperRows}</tbody></table>
      <h2>二、每日宝宝喂养情况</h2>
      <table><thead><tr><th style="width:9%">时间</th><th style="width:10%">母乳ml</th><th style="width:14%">亲喂/备注</th><th style="width:10%">配方奶ml</th><th style="width:10%">进水时间</th><th style="width:10%">进水ml</th><th style="width:8%">呕吐</th><th style="width:29%">护理员签名</th></tr></thead><tbody>${feedRows}</tbody></table>
      <h2>三、每日宝宝训练记录（视觉/玩耍等）</h2>
      <table><thead><tr><th style="width:10%">时间</th><th style="width:14%">训练类型</th><th style="width:28%">具体内容</th><th style="width:10%">时长(分)</th><th style="width:12%">宝宝反应</th><th style="width:26%">护理员签名</th></tr></thead><tbody>${trainingRows}</tbody></table>
      <h2>四、客人要求不托管婴儿自行护理记录</h2>
      <table><thead><tr><th style="width:20%">自行护理时间</th><th style="width:40%">家属签名</th><th style="width:40%">护理人员签名</th></tr></thead><tbody>${selfRows}</tbody></table>
      <h2>五、护理查房时间</h2>
      <table><thead><tr><th style="width:30%">巡视时间</th><th style="width:70%">签名</th></tr></thead><tbody>${roundRows}</tbody></table>
      <h2>六、产妇每日情况记录</h2>
      <div class="box">恶露：${cell(mo.lochia)}${mo.lochia==='异常'?'（'+cell(mo.lochiaNote)+'）':''}　
        乳腺：${mo.breast.stasis?'淤积 ':''}${mo.breast.crack?'乳头皲裂 ':''}${mo.breast.retract?'乳头凹陷 ':''}${!mo.breast.stasis&&!mo.breast.crack&&!mo.breast.retract?'无异常':''}<br>
        会阴伤口：${cell(mo.woundPerineal)}　腹部伤口：${cell(mo.woundAbdominal)}<br>
        特色护理：${mo.therapy.infrared?'红外照灯 ':''}${mo.therapy.herbWash?'中药洗头 ':''}${mo.therapy.herbBath?'中药擦浴 ':''}　执行签名：${mo.therapySign?`<img src="${mo.therapySign}" class="ps">`:''}<br>
        其他：${cell(mo.note)}</div>
      <div class="signrow">护理员签名：_______________　护士长/主管：_______________　家属确认：_______________</div>
    </div>`;
  window.print();
}

(async () => {
  await boot();
  initTop();
  renderAll();
})();

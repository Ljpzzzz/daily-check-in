/* 福田妇幼医生排班查询：纯前端、零依赖、双击离线可用 */
(function () {
  'use strict';
  const DATA = window.DOCTOR_DATA || { doctors: [], notice: '' };
  const DOCTORS = Array.isArray(DATA.doctors) ? DATA.doctors : [];
  const DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const SLOTS = [['am', '上午'], ['pm', '下午'], ['night', '夜诊']];
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const params = new URLSearchParams(location.search || '');
  const state = { kw: params.get('kw') || '', dept: params.get('dept') || '', onlySched: params.get('sched') === '1', elder: localStorage.getItem('doctor_elder') === '1' };

  function syncElder() {
    document.body.classList.toggle('elder', state.elder);
    $('elderBtn').textContent = state.elder ? '标准字号' : '大字模式';
  }

  function fillDepts() {
    const set = new Set(DOCTORS.map(d => d.dept).filter(Boolean));
    $('dept').innerHTML = '<option value="">全部科室</option>' + [...set].sort((a, b) => a.localeCompare(b, 'zh')).map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
  }

  function hasSchedule(s) {
    if (!s) return false;
    return SLOTS.some(([k]) => Array.isArray(s[k]) && s[k].some(Boolean));
  }

  function matchKw(d, words) {
    if (!words.length) return true;
    const hay = [d.name, d.dept, d.title, d.education, d.specialty, d.intro, d.place, d.achievement,
      ...SLOTS.flatMap(([k]) => Array.isArray(d.schedule && d.schedule[k]) ? d.schedule[k] : [])].join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  }

  function schedHtml(d) {
    const s = d.schedule || {};
    if (!hasSchedule(s)) return '<p class="none">官网未公布该医生出诊安排，请以健康160实时号源为准。</p>';
    const head = '<tr><th>时段</th>' + DAYS.map(x => `<th>${x}</th>`).join('') + '</tr>';
    const body = SLOTS.map(([k, label]) => {
      const cells = DAYS.map((_, i) => {
        const v = Array.isArray(s[k]) ? (s[k][i] || '') : '';
        return v ? `<td class="has">${esc(v)}</td>` : '<td>—</td>';
      }).join('');
      return `<tr><td class="slot">${label}</td>${cells}</tr>`;
    }).join('');
    return `<table>${head}${body}</table>`;
  }

  function cardHtml(d) {
    const photo = d.photo ? `<img class="photo" src="${esc(d.photo)}" alt="${esc(d.name)}" loading="lazy">` : '';
    const links = [];
    if (d.bookUrl) links.push(`<a class="primary" href="${esc(d.bookUrl)}" target="_blank" rel="noopener">健康160预约</a>`);
    links.push(`<a class="${d.bookUrl ? 'secondary' : 'primary'}" href="${esc(d.detailUrl)}" target="_blank" rel="noopener">官网详情</a>`);
    const extra = [
      ['擅长', d.specialty], ['简介', d.intro], ['出诊地点', d.place], ['学术成就', d.achievement]
    ].filter(([, v]) => v).map(([k, v]) => `<p class="detail-text"><strong>${k}：</strong>${esc(v)}</p>`).join('');
    const tags = [];
    if (d.hasSchedule) tags.push('<span class="tag ok">官网公布出诊安排</span>');
    if (d.education) tags.push(`<span class="tag">${esc(d.education)}</span>`);
    return `<article class="card">
      <div class="card-head">
        ${photo}
        <div class="head-main">
          <h2 class="name">${esc(d.name)}</h2>
          <div class="meta"><span>${esc(d.dept || '未分类')}</span><span>${esc(d.title || '')}</span></div>
          ${tags.length ? `<div class="tags">${tags.join('')}</div>` : ''}
        </div>
        <div class="links">${links.join('')}</div>
      </div>
      <div class="sched"><p class="sched-title">出诊安排（周一 ~ 周日）</p>${schedHtml(d)}</div>
      ${extra ? `<details><summary>展开擅长 / 简介等详细资料</summary>${extra}</details>` : ''}
    </article>`;
  }

  function render() {
    const words = state.kw.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = DOCTORS.filter(d =>
      (!state.dept || d.dept === state.dept) &&
      (!state.onlySched || d.hasSchedule) &&
      matchKw(d, words)
    ).sort((a, b) => (b.hasSchedule - a.hasSchedule) || String(a.dept).localeCompare(String(b.dept), 'zh') || String(a.name).localeCompare(String(b.name), 'zh'));
    $('stat').textContent = `共 ${DOCTORS.length} 位医生 · 覆盖 ${new Set(DOCTORS.map(d => d.dept).filter(Boolean)).size} 个科室 · 官网公布排班 ${DOCTORS.filter(d => d.hasSchedule).length} 位 · 当前显示 ${list.length} 位 · 快照日期 ${DATA.builtAt || DATA.fetchedAt || ''}`;
    $('list').innerHTML = list.length ? list.map(cardHtml).join('') : '<div class="empty">没有符合条件的医生，请换个关键词或取消筛选。</div>';
  }

  $('kw').addEventListener('input', e => { state.kw = e.target.value; render(); });
  $('dept').addEventListener('change', e => { state.dept = e.target.value; render(); });
  $('onlySched').addEventListener('change', e => { state.onlySched = e.target.checked; render(); });
  $('elderBtn').addEventListener('click', () => { state.elder = !state.elder; localStorage.setItem('doctor_elder', state.elder ? '1' : '0'); syncElder(); });
  $('printBtn').addEventListener('click', () => window.print());
  window.addEventListener('beforeprint', () => document.querySelectorAll('details').forEach(d => { d.dataset.wasOpen = d.open ? '1' : ''; d.open = true; }));
  window.addEventListener('afterprint', () => document.querySelectorAll('details').forEach(d => { d.open = d.dataset.wasOpen === '1'; }));

  syncElder();
  fillDepts();
  $('kw').value = state.kw;
  $('dept').value = state.dept;
  $('onlySched').checked = state.onlySched;
  render();
})();

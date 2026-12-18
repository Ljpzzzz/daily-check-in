'use strict';

/**
 * 存储抽象层（扩展点 2）
 * ------------------------------------------------------------------
 * 定义统一接口 load() / save(snapshot)：
 *   - CsvStore：当前实现，用 CSV 文件持久化。
 *   - 将来接数据库：新建 SqlStore 实现同样两个方法，在 index.js 里换一行即可。
 * 上层（路由 / schema）完全不感知底层是 CSV 还是 MySQL。
 */

const fs = require('fs');
const path = require('path');
const { TABLES, toSnapshot, fromSnapshot } = require('./schema');

// ---- 极简 CSV 编解码：支持逗号、引号、换行（RFC4180） ----
function csvEscape(value) {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvEncode(rows, fields) {
  const lines = [fields.join(',')];
  for (const row of rows) {
    lines.push(fields.map(f => csvEscape(row[f] ?? '')).join(','));
  }
  return '\ufeff' + lines.join('\r\n'); // BOM 保证 Excel 中文不乱码
}

function csvParse(text) {
  const s = text.replace(/^\ufeff/, '');
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else {
      if (c === '"') inQuotes = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\r') { /* skip */ }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else field += c;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }

  const [head, ...body] = rows;
  if (!head) return [];
  return body.filter(r => r.some(c => c !== '')).map(cells => {
    const o = {};
    head.forEach((h, i) => { o[h] = cells[i] ?? ''; });
    return o;
  });
}

class CsvStore {
  constructor(dataDir) {
    this.dir = dataDir;
    fs.mkdirSync(this.dir, { recursive: true });
  }

  fileFor(table) { return path.join(this.dir, `${table}.csv`); }

  load() {
    const tables = {};
    for (const [name, def] of Object.entries(TABLES)) {
      const file = this.fileFor(name);
      let rows = [];
      if (fs.existsSync(file)) {
        rows = csvParse(fs.readFileSync(file, 'utf8'));
        // 兼容旧文件缺列：补齐空值
        rows = rows.map(r => {
          const o = {};
          def.fields.forEach(f => { o[f] = r[f] ?? ''; });
          return o;
        });
      }
      tables[name] = rows;
    }
    return toSnapshot(tables);
  }

  save(snapshot) {
    const tables = fromSnapshot(snapshot);
    for (const [name, def] of Object.entries(TABLES)) {
      const content = csvEncode(tables[name] || [], def.fields);
      fs.writeFileSync(this.fileFor(name), content, 'utf8');
    }
  }
}

// 将来扩展示例（保留接口契约，方便直接照抄）：
// class SqlStore {
//   constructor(pool) { this.pool = pool; }
//   async load() { /* SELECT ... -> toSnapshot(...) */ }
//   async save(snap) { const t = fromSnapshot(snap); /* INSERT ... ON DUPLICATE KEY */ }
// }

module.exports = { CsvStore, csvEncode, csvParse };

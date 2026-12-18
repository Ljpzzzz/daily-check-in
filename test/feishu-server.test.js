'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('未配置飞书时保存成功、status 返回 enabled:false', async () => {
  const proc = spawn(process.execPath, ['server/index.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env, PORT: '0', FEISHU_APP_ID: '', FEISHU_APP_SECRET: '',
      DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'care-data-'))
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    const port = await new Promise((resolve, reject) => {
      let buf = '';
      let t;
      proc.stdout.on('data', d => { buf += d; const m = buf.match(/localhost:(\d+)/); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
      proc.on('exit', c => reject(new Error('exit ' + c)));
      t = setTimeout(() => reject(new Error('timeout ' + buf)), 5000);
    });
    const base = `http://127.0.0.1:${port}`;
    const st = await (await fetch(base + '/api/feishu/status')).json();
    assert.equal(st.enabled, false);
    const saved = await (await fetch(base + '/api/state', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mothers: [], babies: [], staff: [], records: {} }) })).json();
    assert.equal(saved.ok, true);
    const synced = await (await fetch(base + '/api/feishu/sync', { method: 'POST' })).json();
    assert.equal(synced.skipped, true);
  } finally {
    proc.kill();
  }
});

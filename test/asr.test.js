'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createAsr, loadConfig, buildArgs, cleanText } = require('../server/asr');

const wav = (text = 'HELLO') => {
  const body = Buffer.from(text, 'ascii');
  const buf = Buffer.alloc(44 + body.length);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + body.length, 4);
  buf.write('WAVEfmt ', 8); buf.write('data', 36); buf.writeUInt32LE(body.length, 40);
  body.copy(buf, 44);
  return buf;
};

test('loadConfig 环境变量优先，args 支持 JSON 数组', () => {
  const cfg = loadConfig({
    env: { ASR_ENGINE: '/bin/asr', ASR_MODEL: '/bin/model', ASR_ARGS: '["--audio","<audio>","<model>","<hotwords>"]', ASR_TIMEOUT_MS: '12000' },
    configPath: path.join(os.tmpdir(), 'no-such-asr.json')
  });
  assert.equal(cfg.engine, '/bin/asr');
  assert.equal(cfg.model, '/bin/model');
  assert.deepEqual(cfg.args, ['--audio', '<audio>', '<model>', '<hotwords>']);
  assert.equal(cfg.timeoutMs, 12000);
});

test('buildArgs 替换占位符，cleanText 去掉时间戳行', () => {
  const args = buildArgs({ args: ['--model', '<model>', '<audio>', '<hotwords>'], model: 'm.bin', tokens: '', hotwords: '尿片,喂养' }, 'a.wav');
  assert.deepEqual(args, ['--model', 'm.bin', 'a.wav', '尿片,喂养']);
  assert.equal(cleanText('[00:00:00.000 --> 00:00:02.000] 宝宝喝奶 60 毫升\n[00:00:03.000 --> 00:00:04.000] 换尿片'), '宝宝喝奶 60 毫升\n换尿片');
});

test('未配置引擎或模型时 status.enabled 为 false 且不能转写', async () => {
  const asr = createAsr({ env: {}, configPath: path.join(os.tmpdir(), 'no-such-asr.json'), runner: async () => '不应调用' });
  assert.equal(asr.enabled, false);
  assert.equal(asr.status().enabled, false);
  await assert.rejects(() => asr.transcribe(wav()), /未启用/);
});

test('假引擎转写：写临时 WAV、替换参数、清理临时文件、返回中文', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'care-asr-'));
  const engine = path.join(tmpDir, 'fake-engine');
  const model = path.join(tmpDir, 'fake-model');
  fs.writeFileSync(engine, 'x'); fs.writeFileSync(model, 'x');
  let seen = null;
  try {
    const asr = createAsr({
      env: { ASR_ENGINE: engine, ASR_MODEL: model, ASR_ARGS: '["<model>","<audio>"]' },
      configPath: path.join(tmpDir, 'none.json'),
      runner: async (_engine, args, timeout) => {
        const audio = args[1];
        seen = { _engine, args, timeout, exists: fs.existsSync(audio), head: fs.readFileSync(audio).toString('ascii', 0, 4) };
        return '[00:00:00.000 --> 00:00:01.000] 宝宝喝奶 90 毫升\n';
      }
    });
    assert.equal(asr.enabled, true);
    const text = await asr.transcribe(wav());
    assert.equal(text, '宝宝喝奶 90 毫升');
    assert.equal(seen._engine, engine);
    assert.equal(seen.args[0], model);
    assert.equal(seen.exists, true);
    assert.equal(seen.head, 'RIFF');
    assert.equal(fs.readdirSync(tmpDir).filter(f => f.startsWith('care-asr-') && f.endsWith('.wav')).length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('拒绝非 WAV 与空音频', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'care-asr-'));
  const engine = path.join(tmpDir, 'fake-engine'), model = path.join(tmpDir, 'fake-model');
  fs.writeFileSync(engine, 'x'); fs.writeFileSync(model, 'x');
  try {
    const asr = createAsr({
      env: { ASR_ENGINE: engine, ASR_MODEL: model },
      configPath: path.join(tmpDir, 'none.json'),
      runner: async () => { throw new Error('不应调用'); }
    });
    await assert.rejects(() => asr.transcribe(Buffer.from('not a wav at all, long enough to pass minimum wav header length check')), /仅支持 WAV/);
    await assert.rejects(() => asr.transcribe(Buffer.alloc(20)), /音频为空/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HTTP 集成：未配置时 status.enabled:false，转写返回 503', async () => {
  const proc = spawn(process.execPath, ['server/index.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, PORT: '0', ASR_ENGINE: '', ASR_MODEL: '', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'care-asr-srv-')) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    const port = await new Promise((resolve, reject) => {
      let buf = '', t;
      proc.stdout.on('data', d => { buf += d; const m = buf.match(/localhost:(\d+)/); if (m) { clearTimeout(t); resolve(Number(m[1])); } });
      proc.on('exit', c => reject(new Error('exit ' + c)));
      t = setTimeout(() => reject(new Error('timeout ' + buf)), 5000);
    });
    const base = `http://127.0.0.1:${port}`;
    const st = await (await fetch(base + '/api/asr/status')).json();
    assert.equal(st.enabled, false);
    const res = await fetch(base + '/api/asr/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav() });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).ok, false);
  } finally {
    proc.kill();
  }
});

'use strict';

/**
 * 后端入口（扩展点 3）：零依赖 HTTP 服务
 * ------------------------------------------------------------------
 * - GET  /api/state         读取全量快照（从 CSV）
 * - POST /api/state         保存全量快照（写入 CSV）
 * - GET  /api/health        健康检查
 * - GET  /api/asr/status    离线语音识别是否启用
 * - POST /api/asr/transcribe 离线转写 16kHz 单声道 WAV（可选旁路）
 * - 静态文件：frontend/ 下的 index.html / styles.css / app.js
 *
 * 启动： node server/index.js   （默认端口 8787，可用 PORT 环境变量覆盖）
 * 将来换数据库：把下方 store 换成 SqlStore 实例即可，路由代码不用动。
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { CsvStore } = require('./store');
const { createFeishu } = require('./feishu');
const { createNotifier } = require('./notify');
const { createAsr } = require('./asr');

const PORT = Number(process.env.PORT || 8787);
const ROOT = path.resolve(__dirname, '..');
const FRONTEND_DIR = path.resolve(ROOT, 'frontend');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));

// === 唯一需要替换的一行（CSV -> 数据库） ===
const store = new CsvStore(DATA_DIR);
const notifier = createNotifier();
const feishu = createFeishu({ statePath: path.join(DATA_DIR, 'feishu.json'), notifier });
const asr = createAsr();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}
function json(res, code, obj) { send(res, code, JSON.stringify(obj)); }

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => {
      raw += c;
      if (raw.length > 20 * 1024 * 1024) { reject(new Error('body too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch (e) { reject(new Error('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

// 读取二进制音频（WAV），限制大小，避免撑爆内存
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('音频超过大小限制')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// 简易串行队列：避免并发写 CSV 造成交错（扩展点：数据库事务替代）
let writeChain = Promise.resolve();
function serial(fn) {
  const result = writeChain.then(fn, fn);
  writeChain = result.catch(() => {});
  return result;
}

const handler = async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = url.pathname;

  try {
    if (p === '/api/health') return json(res, 200, { ok: true, store: 'csv', time: new Date().toISOString() });

    if (p === '/api/state' && req.method === 'GET') {
      return json(res, 200, store.load());
    }
    if (p === '/api/state' && req.method === 'POST') {
      const body = await readBody(req);
      await serial(() => store.save(body));
      json(res, 200, { ok: true });
      try { feishu.trigger(body); } catch (e) { console.error('飞书同步触发失败:', e.message); }
      return;
    }
    if (p === '/api/feishu/status' && req.method === 'GET') {
      return json(res, 200, feishu.status());
    }
    if (p === '/api/feishu/sync' && req.method === 'POST') {
      return json(res, 200, await feishu.sync(store.load()));
    }
    if (p === '/api/asr/status' && req.method === 'GET') {
      return json(res, 200, asr.status());
    }
    if (p === '/api/asr/transcribe' && req.method === 'POST') {
      if (!asr.enabled) return json(res, 503, { ok: false, error: '离线语音识别未启用' });
      const raw = await readRaw(req, asr.config.maxBytes);
      try {
        return json(res, 200, { ok: true, text: await asr.transcribe(raw) });
      } catch (e) {
        console.error('离线语音识别失败:', e.message);
        return json(res, 200, { ok: false, error: e.message });
      }
    }

    // 静态文件（仅允许 frontend/ 内，防目录穿越）
    let rel = decodeURIComponent(p === '/' ? '/index.html' : p);
    const file = path.normalize(path.join(FRONTEND_DIR, rel));
    if (!file.startsWith(FRONTEND_DIR)) return json(res, 403, { error: 'forbidden' });
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error: 'not found' });
    const ext = path.extname(file).toLowerCase();
    return send(res, 200, fs.readFileSync(file), MIME[ext] || 'application/octet-stream');
  } catch (e) {
    return json(res, 500, { error: e.message || 'server error' });
  }
};

// 配置了 HTTPS 证书则启用 HTTPS，满足局域网 Pad/手机麦克风的安全上下文要求
const tls = asr.config.https;
const useHttps = tls && tls.cert && tls.key && fs.existsSync(tls.cert) && fs.existsSync(tls.key);
const server = useHttps
  ? https.createServer({ cert: fs.readFileSync(tls.cert), key: fs.readFileSync(tls.key) }, handler)
  : http.createServer(handler);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`护理记录系统已启动: ${useHttps ? 'https' : 'http'}://localhost:${server.address().port}`);
  console.log(`CSV 数据目录: ${DATA_DIR}`);
  if (feishu.enabled) console.log('飞书同步: 已启用');
  if (notifier.enabled) console.log(`机器人通知: 已启用 (${notifier.hooks.join(', ')})`);
  if (asr.enabled) console.log('离线语音识别: 已启用');
});

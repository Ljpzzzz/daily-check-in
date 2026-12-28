'use strict';

/**
 * 离线语音识别（可选旁路）：把浏览器录制的 16kHz 单声道 WAV 交给本机 ASR 引擎转写。
 * 零依赖，仅用 Node 内置 child_process / fs / os / path；不联网、不落盘音频。
 * 未配置引擎或调用失败只记日志并返回错误，绝不影响护理记录保存主流程。
 *
 * 配置来源（环境变量优先，其次 server/asr.json）：
 *   ASR_ENGINE / engine       引擎可执行文件路径（sherpa-onnx-offline / whisper-cli 等）
 *   ASR_MODEL  / model        中文模型路径
 *   ASR_ARGS   / args         命令行参数数组，支持占位符 <audio> <model> <hotwords>
 *   ASR_HOTWORDS / hotwords   护理术语热词（可选）
 *   ASR_TIMEOUT_MS / timeoutMs / ASR_MAX_BYTES / maxBytes
 */

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_CONFIG_PATH = path.join(__dirname, 'asr.json');
const DEFAULT_ARGS = ['--model', '<model>', '<audio>'];
const DEFAULT_TIMEOUT_MS = 60000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

function loadConfig({ env = process.env, configPath = DEFAULT_CONFIG_PATH } = {}) {
  let fileCfg = {};
  try { fileCfg = JSON.parse(fs.readFileSync(configPath, 'utf8')) || {}; } catch {
    // 没有配置文件是正常的，语音输入只是可选项
  }
  let args = fileCfg.args;
  if (env.ASR_ARGS) {
    try { args = JSON.parse(env.ASR_ARGS); } catch { console.error('ASR_ARGS 不是合法 JSON 数组'); }
  }
  if (!Array.isArray(args) || !args.length) args = DEFAULT_ARGS;
  const engine = env.ASR_ENGINE || fileCfg.engine || '';
  const model = env.ASR_MODEL || fileCfg.model || '';
  return {
    engine,
    model,
    tokens: env.ASR_TOKENS || fileCfg.tokens || '',
    hotwords: env.ASR_HOTWORDS || fileCfg.hotwords || '',
    args,
    timeoutMs: Number(env.ASR_TIMEOUT_MS || fileCfg.timeoutMs || DEFAULT_TIMEOUT_MS),
    maxBytes: Number(env.ASR_MAX_BYTES || fileCfg.maxBytes || DEFAULT_MAX_BYTES),
    https: (env.HTTPS_CERT && env.HTTPS_KEY) ? { cert: env.HTTPS_CERT, key: env.HTTPS_KEY } : (fileCfg.https || null)
  };
}

function buildArgs(config, wavPath) {
  return config.args.map(a => String(a)
    .replace(/<audio>/g, wavPath)
    .replace(/<model>/g, config.model)
    .replace(/<tokens>/g, config.tokens)
    .replace(/<hotwords>/g, config.hotwords));
}

function runCommand(engine, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(engine, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', done = false;
    const timer = setTimeout(() => {
      done = true; child.kill(); reject(new Error('离线识别超时'));
    }, timeoutMs);
    child.stdout.on('data', c => { out += c; });
    child.stderr.on('data', c => { err += c; });
    child.on('error', e => {
      if (done) return;
      done = true; clearTimeout(timer); reject(e);
    });
    child.on('close', code => {
      if (done) return;
      done = true; clearTimeout(timer);
      if (code === 0) resolve(out.trim());
      else reject(new Error(`ASR 引擎退出码 ${code}: ${err.trim().slice(0, 200)}`));
    });
  });
}

// 清理 whisper-cli 可能输出的时间戳前缀与纯时间戳行，只保留转写文字
function cleanText(raw) {
  return String(raw || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/^\[?\d{2}:\d{2}:\d{2}[.,]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[.,]\d{3}\]?\s*/, ''))
    .filter(line => !/^\[?\d{2}:\d{2}:\d{2}[.,]\d{3}\s*-->/.test(line))
    .join('\n')
    .trim();
}

function createAsr({ env = process.env, configPath = DEFAULT_CONFIG_PATH, runner = runCommand } = {}) {
  const config = loadConfig({ env, configPath });
  const enabled = Boolean(config.engine && config.model && fs.existsSync(config.engine) && fs.existsSync(config.model));

  return {
    enabled,
    config,
    status() {
      return {
        enabled,
        engine: config.engine || '',
        model: config.model || '',
        timeoutMs: config.timeoutMs,
        maxSeconds: Math.round(config.timeoutMs / 1000),
        reason: enabled ? '' : '未配置引擎或模型文件'
      };
    },
    async transcribe(wav) {
      if (!enabled) throw new Error('离线语音识别未启用');
      if (!Buffer.isBuffer(wav) || wav.length <= 44 || wav.length > config.maxBytes) {
        throw new Error('音频为空或超过大小限制');
      }
      if (wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
        throw new Error('仅支持 WAV 音频');
      }
      const tmp = path.join(os.tmpdir(), `care-asr-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`);
      try {
        fs.writeFileSync(tmp, wav);
        const out = await runner(config.engine, buildArgs(config, tmp), config.timeoutMs);
        return cleanText(out);
      } finally {
        try { fs.unlinkSync(tmp); } catch {}
      }
    }
  };
}

module.exports = { createAsr, loadConfig, buildArgs, cleanText };

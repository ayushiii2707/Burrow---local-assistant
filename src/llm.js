// Talks only to the Ollama server on this computer.
import { spawn } from 'node:child_process';
import { config } from './config.js';

if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(config.ollama).hostname))
  throw new Error('Burrow only talks to a model on this computer. Fix "ollama" in config.json.');

async function call(path, body, timeout = 180_000) {
  const r = await fetch(config.ollama + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error || `The local model returned an error (${r.status}).`);
  return j;
}

export async function ensureOllama() {
  const up = () => call('/api/version', null, 1500).then(() => true, () => false);
  if (await up()) return true;
  const child = spawn('ollama', ['serve'], {
    detached: true, stdio: 'ignore',
    env: { ...process.env, OLLAMA_HOST: new URL(config.ollama).host, OLLAMA_MAX_LOADED_MODELS: '1', OLLAMA_FLASH_ATTENTION: '1', OLLAMA_KV_CACHE_TYPE: 'q8_0' },
  });
  child.on('error', () => {});
  child.unref();
  for (let i = 0; i < 20; i++) { await new Promise(r => setTimeout(r, 500)); if (await up()) return true; }
  return false;
}
export const installedModels = async () => (await call('/api/tags', null, 5000)).models.map(m => m.name);

export async function chat(messages, { tools, format, temperature = 0.1, maxTokens = 700 } = {}) {
  const r = await call('/api/chat', { model: config.chatModel, stream: false, messages, tools, format, keep_alive: '15m', options: { num_ctx: config.contextTokens, temperature, num_predict: maxTokens } });
  return r.message;
}
export async function askJSON(prompt, schema, maxTokens = 400) {
  const m = await chat([{ role: 'user', content: prompt }], { format: schema, temperature: 0, maxTokens });
  return JSON.parse(m.content);
}
export async function embed(text) {
  const r = await call('/api/embed', { model: config.embedModel, input: text.slice(0, 2000), keep_alive: '2m' }, 60_000);
  return Float32Array.from(r.embeddings[0]);
}
export async function look(base64, question) {
  const r = await call('/api/chat', { model: config.visionModel, stream: false, keep_alive: '1m', messages: [{ role: 'user', content: question, images: [base64] }], options: { num_ctx: 4096, temperature: 0, num_predict: 600 } }, 300_000);
  return r.message.content.trim();
}
export function cosine(a, b) {
  let d = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return d / Math.sqrt(x * y || 1);
}

// WhatsApp, through Meta's official Agent Platform (Settings > Agents in WhatsApp).
// Written from the v1 developer manual dated 25 August 2026. It long-polls, so your Mac needs no public address.
// WhatsApp says agent chats are NOT end-to-end encrypted: those messages pass through Meta.
import { config, saveConfig } from '../config.js';
import { kv } from '../db.js';
import { vaultGet } from '../vault.js';
import { bus, receive } from '../agent.js';
import { listen } from '../voice.js';
import { readFiles, forChat } from '../files.js';
import { pieces } from './format.js';

export const state = { status: 'off' };
let run = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PREFIX = 'wa:';

async function api(path, { body, form, timeout = 40_000 } = {}) {
  const r = await fetch(path.startsWith('http') ? path : config.whatsappApi + path, {
    method: body || form ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${vaultGet('whatsapp')}`, ...(body && { 'Content-Type': 'application/json' }) },
    body: form || (body && JSON.stringify(body)), signal: AbortSignal.timeout(timeout),
  });
  if (r.status === 204) return null;
  if (!r.ok) {
    const e = (await r.json().catch(() => ({}))).error || {};
    throw Object.assign(new Error(e.message || `WhatsApp returned ${r.status}`), { status: r.status, code: e.code });
  }
  return r;
}

// Sends go one at a time and stay under WhatsApp's 12 a minute.
let sending = Promise.resolve();
const sent = [];
export function send(to, text) {
  sending = sending.then(async () => {
    for (const part of pieces(text, 4000)) {
      for (let attempt = 0; attempt < 4; attempt++) {
        while (sent.length && Date.now() - sent[0] > 60_000) sent.shift();
        if (sent.length >= 11) await sleep(60_000 - (Date.now() - sent[0]));
        sent.push(Date.now());
        try { await api('/messages', { body: { messaging_product: 'whatsapp', to, type: 'text', text: { body: part } } }); break; }
        catch (e) {
          // Only retry when the manual says the message was certainly not sent; otherwise you could get it twice.
          if (e.status !== 429 && e.code !== 131016) throw e;
          await sleep(5000 * (attempt + 1));
        }
      }
    }
  }).catch(e => { state.status = `could not send: ${e.message}`; });
  return sending;
}

const media = async id => {
  const meta = await (await api(`/media/${encodeURIComponent(id)}`)).json();
  // The key only ever goes to Meta, whatever address comes back.
  const u = new URL(meta.url), home = new URL(config.whatsappApi);
  if (u.host !== home.host && !(u.protocol === 'https:' && /(^|\.)(fbsbx\.com|whatsapp\.com|whatsapp\.net)$/.test(u.hostname))) throw new Error('WhatsApp gave an unexpected file address.');
  return Buffer.from(await (await api(meta.url)).arrayBuffer());
};

async function handle(m) {
  const seen = kv.get('wa:seen', []);
  if (seen.includes(m.id)) return;
  kv.set('wa:seen', [...seen, m.id].slice(-300));
  // The first message shows WhatsApp really works, so reminders move here unless you chose somewhere else.
  const first = !kv.get('wa:last');
  kv.set('wa:last', m.from);
  if (first && config.homeThread === 'web') saveConfig({ homeThread: PREFIX + m.from });
  if (first) send(m.from, `Hi${config.name ? ` ${config.name}` : ''}, I'm Burrow. I run on your own Mac. Text me things to remember, do or keep an eye on, or send a picture, voice note, PDF or bank CSV. I ask before I send, buy or submit anything. Reminders will arrive here too.`);
  const typing = () => api('/statuses', { body: { messaging_product: 'whatsapp', status: 'read', message_id: m.id, typing_indicator: { type: 'text' } } }).catch(() => {});
  typing();
  const timer = setInterval(typing, 22_000);
  try {
    let text = m.text?.body || m[m.type]?.caption || '', images = [], docs = '';
    if (m.type === 'image' || m.type === 'document') {
      const f = await readFiles([{ name: m[m.type].filename || 'picture.jpg', type: m[m.type].mime_type || (m.type === 'image' ? 'image/jpeg' : ''), data: await media(m[m.type].id) }]);
      ({ images, docs } = f); text = `${text} ${f.request}`.trim();
    }
    else if (m.type === 'audio') text = await listen(await media(m.audio.id));
    else if (m.type === 'reaction') text = { '👍': 'yes', '👎': 'no' }[m.reaction.emoji] || '';
    else if (m.type !== 'text') return void send(m.from, 'I can read text, pictures, voice notes, PDFs, text files and bank CSVs.');
    if (text || images.length || docs) await receive({ thread: PREFIX + m.from, text, images, docs });
  } catch (e) { send(m.from, e.message); }
  finally { clearInterval(timer); }
}

export async function start() {
  const me = ++run;
  if (!vaultGet('whatsapp')) { state.status = 'off'; return; }
  state.status = 'connecting';
  let wait = 2000;
  while (me === run) {
    try {
      const offset = kv.get('wa:offset');
      const r = await api(`/updates?limit=50&timeout=20${offset === null ? '' : `&offset=${offset}`}`);
      if (me !== run) return;
      state.status = 'connected'; wait = 2000;
      if (r) {
        const raw = await r.text(), data = JSON.parse(raw);
        // Kept as text because it can be larger than a JavaScript number can hold.
        const next = /"next_offset"\s*:\s*(\d+)/.exec(raw)?.[1];
        if (next) kv.set('wa:offset', next);
        for (const e of data.entry || []) for (const c of e.changes || []) for (const m of c.value.messages || []) handle(m);
      }
      await sleep(config.whatsappApi.includes('127.0.0.1') ? 50 : 4200);   // at most 15 polls a minute
    } catch (e) {
      if (e.status === 401 || (e.status === 400 && e.code === 100)) { state.status = 'WhatsApp rejected the key. Generate a new one in Settings > Agents.'; return; }
      state.status = `retrying: ${e.message}`;
      await sleep(wait); wait = Math.min(wait * 2, 60_000);
    }
  }
}
export const stop = () => { run++; state.status = 'off'; };

bus.on('message', m => {
  if (m.role !== 'assistant' || !m.thread.startsWith(PREFIX)) return;
  send(m.thread.slice(PREFIX.length), forChat(m.content) + (m.meta.approval ? `\n\nReply *yes* or *no*.` : ''));
});

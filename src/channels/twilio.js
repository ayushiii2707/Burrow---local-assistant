// WhatsApp through Twilio's test sandbox. For trying Burrow out, not for daily use:
// you rejoin every 3 days, and it may only write to you within 24 hours of your last message.
// It reads Twilio's message log, so your Mac needs no public address. Chats pass through Twilio and Meta.
import { randomInt } from 'node:crypto';
import { config, saveConfig } from '../config.js';
import { kv } from '../db.js';
import { vaultGet } from '../vault.js';
import { bus, receive } from '../agent.js';
import { listen } from '../voice.js';
import { notify } from '../mac.js';
import { readFiles, forChat } from '../files.js';

export const state = { status: 'off', code: '' };
let run = 0, tries = 0, problem = '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PREFIX = 'tw:', DAY = 24 * 3600_000;
const local = () => config.twilioApi.includes('127.0.0.1');            // the tests do not wait
const EXT = { 'application/pdf': '.pdf', 'text/csv': '.csv', 'text/plain': '.txt', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

async function api(path, form) {
  const key = vaultGet('twilio') || '', sid = key.split(':')[0];
  const r = await fetch(config.twilioApi + (path.startsWith('/2010-04-01/') ? path : `/2010-04-01/Accounts/${sid}${path}`), {
    method: form ? 'POST' : 'GET', body: form && new URLSearchParams(form),
    headers: { Authorization: `Basic ${Buffer.from(key).toString('base64')}` }, signal: AbortSignal.timeout(30_000),
  }).catch(() => { throw new Error('Could not reach Twilio.'); });
  if (!r.ok) {
    const e = await r.json().catch(() => ({}));
    throw Object.assign(new Error(e.message || `Twilio returned ${r.status}`), { status: r.status, code: e.code });
  }
  return r;
}

const WHY = {
  63015: 'Your sandbox session ended. Send your "join" message to the Twilio number again.',
  63016: 'WhatsApp only lets Burrow write within 24 hours of your last message. Send it anything to carry on.',
};

// What could not be delivered is shown on the Mac now and sent as soon as you write again.
function hold(text, why) {
  state.status = problem = why;                                         // stays visible until you write again
  kv.set('tw:held', [...kv.get('tw:held', []), text].slice(-10));
  notify('Burrow', text);
}

// Twilio accepts a message first and reports a failure a little later.
async function followUp(sid, text) {
  for (const wait of local() ? [30, 60] : [5000, 15_000]) {
    await sleep(wait);
    const m = await api(`/Messages/${sid}.json`).then(r => r.json()).catch(() => null);
    if (['sent', 'delivered', 'read'].includes(m?.status)) return;
    if (['failed', 'undelivered'].includes(m?.status)) return hold(text, WHY[m.error_code] || `Twilio could not deliver a message (error ${m.error_code}).`);
  }
}

// The sandbox allows one message every three seconds.
let sending = Promise.resolve();
export function send(to, text) {
  sending = sending.then(async () => {
    if (Date.now() - kv.get('tw:heard', 0) > DAY) return hold(text, WHY[63016]);
    for (const part of text.match(/[\s\S]{1,1500}/g) || []) {
      try {
        const m = await (await api('/Messages.json', { From: `whatsapp:${config.twilioNumber}`, To: `whatsapp:${to}`, Body: part })).json();
        followUp(m.sid, part);
      } catch (e) { hold(part, WHY[e.code] || `could not send: ${e.message}`); }
      await sleep(local() ? 5 : 3200);
    }
  });
  return sending;
}

async function attachments(m) {
  const list = (await (await api(`/Messages/${m.sid}/Media.json`)).json()).media_list || [];
  return Promise.all(list.map(async f => {
    const type = f.content_type.split(';')[0];
    // Only a path on Twilio's own service, so the key cannot be sent anywhere else.
    if (!f.uri.startsWith('/2010-04-01/')) throw new Error('Twilio gave an unexpected file address.');
    return { type, name: `file${EXT[type] || ''}`, data: Buffer.from(await (await api(f.uri.replace(/\.json$/, ''))).arrayBuffer()) };
  }));
}

async function handle(m) {
  const from = m.from.replace('whatsapp:', '');
  let text = (m.body || '').trim(), images = [], docs = '';
  if (/^(join\s+\S+|stop)$/i.test(text) && !Number(m.num_media)) return;      // these are for Twilio
  if (from !== config.twilioOwner) {
    // The number is shared and anyone with your join words can write to it, so only a paired phone gets in.
    if (config.twilioOwner || tries >= 5) return;
    if (!state.code || text !== state.code) {
      if (++tries >= 5) { state.code = ''; state.status = problem = 'Too many wrong codes. Connect again for a new one.'; }
      return;
    }
    kv.set('tw:heard', Date.now());
    saveConfig({ twilioOwner: from, ...(config.homeThread === 'web' && { homeThread: PREFIX + from }) });
    state.code = '';
    return send(from, "Paired. I'm Burrow, and I run on your own Mac. Text me things to remember, do or keep an eye on. I ask before I send, buy or submit anything.");
  }
  kv.set('tw:heard', Date.parse(m.date_created) || Date.now());
  problem = '';
  const held = kv.get('tw:held', []);
  if (held.length) { kv.set('tw:held', []); send(from, `While I couldn't reach you:\n${held.join('\n')}`); }
  try {
    if (Number(m.num_media)) {
      const files = await attachments(m), sound = files.find(f => f.type.startsWith('audio/'));
      if (sound) text = await listen(sound.data);
      else { const f = await readFiles(files); ({ images, docs } = f); text = `${text} ${f.request}`.trim(); }
    }
    if (text || images.length || docs) await receive({ thread: PREFIX + from, text, images, docs });
  } catch (e) { send(from, e.message); }
}

export async function start() {
  const me = ++run;
  if (!vaultGet('twilio')) { state.status = 'off'; return; }
  state.status = 'connecting'; tries = 0; problem = '';
  state.code = config.twilioOwner ? '' : String(randomInt(100000, 999999));
  if (!kv.get('tw:since')) kv.set('tw:since', Date.now() - 5000);             // never answer what was there before
  let wait = 2000;
  while (me === run) {
    try {
      const { messages = [] } = await (await api(`/Messages.json?${new URLSearchParams({ To: `whatsapp:${config.twilioNumber}`, PageSize: 50 })}`)).json();
      if (me !== run) return;
      state.status = problem || (config.twilioOwner ? 'connected' : 'waiting for your code');
      wait = 2000;
      const seen = kv.get('tw:seen', []);
      const fresh = messages.filter(m => m.direction === 'inbound' && m.status !== 'receiving' && !seen.includes(m.sid) && Date.parse(m.date_created) >= kv.get('tw:since') - 1000)
        .sort((a, b) => Date.parse(a.date_created) - Date.parse(b.date_created));
      if (fresh.length) {
        kv.set('tw:seen', [...seen, ...fresh.map(m => m.sid)].slice(-300));
        for (const m of fresh) handle(m).catch(e => console.error('twilio:', e.message));
      }
      await sleep(local() ? 40 : Date.now() - kv.get('tw:heard', 0) < 300_000 ? 3000 : 8000);
    } catch (e) {
      if (e.status === 401 || e.status === 403 || e.status === 404) { state.code = ''; state.status = 'Twilio rejected the Account SID or Auth Token. Check both and connect again.'; return; }
      state.status = `retrying: ${e.message}`;
      await sleep(wait); wait = Math.min(wait * 2, 60_000);
    }
  }
}
export const stop = () => { run++; state.status = 'off'; state.code = ''; };

bus.on('message', m => {
  if (m.role !== 'assistant' || !m.thread.startsWith(PREFIX)) return;
  send(m.thread.slice(PREFIX.length), forChat(m.content) + (m.meta.approval ? '\n\nReply *yes* or *no*.' : ''));
});

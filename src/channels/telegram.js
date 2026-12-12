// Telegram, through its official Bot API. Works in India today and supports group chats.
// Bot chats pass through Telegram's servers; the thinking still happens on this Mac.
import { randomInt } from 'node:crypto';
import { config, saveConfig } from '../config.js';
import { kv } from '../db.js';
import { vaultGet } from '../vault.js';
import { bus, receive, decide } from '../agent.js';
import { listen } from '../voice.js';
import { readFiles, forChat } from '../files.js';
import { pieces, telegramHtml } from './format.js';

export const state = { status: 'off', bot: '', code: '' };
let run = 0, tries = 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PREFIX = 'tg:';

async function api(method, body = {}, timeout = 60_000) {
  const r = await fetch(`${config.telegramApi}/bot${vaultGet('telegram')}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) })
    .catch(() => { throw new Error('Could not reach Telegram.'); });          // the address holds the key, so keep it out of errors
  const j = await r.json();
  if (!j.ok) throw Object.assign(new Error(j.description), { code: j.error_code });
  return j.result;
}
const file = async id => {
  const f = await api('getFile', { file_id: id });
  const r = await fetch(`${config.telegramApi}/file/bot${vaultGet('telegram')}/${f.file_path}`).catch(() => { throw new Error('Could not fetch that file.'); });
  return Buffer.from(await r.arrayBuffer());
};
const post = async (chat, text, extra = {}) => {
  const parts = pieces(text);
  for (const [i, part] of parts.entries()) await api('sendMessage', { chat_id: chat, text: telegramHtml(part), parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...(i === parts.length - 1 && extra) }).catch(e => { state.status = `could not send: ${e.message}`; });
};

async function handle(u) {
  if (u.callback_query) {
    const q = u.callback_query;
    api('answerCallbackQuery', { callback_query_id: q.id }).catch(() => {});
    if (String(q.from.id) !== config.telegramOwner) return;                  // only you can approve
    const [verb, id] = q.data.split(':');
    api('editMessageReplyMarkup', { chat_id: q.message.chat.id, message_id: q.message.message_id }).catch(() => {});
    return decide(Number(id), verb === 'yes');
  }
  const m = u.message;
  if (!m?.from || m.from.is_bot) return;
  const from = String(m.from.id), group = m.chat.type !== 'private';
  if (!group && from !== config.telegramOwner) {
    if (!config.telegramOwner && m.text?.trim() === state.code && tries < 5) {
      saveConfig({ telegramOwner: from, homeThread: PREFIX + m.chat.id });
      state.code = '';
      return post(m.chat.id, "Paired. This chat is now yours alone. I'll send reminders here too.");
    }
    tries++;
    return config.telegramOwner ? null : post(m.chat.id, tries >= 5 ? 'Too many tries. Restart Burrow for a new code.' : 'Send the 6-digit code from Connections in the Burrow app.');
  }
  let text = m.text || m.caption || '', images = [], docs = '';
  if (group) {
    // Groups work only if you are in them, and only when someone speaks to the bot by name.
    const owner = await api('getChatMember', { chat_id: m.chat.id, user_id: Number(config.telegramOwner) }).catch(() => null);
    if (!config.telegramOwner || !owner || ['left', 'kicked'].includes(owner.status)) return;
    if (!text.toLowerCase().includes(`@${state.bot.toLowerCase()}`) && m.reply_to_message?.from?.username !== state.bot) return;
    text = text.replace(new RegExp(`@${state.bot}`, 'ig'), '').trim();
  }
  const typing = () => api('sendChatAction', { chat_id: m.chat.id, action: 'typing' }).catch(() => {});
  typing();
  const timer = setInterval(typing, 4500);                                    // Telegram clears it after five seconds
  try {
    const sent = m.photo ? { file_id: m.photo.at(-1).file_id, file_name: 'picture.jpg', mime_type: 'image/jpeg' } : m.document;
    if (sent) {
      const f = await readFiles([{ name: sent.file_name, type: sent.mime_type, data: await file(sent.file_id) }], { group });
      ({ images, docs } = f); text = `${text} ${f.request}`.trim();
    }
    if (m.voice) text = await listen(await file(m.voice.file_id));
    if (m.location && !group) { const { moved } = await import('../scheduler.js'); moved(m.location.latitude, m.location.longitude); return; }
    if (text || images.length || docs) await receive({ thread: PREFIX + m.chat.id, text, images, docs, group, who: m.from.first_name });
  } catch (e) { post(m.chat.id, e.message); } finally { clearInterval(timer); }
}

export async function start() {
  const me = ++run;
  if (!vaultGet('telegram')) { state.status = 'off'; return; }
  state.status = 'connecting'; tries = 0;
  if (!config.telegramOwner) state.code = String(randomInt(100000, 999999));
  let wait = 2000;
  while (me === run) {
    try {
      if (!state.bot) state.bot = (await api('getMe')).username;
      const updates = await api('getUpdates', { offset: kv.get('tg:offset', 0), timeout: 25, allowed_updates: ['message', 'callback_query'] });
      if (me !== run) return;
      state.status = config.telegramOwner ? 'connected' : 'waiting for your code'; wait = 2000;
      for (const u of updates) { kv.set('tg:offset', u.update_id + 1); handle(u).catch(e => console.error('telegram:', e.message)); }
    } catch (e) {
      if (e.code === 401 || e.code === 404) { state.status = 'Telegram rejected the key. Check it with @BotFather.'; return; }
      state.status = `retrying: ${e.message}`;
      await sleep(wait); wait = Math.min(wait * 2, 60_000);
    }
  }
}
export const stop = () => { run++; state.status = 'off'; state.bot = ''; };

bus.on('message', m => {
  if (m.role !== 'assistant' || !m.thread.startsWith(PREFIX)) return;
  post(m.thread.slice(PREFIX.length), forChat(m.content), m.meta.approval ? { reply_markup: { inline_keyboard: [[{ text: 'Yes, go ahead', callback_data: `yes:${m.meta.approval}` }, { text: 'No', callback_data: `no:${m.meta.approval}` }]] } } : {});
});

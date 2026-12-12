// The private web app. By default only this Mac can reach it.
import { createServer } from 'node:http';
import { readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, extname, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { networkInterfaces } from 'node:os';
import { timingSafeEqual } from 'node:crypto';
import { HOME, config, saveConfig } from './config.js';
import { all, one, run, history, db } from './db.js';
import { bus, receive, decide } from './agent.js';
import { moved } from './scheduler.js';
import { installedModels } from './llm.js';
import { vaultSet, vaultDelete } from './vault.js';
import * as mac from './mac.js';
import * as money from './money.js';
import * as memory from './memory.js';
import * as voice from './voice.js';
import { readFiles } from './files.js';
import * as telegram from './channels/telegram.js';
import * as whatsapp from './channels/whatsapp.js';
import * as twilio from './channels/twilio.js';
import { status as plugins } from './mcp.js';
import { sayRepeat } from './when.js';

const WEB = join(dirname(fileURLToPath(import.meta.url)), '..', 'web');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const addresses = () => Object.values(networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const fail = (status, message) => Object.assign(new Error(message), { status });

async function body(req, max = 20e6) {
  const parts = []; let n = 0;
  for await (const c of req) { if ((n += c.length) > max) throw fail(413, 'That file is too big (20 MB at most).'); parts.push(c); }
  return Buffer.concat(parts);
}

// A small Markdown reader. Everything is escaped first, so a page can never run code.
export function markdown(src) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\[([^\]]+)\]\((https?:[^\s)]+)\)/g, '<a href="$2" rel="noreferrer" target="_blank">$1</a>');
  const out = [], lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trimEnd(); let m;
    if (!l.trim()) continue;
    if ((m = /^(#{1,4})\s+(.*)/.exec(l))) out.push(`<h${m[1].length + 1}>${inline(m[2])}</h${m[1].length + 1}>`);
    else if (/^\s*\|/.test(l)) {
      const rows = [];
      while (/^\s*\|/.test(lines[i] || '')) rows.push(lines[i++].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
      i--;
      const data = rows.filter(r => !r.every(c => /^:?-+:?$/.test(c)));
      out.push(`<div class="scroll"><table>${data.map((r, n) => `<tr>${r.map(c => (n ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`)).join('')}</tr>`).join('')}</table></div>`);
    } else if (/^\s*([-*•]|\d+[.)])\s+/.test(l)) {
      const ordered = /^\s*\d/.test(l), items = [];
      while (/^\s*([-*•]|\d+[.)])\s+/.test(lines[i] || '')) items.push(`<li>${inline(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, ''))}</li>`);
      i--;
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
    } else out.push(`<p>${inline(l)}</p>`);
  }
  return out.join('\n');
}

const routes = {
  'GET /api/state': async () => {
    const models = await installedModels().catch(() => null);
    return {
      name: config.name, messages: history('web', 80), pending: all("SELECT id, thread, summary, ts FROM approvals WHERE status='pending' ORDER BY id"),
      decided: Object.fromEntries(all("SELECT id, status FROM approvals WHERE status!='pending' ORDER BY id DESC LIMIT 200").map(a => [a.id, a.status])),
      model: { running: !!models, chat: config.chatModel, missing: models ? [config.chatModel, config.visionModel, config.embedModel].filter(m => !models.includes(m) && !models.includes(`${m}:latest`)) : [] },
      canListen: voice.canListen(), phone: [telegram, whatsapp, twilio].some(c => c.state.status !== 'off'),
    };
  },
  'POST /api/message': async (_, d) => {
    const { images, docs, request } = await readFiles((d.files || []).map(f => ({ ...f, data: Buffer.from(String(f.data || ''), 'base64') })));
    receive({ thread: 'web', text: `${String(d.text || '').slice(0, 8000)} ${request}`.trim(), images, docs });
    return { ok: true };
  },
  'POST /api/decide': async (_, d) => { decide(Number(d.id), d.yes === true); return { ok: true }; },
  'GET /api/plans': async () => all("SELECT * FROM jobs WHERE status='active' ORDER BY next_at IS NULL, next_at").map(j => ({ ...j, data: JSON.parse(j.data), repeatText: j.repeat ? sayRepeat(JSON.parse(j.repeat)) : '' })),
  'DELETE /api/plans': async q => { run("UPDATE jobs SET status='cancelled' WHERE id=?", Number(q.get('id'))); return { ok: true }; },
  'GET /api/lists': async () => all("SELECT * FROM items WHERE scope='owner' AND done=0 ORDER BY list, id"),
  'DELETE /api/lists': async q => { run('UPDATE items SET done=1 WHERE id=?', Number(q.get('id'))); return { ok: true }; },
  'GET /api/memory': async () => all('SELECT id, scope, text, ts FROM memories ORDER BY ts DESC'),
  'POST /api/memory': async (_, d) => ({ text: await memory.add('owner', d.text) }),
  'DELETE /api/memory': async q => { run('DELETE FROM memories WHERE id=?', Number(q.get('id'))); return { ok: true }; },
  'GET /api/money': async () => ({ overview: money.overview(), recent: all('SELECT * FROM txns ORDER BY date DESC, id DESC LIMIT 60') }),
  'DELETE /api/money': async () => { run('DELETE FROM txns'); return { ok: true }; },
  'GET /api/pages': async () => all('SELECT slug, title, ts FROM pages ORDER BY ts DESC'),
  'DELETE /api/pages': async q => { run('DELETE FROM pages WHERE slug=?', q.get('slug')); return { ok: true }; },
  'GET /api/activity': async () => all('SELECT * FROM audit ORDER BY id DESC LIMIT 150'),
  'GET /api/connections': async () => ({
    settings: Object.fromEntries(['name', 'quietFrom', 'quietTo', 'morningBrief', 'watchMail', 'watchCalendar', 'browserVisible', 'stayAwake', 'chatModel', 'lan', 'homeThread'].map(k => [k, config[k]])),
    telegram: { ...telegram.state, paired: !!config.telegramOwner }, whatsapp: whatsapp.state, twilio: { ...twilio.state, number: config.twilioNumber, thread: config.twilioOwner && `tw:${config.twilioOwner}` }, whatsappThread: one("SELECT thread FROM messages WHERE thread LIKE 'wa:%' ORDER BY id DESC LIMIT 1")?.thread || '',
    logins: all('SELECT * FROM logins'), places: all('SELECT * FROM places'), plugins, voice: voice.canListen(),
    location: { token: config.locationToken, urls: config.lan ? addresses().map(a => `http://${a}:${config.port}/api/location`) : [] },
  }),
  'POST /api/settings': async (_, d) => {
    const rules = { name: v => typeof v === 'string' && v.length < 40, quietFrom: v => v >= 0 && v < 24, quietTo: v => v >= 0 && v < 24, morningBrief: v => v === '' || /^\d\d:\d\d$/.test(v), watchMail: v => typeof v === 'boolean', watchCalendar: v => typeof v === 'boolean', browserVisible: v => typeof v === 'boolean', stayAwake: v => typeof v === 'boolean', homeThread: v => /^(web|tg:-?\d+|wa:.{1,80}|tw:\+\d+)$/.test(v) };
    for (const [k, v] of Object.entries(d)) if (!rules[k]?.(v)) throw fail(400, `"${k}" is not a setting I can change to that.`);
    if (d.watchMail) await mac.mailRecent(1);                    // brings up the macOS permission question now
    if (d.watchCalendar) await mac.events(new Date(), new Date(Date.now() + 36e5));
    saveConfig(d);
    mac.stayAwake(config.stayAwake);
    return { ok: true };
  },
  'POST /api/channel': async (_, d) => {
    const ch = { telegram, whatsapp, twilio }[d.which], key = String(d.key || '').trim();
    if (!ch) throw fail(400, 'Unknown channel.');
    const number = String(d.number || '').replace(/[^\d+]/g, '') || '+14155238886';
    if (d.which === 'twilio' && key && !/^AC[0-9a-f]{32}:\S{20,100}$/i.test(key)) throw fail(400, 'The Account SID starts with AC and has 34 characters. The Auth Token is next to it in the Twilio Console.');
    if (d.which === 'twilio' && key && !/^\+\d{8,15}$/.test(number)) throw fail(400, 'Write the Twilio number with its country code, like +14155238886.');
    ch.stop();
    // A new key means a new bot or agent, so forget the old one's place in the conversation.
    if (d.which === 'whatsapp') run("DELETE FROM kv WHERE key IN ('wa:offset','wa:last')");
    if (d.which === 'twilio') { run("DELETE FROM kv WHERE key LIKE 'tw:%'"); saveConfig({ twilioOwner: '', twilioNumber: number }); }
    if (key) vaultSet(d.which, key);
    else {
      vaultDelete(d.which);
      if (d.which === 'telegram') saveConfig({ telegramOwner: '' });
      if (config.homeThread.startsWith({ telegram: 'tg:', whatsapp: 'wa:', twilio: 'tw:' }[d.which])) saveConfig({ homeThread: 'web' });
    }
    ch.start();
    return { ok: true };
  },
  'POST /api/login-vault': async (_, d) => {
    const site = String(d.site || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(site) || !d.username || !d.password) throw fail(400, 'A website, username and password are all needed.');
    vaultSet(`login:${site}`, d.password);
    run('INSERT INTO logins VALUES(?,?) ON CONFLICT(site) DO UPDATE SET username=excluded.username', site, d.username);
    return { ok: true };
  },
  'DELETE /api/login-vault': async q => { vaultDelete(`login:${q.get('site')}`); run('DELETE FROM logins WHERE site=?', q.get('site')); return { ok: true }; },
  'POST /api/places': async (_, d) => {
    const lat = Number(d.lat), lon = Number(d.lon);
    if (!d.name || !(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180)) throw fail(400, 'A name, latitude and longitude are needed.');
    run('INSERT INTO places(name,lat,lon,radius) VALUES(?,?,?,?) ON CONFLICT(name) DO UPDATE SET lat=excluded.lat, lon=excluded.lon', String(d.name).toLowerCase().trim(), lat, lon, 150);
    return { ok: true };
  },
  'DELETE /api/places': async q => { run('DELETE FROM places WHERE id=?', Number(q.get('id'))); return { ok: true }; },
  'GET /api/export': async () => Object.fromEntries(['messages', 'jobs', 'items', 'places', 'txns', 'pages', 'audit', 'approvals'].map(t => [t, all(`SELECT * FROM ${t}`)]).concat([['memories', all('SELECT scope, text, ts FROM memories')]])),
  'POST /api/erase': async (_, d) => {
    if (d.confirm !== 'erase everything') throw fail(400, 'Type "erase everything" to confirm.');
    for (const l of all('SELECT site FROM logins')) vaultDelete(`login:${l.site}`);
    for (const c of [telegram, whatsapp, twilio]) c.stop();
    for (const k of ['telegram', 'whatsapp', 'twilio']) vaultDelete(k);
    for (const t of ['messages', 'memories', 'jobs', 'approvals', 'items', 'places', 'txns', 'pages', 'logins', 'audit', 'kv']) db.exec(`DELETE FROM ${t}`);
    db.exec('VACUUM'); db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    for (const f of readdirSync(join(HOME, 'files'))) rmSync(join(HOME, 'files', f), { force: true });
    rmSync(join(HOME, 'chrome'), { recursive: true, force: true });
    saveConfig({ telegramOwner: '', twilioOwner: '', homeThread: 'web', name: '', watchMail: false, watchCalendar: false });
    return { ok: true };
  },
};

export function startServer() {
  const streams = new Set();
  const push = (type, d) => { for (const s of streams) s.write(`event: ${type}\ndata: ${JSON.stringify(d)}\n\n`); };
  bus.on('message', m => { if (m.thread === 'web') push('message', m); if (m.meta?.alert && m.thread === 'web') mac.notify('Burrow', m.content); });
  bus.on('working', d => push('working', d));
  bus.on('approval', d => push('approval', d));

  const server = createServer(async (req, res) => {
    const json = (status, d) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Cache-Control', 'no-store');
    try {
      // Refuse unknown names, so a website cannot point its own address at Burrow.
      const host = (req.headers.host || '').replace(/:\d+$/, '');
      if (!['127.0.0.1', 'localhost', ...(config.lan ? addresses() : [])].includes(host)) throw fail(403, 'Unknown address.');
      const url = new URL(req.url, `http://${req.headers.host}`), key = `${req.method} ${url.pathname}`;
      const origin = req.headers.origin;
      if (req.method !== 'GET' && origin && origin !== `http://${req.headers.host}`) throw fail(403, 'Wrong origin.');

      if (key === 'POST /api/location') {                                     // called by an iPhone Shortcut
        if (!same((req.headers.authorization || '').replace('Bearer ', ''), config.locationToken)) throw fail(401, 'Wrong location key.');
        const d = JSON.parse(await body(req, 1000));
        if (!Number.isFinite(Number(d.lat)) || !Number.isFinite(Number(d.lon))) throw fail(400, 'lat and lon are needed.');
        moved(Number(d.lat), Number(d.lon));
        return json(200, { ok: true });
      }
      if (key === 'POST /api/login') {
        if (!same(JSON.parse(await body(req, 1000)).token, config.token)) { await new Promise(r => setTimeout(r, 700)); throw fail(401, 'That key is not right.'); }
        res.setHeader('Set-Cookie', `burrow=${config.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`);
        return json(200, { ok: true });
      }
      if (req.method === 'GET' && ['/', '/app.js', '/style.css', '/manifest.json', '/icon.svg', '/icon.png'].includes(url.pathname)) {
        const f = join(WEB, url.pathname === '/' ? 'index.html' : url.pathname);
        res.writeHead(200, { 'Content-Type': TYPES[extname(f)] });
        return res.end(readFileSync(f));
      }
      const cookie = /(?:^|;\s*)burrow=([^;]+)/.exec(req.headers.cookie || '')?.[1];
      if (!same(cookie, config.token)) throw fail(401, 'Sign in first.');

      if (key === 'GET /api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
        res.write(': hello\n\n');
        streams.add(res);
        const beat = setInterval(() => res.write(': beat\n\n'), 25_000);
        return req.on('close', () => { streams.delete(res); clearInterval(beat); });
      }
      if (key === 'POST /api/listen') return json(200, { text: await voice.listen(await body(req)) });
      if (key === 'POST /api/speak') { const a = await voice.speak(JSON.parse(await body(req, 20_000)).text || ''); res.writeHead(200, { 'Content-Type': 'audio/mp4' }); return res.end(a); }
      if (req.method === 'GET' && url.pathname.startsWith('/files/')) {
        const f = join(HOME, 'files', basename(url.pathname));
        if (!/^[\w-]+\.(png|jpg|webp)$/.test(basename(f)) || !existsSync(f)) throw fail(404, 'No such file.');
        res.writeHead(200, { 'Content-Type': TYPES[extname(f)] });
        return res.end(readFileSync(f));
      }
      if (req.method === 'GET' && url.pathname.startsWith('/p/')) {
        const p = one('SELECT * FROM pages WHERE slug=?', url.pathname.slice(3));
        if (!p) throw fail(404, 'No such page.');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(p.title)}</title><link rel="stylesheet" href="/style.css"><body class="paper"><article><h1>${esc(p.title)}</h1>${markdown(p.body)}</article></body></html>`);
      }
      const route = routes[key];
      if (!route) throw fail(404, 'Not found.');
      const d = req.method === 'POST' ? JSON.parse((await body(req, 30e6)).toString() || '{}') : {};
      json(200, await route(url.searchParams, d));
    } catch (e) {
      if (!e.status) console.error(e.message);
      if (!res.headersSent) json(e.status || 500, { error: e.message });
    }
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(config.port, config.lan ? '0.0.0.0' : '127.0.0.1', () => resolve(server));
  });
}
export { addresses };

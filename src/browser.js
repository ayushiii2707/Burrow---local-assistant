// Burrow's own Chrome window, with its own profile. It never touches your normal Chrome.
// It is driven over a private pipe, so no other program or website can connect to it.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { HOME, config } from './config.js';

const CHROME = process.env.BURROW_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
let proc = null, session = null, nextId = 1, starting = null;
const waiting = new Map();

function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    const t = setTimeout(() => { waiting.delete(id); reject(new Error('The browser did not respond.')); }, 30_000);
    waiting.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject: e => { clearTimeout(t); reject(e); } });
    proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

async function start() {
  if (!existsSync(CHROME)) throw new Error('Google Chrome is not installed, so I cannot use websites.');
  const profile = join(HOME, 'chrome');
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  proc = spawn(CHROME, [
    '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1200,860',
    ...(config.browserVisible && !process.env.BURROW_HEADLESS ? [] : ['--headless=new']), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const child = proc;
  child.on('close', () => {
    if (proc === child) { proc = null; session = null; }
    for (const w of waiting.values()) w.reject(new Error('The browser window was closed.'));
    waiting.clear();
  });
  child.stdio[3].on('error', () => {});
  let buf = '';
  child.stdio[4].on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\0')) >= 0) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      const w = waiting.get(m.id);
      if (w) { waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result); }
    }
  });
}

async function page() {
  if (!proc) await (starting ??= start().finally(() => (starting = null)));
  const { targetInfos } = await send('Target.getTargets');
  const tabs = targetInfos.filter(t => t.type === 'page');
  // A click may have opened a new tab: follow the newest one Burrow has not seen.
  const target = tabs.find(t => !session?.seen.has(t.targetId)) || tabs.find(t => t.targetId === session?.targetId) || tabs[0];
  if (!target) throw new Error('The browser has no open tab.');
  if (session?.targetId !== target.targetId) {
    const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    session = { targetId: target.targetId, sessionId, seen: new Set(tabs.map(t => t.targetId)) };
    await send('Page.enable', {}, sessionId);
  }
  return session.sessionId;
}

async function evaluate(fn, ...args) {
  const s = await page();
  const r = await send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true }, s);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || 'The page returned an error.');
  return r.result.value;
}

async function settle() {
  await new Promise(r => setTimeout(r, 500));
  for (let i = 0, last = -1; i < 16; i++) {
    const len = await evaluate(() => (document.readyState === 'loading' ? -2 : document.body?.innerText.length ?? 0)).catch(() => -2);
    if (len >= 0 && len === last) return;
    last = len;
    await new Promise(r => setTimeout(r, 400));
  }
}

// Lists what a person could see and press, each with a number.
const SNAPSHOT = (maxText, maxItems) => {
  const seen = el => { const r = el.getBoundingClientRect(), c = getComputedStyle(el); return r.width > 2 && r.height > 2 && c.visibility !== 'hidden' && c.display !== 'none'; };
  const name = el => (el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.placeholder || (['submit', 'button'].includes(el.type) && el.value) || el.innerText || el.title || el.name || '').replace(/\s+/g, ' ').trim().slice(0, 70);
  document.querySelectorAll('[data-burrow]').forEach(e => e.removeAttribute('data-burrow'));
  const items = [], had = new Set();
  for (const el of document.querySelectorAll('a[href],button,input,select,textarea,[role=button],[role=link],[role=option],[role=tab],[role=combobox]')) {
    if (el.type === 'hidden' || el.disabled || !seen(el)) continue;
    const label = name(el), kind = el.tagName === 'A' ? 'link' : /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !['submit', 'button', 'checkbox', 'radio'].includes(el.type) ? 'field' : 'button';
    if (!label && kind !== 'field') continue;
    const key = kind + label + (el.href || '');
    if (kind === 'link' && had.has(key)) continue;
    had.add(key);
    el.setAttribute('data-burrow', items.length + 1);
    items.push(`[${items.length + 1}] ${kind}: ${label || el.type}${kind === 'field' && el.type !== 'password' && el.value ? ` = "${el.value.slice(0, 40)}"` : ''}`);
    if (items.length >= maxItems) break;
  }
  const main = document.querySelector('main,[role=main],article') || document.body;
  let text = (main?.innerText || '').replace(/\n\s*\n+/g, '\n').trim();
  if (text.length < 200) text = (document.body?.innerText || '').replace(/\n\s*\n+/g, '\n').trim();
  const blocked = !!document.querySelector('iframe[src*="recaptcha"][src*="bframe"],iframe[src*="hcaptcha"],iframe[src*="challenges.cloudflare"]') || /verify (that )?you are (a )?human|unusual traffic|are you a robot|bots use duckduckgo/i.test(text.slice(0, 2500));
  return { url: location.href, title: document.title, text: text.slice(0, maxText), items, blocked };
};

const NEEDS_YOU = 'This page is asking for a human check. Please finish it yourself in the Burrow Chrome window, then say "continue".';

export async function snapshot(maxText = 2200, maxItems = 35) {
  const s = await evaluate(SNAPSHOT, maxText, maxItems);
  if (s.blocked) return { ...s, summary: `${NEEDS_YOU} (${s.url})` };
  return { ...s, summary: `Page: ${s.title}\nAddress: ${s.url}\n\n${s.text}\n\nThings on the page:\n${s.items.join('\n')}` };
}

export function webUrl(input) {
  let u;
  try { u = new URL(/^[a-z]+:/i.test(input) ? input : `https://${input}`); } catch { throw new Error(`"${input}" is not a web address.`); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('I can only open web pages.');
  const h = u.hostname;
  // A web page must not be able to steer Burrow into your router or programs on this Mac.
  if (!process.env.BURROW_ALLOW_LOCAL && (/^(localhost|0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(h) || /\.(local|localhost|internal)$/.test(h)))
    throw new Error('I do not open addresses on your own network.');
  return u;
}

export async function open(url) {
  const u = webUrl(url);
  const s = await page();
  const r = await send('Page.navigate', { url: u.href }, s);
  if (r.errorText) throw new Error(`Could not open ${u.hostname}: ${r.errorText}`);
  await settle();
  return snapshot();
}

// What an element is, so the agent can decide whether you must approve pressing it.
export const inspect = n => evaluate(id => {
  const el = document.querySelector(`[data-burrow="${id}"]`);
  if (!el) return null;
  const label = (el.getAttribute('aria-label') || el.labels?.[0]?.innerText || el.placeholder || el.value || el.innerText || el.name || '').replace(/\s+/g, ' ').trim().slice(0, 70);
  return {
    label, tag: el.tagName, type: el.type || '', href: el.tagName === 'A' ? el.href : '', site: location.hostname, page: document.title,
    search: el.type === 'search' || /search|combobox/.test(el.getAttribute('role') || '') || /^(q|query|search|s|k)$/i.test(el.name || '') || /search/i.test(label),
    secret: el.type === 'password' || /cc-|one-time-code/.test(el.autocomplete || '') || /card ?number|cvv|cvc|security code|\botp\b|\bpin\b/i.test(label + ' ' + (el.name || '')),
  };
}, Number(n));

export async function click(n, expected) {
  const el = await inspect(n);
  if (!el) throw new Error('That item is no longer on the page. Read the page again.');
  if (expected && (el.label !== expected.label || el.site !== expected.site)) throw new Error('The page changed after you approved, so I did not press it.');
  if (el.href) webUrl(el.href);
  await evaluate(id => { const e = document.querySelector(`[data-burrow="${id}"]`); e.scrollIntoView({ block: 'center' }); e.click(); }, Number(n));
  await settle();
  return snapshot();
}

export async function type(n, text, submit) {
  const ok = await evaluate((id, value) => {
    const e = document.querySelector(`[data-burrow="${id}"]`);
    if (!e) return false;
    e.focus();
    if (e.tagName === 'SELECT') {
      const o = [...e.options].find(x => x.text.toLowerCase().includes(value.toLowerCase()));
      if (o) e.value = o.value;
    } else {
      const set = Object.getOwnPropertyDescriptor(e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set;
      set.call(e, value);
    }
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, Number(n), String(text));
  if (!ok) throw new Error('That field is no longer on the page. Read the page again.');
  if (submit) {
    const s = await page();
    for (const t of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type: t, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: t === 'keyDown' ? '\r' : undefined }, s);
    await settle();
  }
  return snapshot();
}

export const currentSite = () => evaluate(() => ({ host: location.hostname, secure: location.protocol === 'https:' || location.hostname === '127.0.0.1' }));

export async function fillLogin(username, password) {
  return evaluate((u, p) => {
    const put = (e, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v);
      e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const vis = e => e.getBoundingClientRect().width > 2;
    const pass = [...document.querySelectorAll('input[type=password]')].find(vis);
    const user = [...document.querySelectorAll('input[type=email],input[autocomplete*=username],input[type=text],input[type=tel]')].find(vis);
    if (user) put(user, u);
    if (pass) put(pass, p);
    return { user: !!user, pass: !!pass };
  }, username, password);
}

const readJson = async r => { const t = await r.text(); return JSON.parse(t.startsWith('{') ? t : t.split('\n').filter(l => l.startsWith('data:')).at(-1).slice(5)); };

// Parallel's free search for personal agents. It is sent the search words and nothing else.
async function parallel(queries, goal) {
  const r = await fetch(config.searchApi, {
    method: 'POST', signal: AbortSignal.timeout(30_000), headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'web_search', arguments: { objective: goal || queries[0], search_queries: queries.slice(0, 3) } } }),
  });
  if (!r.ok) throw new Error(r.status === 429 ? 'The search service says I have searched too much for now.' : `The search service is not working (${r.status}).`);
  const { result, error } = await readJson(r);
  if (error || result.isError) throw new Error('The search service could not run that search.');
  const found = result.structuredContent?.results || JSON.parse(result.content[0].text).results;
  return found.map(x => ({ title: (x.title || '').replace(/\s+/g, ' ').trim(), url: x.url, text: (x.excerpts || []).join('\n').trim(), date: x.publish_date || '' }));
}

async function duckduckgo(query) {
  await open(`https://duckduckgo.com/?q=${encodeURIComponent(query)}&ia=web`);
  const read = () => evaluate(() => [...document.querySelectorAll('article[data-testid=result]')].slice(0, 8).map(a => ({
    title: a.querySelector('h2')?.innerText || '', url: a.querySelector('h2 a')?.href || '', text: (a.querySelector('[data-result=snippet]')?.innerText || '').slice(0, 260),
  })));
  let out = await read();
  for (let i = 0; i < 6 && !out.length; i++) { await new Promise(r => setTimeout(r, 700)); out = await read(); }
  if (!out.length && (await snapshot()).blocked) throw new Error(NEEDS_YOU);
  return out;
}

// One search, or several about the same thing. Results keep their order, best first.
export async function search(query, goal = '') {
  const queries = [].concat(query), each = async one => { const out = []; for (const q of queries) out.push(...await one(q)); return out; };
  if (config.searchUrl) return each(async q => {
    const r = await fetch(`${config.searchUrl.replace(/\/$/, '')}/search?format=json&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(15_000) });
    return (await r.json()).results.slice(0, 8).map(x => ({ title: x.title, url: x.url, text: x.content || '' }));
  });
  if (config.betterSearch) {
    try { return await parallel(queries, goal); }
    catch (e) { return each(duckduckgo).catch(() => { throw e; }); }
  }
  return each(duckduckgo);
}

export async function pageText(url, max = 6000) {
  await open(url);
  const s = await evaluate(SNAPSHOT, max, 1);
  if (s.blocked) throw new Error('That site is asking for a human check.');
  return s;
}
export function close() { proc?.kill(); }
process.on('exit', close);

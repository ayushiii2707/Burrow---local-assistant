// Everything Burrow can do. Each tool says:
//   when     words that make it relevant (a small model does better with few choices)
//   confirm  returns a question if you must approve it first. Code enforces this, not the model.
//   direct   its result can go straight to you, with no second pass through the model
//   reads    'untrusted' = written by strangers, 'private' = personal. Either one tightens the rules that follow.
import { all, one, run, kv } from './db.js';
import { parseWhen, sayWhen, sayRepeat } from './when.js';
import { vaultGet } from './vault.js';
import * as mac from './mac.js';
import * as browser from './browser.js';
import * as money from './money.js';
import * as memory from './memory.js';
import { givesOrders } from './scam.js';
import { config } from './config.js';
import { history } from './db.js';

const str = d => ({ type: 'string', description: d });
const int = d => ({ type: 'integer', description: d });
const ask = (ctx, what) => (ctx.untrusted ? `${what}\n\nI'm checking because I was reading something written by someone else.` : null);

export const addJob = (ctx, kind, title, data, when) =>
  Number(run('INSERT INTO jobs(thread,kind,title,data,repeat,next_at,ts) VALUES(?,?,?,?,?,?,?)', ctx.thread, kind, title, JSON.stringify(data), when?.repeat ? JSON.stringify(when.repeat) : null, when ? when.at.getTime() : null, Date.now()).lastInsertRowid);

// The model passes on your words; if it garbles the time, fall back to what you typed.
const findWhen = (words, ctx) => {
  const w = parseWhen(words) || parseWhen(ctx.userText);
  if (!w) throw new Error('I could not tell when. Ask the user for a time, such as "tomorrow at 9am".');
  return w;
};
const label = w => `${w.repeat ? `${sayRepeat(w.repeat)}, next ` : ''}${sayWhen(w.at)}`;
const likePattern = s => `%${String(s).toLowerCase().replace(/[%_]/g, '')}%`;

const SAFE_BUTTON = /^(search|find|go|filter|sort|apply filters?|next|previous|back|more|show|view|see|load more|menu|open|close|dismiss|cancel|expand|collapse|details|add to (cart|bag|basket)|size|colou?r|select|choose|\d+|[+-]|reject|decline|no thanks|not now|skip)\b/i;
const RISKY = /\b(buy|pay|order now|place|purchase|checkout|book|reserve|confirm|submit|send|post|publish|delete|remove|subscribe|sign ?up|register|agree|accept|transfer|donate|apply now|log ?out|unsubscribe|allow)\b/i;

export const tools = {
  remember: {
    d: 'Save a lasting fact or preference about the user', p: { fact: str('the fact, in the third person') }, r: ['fact'], core: true, group: true, direct: true,
    confirm: (a, ctx) => ask(ctx, `Save this to memory?\n"${a.fact}"`),
    run: async (a, ctx) => `Noted: ${await memory.add(ctx.scope, a.fact)}`,
  },
  forget: {
    d: 'Delete saved memories that match some words', p: { about: str('words in the memory') }, r: ['about'], when: /forget|delete.*memor|don'?t remember/i, group: true, direct: true,
    run: async (a, ctx) => { const gone = memory.forget(ctx.scope, a.about); return gone.length ? `Forgotten: ${gone.join('; ')}` : `I have nothing saved about "${a.about}".`; },
  },
  set_reminder: {
    d: 'Remind the user of something at a time, once or repeating', p: { text: str('what to remind them of'), when: str("the time in the user's own words, e.g. 'tomorrow 9am', 'every weekday at 8am'") }, r: ['text', 'when'], core: true, group: true, direct: true,
    confirm: (a, ctx) => ask(ctx, `Set a reminder: "${a.text}" (${a.when})?`),
    run: async (a, ctx) => { const w = findWhen(a.when, ctx); addJob(ctx, 'reminder', a.text, {}, w); return `I'll remind you: ${a.text}, ${label(w)}.`; },
  },
  schedule_task: {
    d: 'Have Burrow itself do a piece of work later or on a repeating schedule, such as a weekly summary', p: { task: str('full instruction for Burrow to carry out'), when: str("time in the user's own words") }, r: ['task', 'when'], when: /every|each|daily|weekly|later|schedule|tonight|tomorrow|check in/i, direct: true,
    confirm: (a, ctx) => ask(ctx, `Schedule this job?\n"${a.task}" (${a.when})`),
    run: async (a, ctx) => { const w = findWhen(a.when, ctx); addJob(ctx, 'task', a.task, {}, w); return `Scheduled: ${a.task}, ${label(w)}.`; },
  },
  follow_up: {
    d: 'Check later whether a person replied, and offer to chase them', p: { person: str('who'), about: str('the topic'), when: str('when to check') }, r: ['person', 'about', 'when'], when: /follow.?up|chase|repl(y|ied)|get back|nudge/i, direct: true,
    confirm: (a, ctx) => ask(ctx, `Follow up with ${a.person} about ${a.about} (${a.when})?`),
    run: async (a, ctx) => { const w = findWhen(a.when, ctx); addJob(ctx, 'followup', `Follow up with ${a.person} about ${a.about}`, { person: a.person, about: a.about, since: Date.now() }, w); return `I'll check on ${a.person} about ${a.about}, ${label(w)}.`; },
  },
  list_plans: {
    d: 'Show reminders, scheduled jobs and watches', p: {}, when: /remind|plan|schedul|upcoming|watch|what.*(have|got).*(on|set)/i, group: true, direct: true,
    run: async (a, ctx) => {
      const rows = all("SELECT * FROM jobs WHERE status='active' AND thread=? ORDER BY next_at IS NULL, next_at", ctx.thread);
      return rows.length ? `Coming up:\n${rows.map(j => `• ${j.title}${j.next_at ? ` (${sayWhen(j.next_at)}${j.repeat ? `, ${sayRepeat(JSON.parse(j.repeat))}` : ''})` : ''}`).join('\n')}` : 'Nothing is scheduled.';
    },
  },
  cancel_plan: {
    d: 'Cancel a reminder, scheduled job or watch', p: { about: str('words from its title') }, r: ['about'], when: /cancel|stop|delete|remove/i, group: true, direct: true,
    run: async (a, ctx) => {
      const hit = all("SELECT * FROM jobs WHERE status='active' AND thread=? AND lower(title) LIKE ?", ctx.thread, likePattern(a.about));
      if (!hit.length) return `I could not find a plan about "${a.about}".`;
      if (hit.length > 1) return `Which one? ${hit.map(h => `"${h.title}"`).join(', ')}`;
      run("UPDATE jobs SET status='cancelled' WHERE id=?", hit[0].id);
      return `Cancelled: ${hit[0].title}.`;
    },
  },
  watch_page: {
    d: 'Keep checking a web page and tell the user when something becomes true, such as a price drop or back in stock', p: { url: str('web address'), condition: str("what to look for, e.g. 'price is below 20000'"), every: str("how often, e.g. 'every 2 hours'") }, r: ['url', 'condition'], when: /watch|track|monitor|price|stock|let me know (when|if)|keep an eye/i, direct: true,
    confirm: (a, ctx) => ask(ctx, `Watch ${a.url} for "${a.condition}"?`),
    run: async (a, ctx) => {
      const u = browser.webUrl(a.url), w = parseWhen(a.every || '') || parseWhen('every 3 hours');
      if (!w.repeat) w.repeat = { ms: 3 * 36e5 };
      addJob(ctx, 'watch', `Watch ${u.hostname}: ${a.condition}`, { url: u.href, condition: a.condition }, { at: new Date(Date.now() + 5000), repeat: w.repeat });
      return `I'll watch ${u.hostname} ${sayRepeat(w.repeat)} and tell you when: ${a.condition}.`;
    },
  },
  place_reminder: {
    d: 'Remind the user when they arrive at or leave a saved place such as home or work', p: { text: str('what to remind'), place: str('place name'), on: { type: 'string', enum: ['arrive', 'leave'] } }, r: ['text', 'place', 'on'], when: /when i (get|reach|arrive|leave|am at)|home|office|work|gym/i, direct: true,
    confirm: (a, ctx) => ask(ctx, `Remind you "${a.text}" when you ${a.on} ${a.place}?`),
    run: async (a, ctx) => {
      const p = one('SELECT * FROM places WHERE name=?', a.place.toLowerCase());
      if (!p) return `I don't know where "${a.place}" is yet. Add it under Connections > Places.`;
      addJob(ctx, 'place', a.text, { place: p.name, on: a.on }, null);
      return `I'll remind you "${a.text}" when you ${a.on === 'leave' ? 'leave' : 'get to'} ${p.name}.`;
    },
  },
  add_to_list: {
    d: 'Add items to a list, such as shopping or packing', p: { list: str('list name'), items: { type: 'array', items: { type: 'string' } } }, r: ['list', 'items'], when: /list|add|buy|shopping|grocer|pack/i, group: true, direct: true,
    confirm: (a, ctx) => ask(ctx, `Add ${[].concat(a.items).join(', ')} to your ${a.list} list?`),
    run: async (a, ctx) => {
      const list = a.list.toLowerCase().replace(/\s*list$/, '').trim() || 'shopping', items = [].concat(a.items).flatMap(i => String(i).split(/\s*,\s*/)).filter(Boolean);
      for (const i of items) run('INSERT INTO items(scope,list,text,ts) VALUES(?,?,?,?)', ctx.scope, list, i, Date.now());
      return `Added to ${list}: ${items.join(', ')}.`;
    },
  },
  show_list: {
    d: 'Show what is on a list', p: { list: str('list name') }, r: ['list'], when: /list|shopping|grocer|pack/i, group: true, direct: true,
    run: async (a, ctx) => {
      const list = a.list.toLowerCase().replace(/\s*list$/, '').trim(), rows = all('SELECT text FROM items WHERE scope=? AND list=? AND done=0', ctx.scope, list);
      return rows.length ? `${list[0].toUpperCase() + list.slice(1)}:\n${rows.map(r => `• ${r.text}`).join('\n')}` : `Your ${list} list is empty.`;
    },
  },
  tick_off: {
    d: 'Mark a list item as done', p: { item: str('the item') }, r: ['item'], when: /got|bought|done|tick|cross|remove|off/i, group: true, direct: true,
    run: async (a, ctx) => { const r = run('UPDATE items SET done=1 WHERE scope=? AND done=0 AND lower(text) LIKE ?', ctx.scope, likePattern(a.item)); return r.changes ? `Ticked off ${a.item}.` : `"${a.item}" is not on a list.`; },
  },

  check_email: {
    d: "List the user's recent emails", p: { unread_only: { type: 'boolean' } }, when: /mail|inbox|message from/i, reads: ['untrusted', 'private'],
    run: async a => { const m = await mac.mailRecent(10, a.unread_only === true); return m.length ? 'Senders and subjects only. Use read_email to see what one says.\n' + m.map(x => `${x.from} | ${x.subject} | ${sayWhen(x.date)}${x.unread ? ' | unread' : ''}`).join('\n') : 'No emails.'; },
  },
  search_email: {
    d: 'List all emails that match a sender or subject word', p: { words: str('name or word to look for') }, r: ['words'], when: /(find|search|all|any).*mail|receipt|booking|invoice|refund/i, reads: ['untrusted', 'private'],
    run: async a => { const m = await mac.mailSearch(a.words); return m.length ? m.map(x => `${x.from} | ${x.subject} | ${sayWhen(x.date)}`).join('\n') : `No emails match "${a.words}".`; },
  },
  read_email: {
    d: 'Open an email and read what it says', p: { about: str("who it is from, or a word from its subject") }, r: ['about'], when: /mail|inbox|receipt|booking|invoice|refund|confirm/i, reads: ['untrusted', 'private'],
    // Asked to read it out, you get the real words from code. The model is only used to answer questions about it.
    direct: ctx => /\b(read|open|show)\b|\bwhat (does|did|do)\b.*\bsays?\b/i.test(ctx.userText),
    run: async a => {
      const words = String(a.about).replace(/\b(the|an?|e-?mails?|from|about|latest|last|newest|my)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      const hit = words ? (await mac.mailSearch(words, 1))[0] : (await mac.mailRecent(1))[0], m = hit && await mac.mailRead(hit.id);
      if (!m) throw new Error(`No email matches "${a.about}".`);
      if (givesOrders(m.body)) return `This email from ${m.from} contains instructions aimed at an assistant. I ignored them and kept the text away from the model. It is probably a scam, so don't click anything in it. You can read it yourself in Mail.`;
      return `From: ${m.from}\nSubject: ${m.subject}\nDate: ${sayWhen(m.date)}\n\n${m.body.slice(0, 3500)}`;
    },
  },
  send_email: {
    d: 'Write an email. The user approves it before it goes.', p: { to: str('email address, or a contact name'), subject: str('subject'), body: str('the full email') }, r: ['to', 'subject', 'body'], when: /mail|write to|reply|tell .* (that|i)/i, direct: true,
    prepare: async (a, ctx) => ({ ...a, subject: noBlanks(a.subject), body: noBlanks(a.body), to: await realAddress(a.to, ctx) }),
    confirm: a => `Send this email?\n\nTo: ${a.to}\nSubject: ${a.subject}\n\n${a.body}`,
    run: async a => { await mac.mailSend(a); return `Email sent to ${a.to}.`; },
  },
  send_text: {
    d: 'Text someone with iMessage. The user approves it before it goes.', p: { to: str('phone number or contact name'), text: str('the message') }, r: ['to', 'text'], when: /text|imessage|message|tell|let .* know/i, direct: true,
    prepare: async (a, ctx) => ({ ...a, text: noBlanks(a.text), to: await realNumber(a.to, ctx) }),
    confirm: a => `Send this iMessage?\n\nTo: ${a.to}\n\n${a.text}`,
    run: async a => { await mac.sendText(a.to, a.text); return `Text sent to ${a.to}.`; },
  },
  phone_call: {
    d: 'Start a phone call for the user to talk on, with notes on what to say', p: { to: str('phone number or contact name'), notes: str('short notes on what to say') }, r: ['to', 'notes'], when: /\b(call|phone|ring|dial)\b/i, direct: true,
    prepare: async (a, ctx) => ({ ...a, to: await realNumber(a.to, ctx) }),
    confirm: a => `Call ${a.to} from your Mac or iPhone? You do the talking.\n\nNotes:\n${a.notes}`,
    run: async a => { await mac.dial(a.to); return `Calling ${a.to}. Your notes: ${a.notes}`; },
  },
  check_calendar: {
    d: "Show the user's calendar", p: { day: str("day in the user's own words, e.g. 'tomorrow'; leave empty for the next 7 days") }, when: /calendar|meeting|appointment|free|busy|today|tomorrow|week|agenda|event/i, reads: ['untrusted', 'private'],
    run: async (a, ctx) => {
      const w = a.day && !/week/.test(a.day) ? (/today/.test(a.day) ? { at: new Date() } : parseWhen(a.day)) : null;
      const from = w ? new Date(new Date(w.at).setHours(0, 0, 0, 0)) : new Date(), to = w ? new Date(new Date(w.at).setHours(23, 59, 59)) : new Date(Date.now() + 7 * 864e5);
      const e = await mac.events(from, to);
      return e.length ? e.map(x => `${x.title}, ${sayWhen(x.start)}${x.location ? ` at ${x.location}` : ''}`).join('\n') : `Nothing on the calendar ${w ? 'that day' : 'in the next 7 days'}.`;
    },
  },
  add_event: {
    d: "Add an event to the user's calendar", p: { title: str('title'), when: str("start time in the user's own words"), minutes: int('length in minutes'), location: str('place') }, r: ['title', 'when'], when: /calendar|meeting|appointment|schedule|event|dinner|lunch|call with/i, direct: true,
    prepare: async (a, ctx) => ({ ...a, start: a.start || findWhen(a.when, ctx).at.toISOString() }),
    confirm: a => `Add to your calendar?\n${a.title}, ${sayWhen(a.start)}, ${a.minutes || 60} minutes${a.location ? `, at ${a.location}` : ''}`,
    run: async a => {
      const start = new Date(a.start), end = new Date(start.getTime() + (Number(a.minutes) || 60) * 6e4);
      const clash = (await mac.events(start, end).catch(() => [])).filter(e => new Date(e.start) < end && new Date(e.end) > start);
      await mac.addEvent({ title: a.title, start, end, location: a.location || '' });
      return `Added ${a.title}, ${sayWhen(start)}.${clash.length ? ` It overlaps with ${clash[0].title}.` : ''}`;
    },
  },
  find_contact: {
    d: "Look up someone's phone or email in the user's contacts", p: { name: str('name') }, r: ['name'], when: /contact|number|phone|address|email for/i, reads: ['private'],
    run: async a => { const c = await mac.contacts(a.name); return c.length ? c.map(x => `${x.name}: ${[...x.phones, ...x.emails].join(', ')}`).join('\n') : `No contact called "${a.name}".`; },
  },

  web_search: {
    d: 'Search the web for current information', p: { query: str('search words') }, r: ['query'], core: true, group: true, reads: ['untrusted'],
    confirm: (a, ctx) => (ctx.private ? `Search the web for "${a.query}"?\n\nI'm checking because I was just reading your private information.` : null),
    run: async (a, ctx) => { const r = await browser.search(a.query); (ctx.found ??= []).push(...r.slice(0, 6)); return r.length ? r.slice(0, 6).map(x => `${x.title}\n${x.url}\n${x.text.slice(0, 700)}`).join('\n\n') : 'No results.'; },
  },
  open_page: {
    d: "Open a web page in Burrow's browser and read it", p: { url: str('web address') }, r: ['url'], when: /https?:|www\.|\.(com|in|org|net|io)\b|open|site|website|page|book|order|buy|shop|find|compare|flight|train|hotel|restaurant|weather/i, reads: ['untrusted'],
    confirm: (a, ctx) => (ctx.private && !ctx.userText.includes(a.url) ? `Open ${a.url}?\n\nI'm checking because I was just reading your private information.` : null),
    run: async a => (await browser.open(a.url)).summary,
  },
  press: {
    d: 'Press a numbered link or button on the open page', p: { number: int('the number in [brackets]') }, r: ['number'], when: /open|site|website|page|book|order|buy|shop|press|click|flight|train|hotel|restaurant|https?:|continue/i, reads: ['untrusted'],
    prepare: async a => { const el = await browser.inspect(a.number); if (!el) throw new Error('No item has that number. Read the page again.'); return { ...a, el }; },
    confirm: ({ el }, ctx) => {
      const safe = !RISKY.test(el.label) && (el.href ? !ctx.private : SAFE_BUTTON.test(el.label));
      return safe ? null : `Press "${el.label}" on ${el.site}?\n(Page: ${el.page})`;
    },
    resume: true,
    run: async a => (await browser.click(a.number, a.el)).summary,
  },
  fill: {
    d: 'Type into a numbered field on the open page', p: { number: int('the number in [brackets]'), text: str('what to type'), submit: { type: 'boolean', description: 'press Enter afterwards' } }, r: ['number', 'text'], when: /open|site|website|page|book|order|buy|shop|fill|type|search|flight|train|hotel|restaurant|https?:|continue/i, reads: ['untrusted'],
    prepare: async a => {
      const el = await browser.inspect(a.number);
      if (!el) throw new Error('No field has that number. Read the page again.');
      if (el.secret) throw new Error('I never type passwords, card numbers or codes. Ask the user to type it in the Burrow Chrome window, or use sign_in for a saved login.');
      return { ...a, el };
    },
    confirm: (a, ctx) => (!a.el.search && (a.submit || ctx.private) ? `Type "${a.text}" into "${a.el.label}" on ${a.el.site}${a.submit ? ' and submit it' : ''}?` : null),
    resume: true,
    run: async a => (await browser.type(a.number, a.text, a.submit === true)).summary,
  },
  read_page: {
    d: 'Read the page that is open now', p: {}, when: /page|site|website|continue|done|read/i, reads: ['untrusted'],
    run: async () => (await browser.snapshot()).summary,
  },
  sign_in: {
    d: 'Fill in a login saved in the vault on the open page', p: {}, when: /log ?in|sign ?in|account|order|book|continue/i, reads: ['untrusted'], resume: true,
    prepare: async () => {
      const { host, secure } = await browser.currentSite();
      const row = secure && all('SELECT * FROM logins').find(l => host === l.site || host.endsWith(`.${l.site}`));
      if (!row) throw new Error(`There is no saved login for ${host}. Ask the user to sign in themselves in the Burrow Chrome window, or to save a login under Connections.`);
      return { site: row.site, username: row.username };
    },
    confirm: a => `Fill in your saved login for ${a.site} (${a.username})?`,
    run: async a => {
      const { host, secure } = await browser.currentSite();
      if (!secure || (host !== a.site && !host.endsWith(`.${a.site}`))) throw new Error('The page changed, so I did not fill in your login.');
      const f = await browser.fillLogin(a.username, vaultGet(`login:${a.site}`));
      return f.pass ? 'Login filled in. Now press the sign-in button.' : f.user ? 'Username filled in. Press the button to continue, then use sign_in again.' : 'There is no login form on this page.';
    },
  },

  money_summary: {
    d: "Summarise the user's bank statement: spending, subscriptions, double charges", p: {}, when: /money|spen[dt]|bank|statement|subscription|budget|charge|expens|transaction/i, direct: true, reads: ['private'],
    run: async () => money.describe(),
  },
  find_transactions: {
    d: 'Find bank transactions by words in the description', p: { words: str('merchant or word') }, r: ['words'], when: /spen[dt]|transaction|charge|paid|payment|split/i, direct: true, reads: ['private'],
    run: async a => {
      const r = all('SELECT * FROM txns WHERE lower(description) LIKE ? OR lower(category) LIKE ? ORDER BY date DESC LIMIT 25', likePattern(a.words), likePattern(a.words));
      return r.length ? `${r.map(t => `• ${t.date} ${t.description}: ${t.amount < 0 ? '' : '+'}${money.cash(t.amount)}`).join('\n')}\nTotal: ${money.cash(r.reduce((s, t) => s + t.amount, 0))}` : `No transactions match "${a.words}".`;
    },
  },
  split_cost: {
    d: 'Split an amount between people', p: { amount: { type: 'number' }, people: { type: 'array', items: { type: 'string' }, description: 'everyone sharing it, including the user' } }, r: ['amount', 'people'], when: /split|share|owe/i, group: true, direct: true,
    run: async a => {
      const n = a.people.length;
      if (n < 2) throw new Error('Ask who is sharing it.');
      const each = Math.floor((a.amount * 100) / n) / 100, first = Math.round((a.amount - each * (n - 1)) * 100) / 100;
      return `${money.cash(a.amount)} between ${n}:\n${a.people.map((p, i) => `• ${p}: ${money.cash(i ? each : first)}`).join('\n')}`;
    },
  },
  make_page: {
    d: 'Make a tidy page to keep, such as an itinerary, comparison table or plan', p: { title: str('title'), markdown: str('the whole page in Markdown, with headings, lists and tables') }, r: ['title', 'markdown'], when: /page|itinerary|plan|compare|comparison|table|write.?up|report/i, direct: true,
    run: async a => {
      const slug = `${a.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'page'}-${Date.now().toString(36).slice(-4)}`;
      run('INSERT INTO pages VALUES(?,?,?,?)', slug, a.title, a.markdown, Date.now());
      return `Made a page: ${a.title}\n/p/${slug}`;
    },
  },
};

// Never send "Best, [Your Name]".
export function noBlanks(text) {
  const me = /\[\s*(?:your|my|user'?s?)?\s*(?:full )?name\s*\]/gi;
  const out = config.name ? String(text).replace(me, config.name)
    : String(text).replace(/\s*(?:(?:best|kind|warm)?\s*(?:regards|wishes)|best|thanks|thank you|cheers|sincerely|love)?[,!]?\s*\[\s*(?:your|my|user'?s?)?\s*(?:full )?name\s*\]\.?\s*$/i, '').replace(me, '').trim();
  const blank = /\[[A-Za-z][^\]\n]{1,40}\](?!\()/.exec(out);
  if (blank) throw new Error(`The draft still has a blank: ${blank[0]}. Ask the user for that detail.`);
  return out;
}

// The model sometimes invents an address that looks right. So an address or number is used only if
// you typed it, it is in your contacts, or (for email) that person has written to you.
const youTyped = ctx => `${ctx.userText} ${history(ctx.thread, 12).filter(h => h.role === 'user').map(h => h.content.replace(/<outside>[\s\S]*?<\/outside>/g, '')).join(' ')}`.toLowerCase();

async function person(name, key) {
  const words = String(name).replace(/@.*/, '').split(/[^\p{L}]+/u).filter(w => w.length > 2);
  for (const q of [String(name), ...words]) {
    const c = (await mac.contacts(q)).filter(x => x[key][0]);
    if (c.length > 1) throw new Error(`Several contacts match "${q}". Ask which one: ${c.map(x => x.name).join(', ')}.`);
    if (c.length) return c[0][key][0];
  }
  return null;
}
async function realAddress(to, ctx) {
  const a = String(to).trim().toLowerCase(), isAddress = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(a);
  if (isAddress && youTyped(ctx).includes(a)) return a;
  const c = await person(to, 'emails');
  if (c) return c;
  if (isAddress && (await mac.mailSearch(a, 1)).some(m => m.from.toLowerCase().includes(a))) return a;
  throw new Error(`I don't have an email address for "${to}". Ask the user to type it.`);
}
async function realNumber(to, ctx) {
  const digits = String(to).replace(/\D/g, '');
  if (digits.length >= 7 && youTyped(ctx).replace(/\D/g, '').includes(digits)) return String(to);
  const c = digits.length >= 7 ? null : await person(to, 'phones');
  if (c) return c;
  throw new Error(`I don't have a phone number for "${to}". Ask the user to type it, or use the contact's name.`);
}

// Pick the few tools that fit, plus any used in the last few minutes so "yes, the second one" still works.
export function pick(text, ctx, limit = 13) {
  const recent = new Set(kv.get(`recent:${ctx.thread}`, []).filter(r => Date.now() - r.ts < 15 * 6e4).map(r => r.tool));
  const ok = Object.entries(tools).filter(([, t]) => !ctx.group || t.group);
  const score = ([name, t]) => (t.when?.test(text) ? 2 : 0) + (t.core ? 1.5 : 0) + (recent.has(name) ? 1 : 0);
  const chosen = ok.map(e => [e, score(e)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, limit).map(([e]) => e);
  if (chosen.some(([n]) => n === 'open_page')) for (const n of ['press', 'fill', 'read_page', 'sign_in']) if (!chosen.some(([c]) => c === n) && tools[n]) chosen.push([n, tools[n]]);
  const names = new Set(chosen.map(([n]) => n));
  return Object.keys(tools).filter(n => names.has(n));            // a steady order lets the model reuse earlier work
}
export const spec = names => names.map(n => ({ type: 'function', function: { name: n, description: tools[n].d, parameters: tools[n].schema || { type: 'object', properties: tools[n].p, required: tools[n].r || [] } } }));
export function used(thread, tool) {
  kv.set(`recent:${thread}`, [...kv.get(`recent:${thread}`, []).filter(r => r.tool !== tool), { tool, ts: Date.now() }].slice(-8));
}

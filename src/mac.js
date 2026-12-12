// Mail, Calendar, Contacts and Messages, through the apps already on this Mac,
// so there is no extra account to sign in to.
import { spawn } from 'node:child_process';
import { readFileSync, appendFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { HOME } from './config.js';

const fakePath = process.env.BURROW_FAKE_MAC; // the tests use a made-up mailbox instead of yours
const fake = fakePath ? JSON.parse(readFileSync(fakePath, 'utf8')) : null;
const record = (kind, data) => appendFileSync(fakePath + '.out', JSON.stringify({ kind, ...data }) + '\n');

// The script goes in on stdin and values go in as arguments, so text can never run as code.
export function jxa(body, args = [], timeout = 90_000) {
  return new Promise((resolve, reject) => {
    const p = spawn('osascript', ['-l', 'JavaScript', '-', ...args.map(String)]);
    let out = '', err = '';
    const t = setTimeout(() => { p.kill(); reject(new Error('That Mac app took too long to answer.')); }, timeout);
    p.stdout.on('data', d => (out += d));
    p.stderr.on('data', d => (err += d));
    p.on('close', code => {
      clearTimeout(t);
      if (code === 0) { try { resolve(out.trim() ? JSON.parse(out) : null); } catch { resolve(out.trim()); } }
      else if (/-1743|not authori[sz]ed/i.test(err)) reject(new Error('macOS is blocking this. Allow it in System Settings > Privacy & Security > Automation.'));
      else reject(new Error(err.trim().slice(0, 300) || 'The Mac app returned an error.'));
    });
    p.stdin.end(`function run(argv){ ${body} }`);
  });
}

export async function mailRecent(n = 15, unreadOnly = false) {
  if (fake) return fake.mail.filter(m => !unreadOnly || m.unread).slice(0, n).map(({ body, ...m }) => m);
  return jxa(`
    const box = Application('Mail').inbox, n = Number(argv[0]), only = argv[1] === 'true', out = [];
    const total = Math.min(box.messages.length, only ? n * 6 : n);
    for (let i = 0; i < total && out.length < n; i++) {
      const m = box.messages[i], read = m.readStatus();
      if (only && read) continue;
      out.push({ id: m.id(), from: m.sender(), subject: m.subject(), date: m.dateReceived().toISOString(), unread: !read });
    }
    return JSON.stringify(out);`, [n, unreadOnly]);
}

export async function mailRead(id) {
  if (fake) return fake.mail.find(m => String(m.id) === String(id)) || null;
  return jxa(`
    const hit = Application('Mail').inbox.messages.whose({ id: Number(argv[0]) })();
    if (!hit.length) return 'null';
    const m = hit[0];
    return JSON.stringify({ id: m.id(), from: m.sender(), subject: m.subject(), date: m.dateReceived().toISOString(), body: String(m.content()).slice(0, 6000) });`, [id]);
}

export async function mailSearch(q, n = 8) {
  if (fake) {
    const s = q.toLowerCase();
    return fake.mail.filter(m => `${m.from} ${m.subject} ${m.body}`.toLowerCase().includes(s)).slice(0, n).map(({ body, ...m }) => m);
  }
  return jxa(`
    const hit = Application('Mail').inbox.messages.whose({ _or: [{ subject: { _contains: argv[0] } }, { sender: { _contains: argv[0] } }] })().slice(0, Number(argv[1]));
    return JSON.stringify(hit.map(m => ({ id: m.id(), from: m.sender(), subject: m.subject(), date: m.dateReceived().toISOString(), unread: !m.readStatus() })));`, [q, n]);
}

export async function mailSend({ to, subject, body }) {
  if (fake) return record('mail', { to, subject, body });
  await jxa(`
    const Mail = Application('Mail');
    const msg = Mail.OutgoingMessage({ subject: argv[1], content: argv[2], visible: false });
    Mail.outgoingMessages.push(msg);
    msg.toRecipients.push(Mail.Recipient({ address: argv[0] }));
    if (!msg.send()) throw new Error('Mail did not send it.');
    return 'true';`, [to, subject, body]);
}

export async function events(from, to) {
  if (fake) return fake.events.filter(e => new Date(e.end) >= from && new Date(e.start) <= to).sort((a, b) => a.start.localeCompare(b.start));
  return jxa(`
    const a = new Date(argv[0]), b = new Date(argv[1]), out = [];
    for (const c of Application('Calendar').calendars())
      for (const e of c.events.whose({ _and: [{ startDate: { _greaterThan: a } }, { startDate: { _lessThan: b } }] })())
        out.push({ title: e.summary(), start: e.startDate().toISOString(), end: e.endDate().toISOString(), location: e.location() || '', calendar: c.name() });
    return JSON.stringify(out.sort((x, y) => x.start.localeCompare(y.start)).slice(0, 60));`, [from.toISOString(), to.toISOString()]);
}

export async function addEvent({ title, start, end, location = '' }) {
  if (fake) {
    fake.events.push({ title, start: start.toISOString(), end: end.toISOString(), location });
    return record('event', { title, start, end, location });
  }
  await jxa(`
    const Cal = Application('Calendar');
    const cal = Cal.calendars.whose({ writable: true })()[0];
    if (!cal) throw new Error('No calendar here can be edited.');
    cal.events.push(Cal.Event({ summary: argv[0], startDate: new Date(argv[1]), endDate: new Date(argv[2]), location: argv[3] }));
    return 'true';`, [title, start.toISOString(), end.toISOString(), location]);
}

export async function contacts(q) {
  if (fake) return fake.contacts.filter(c => c.name.toLowerCase().includes(q.toLowerCase()));
  return jxa(`
    return JSON.stringify(Application('Contacts').people.whose({ name: { _contains: argv[0] } })().slice(0, 5)
      .map(p => ({ name: p.name(), phones: p.phones().map(x => x.value()), emails: p.emails().map(x => x.value()) })));`, [q]);
}

export async function sendText(to, text) {
  if (fake) return record('imessage', { to, text });
  await jxa(`
    const M = Application('Messages');
    const acc = M.accounts.whose({ serviceType: 'iMessage' })()[0];
    M.send(argv[1], { to: acc.participants.byId(acc.id() + ':' + argv[0]) });
    return 'true';`, [to, text]);
}

export async function dial(number) {
  if (fake) return record('call', { number });
  spawn('open', [`tel:${number.replace(/[^\d+]/g, '')}`]);
}

export function notify(title, text) {
  if (fake) return;
  jxa(`const a = Application.currentApplication(); a.includeStandardAdditions = true; a.displayNotification(argv[1], { withTitle: argv[0] }); return 'true';`,
    [title, text.slice(0, 200)], 8000).catch(() => {});
}

export const pdfText = path => jxa(`
  ObjC.import('PDFKit');
  const d = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));
  if (d.isNil()) throw new Error('That PDF could not be opened.');
  return JSON.stringify(ObjC.unwrap(d.string) || '');`, [path]);

// The Mac's built-in text recognition. Takes about a second, where the picture model can take minutes on 8 GB.
export async function pictureText(base64) {
  const path = join(HOME, 'files', `ocr-${randomUUID()}`);
  writeFileSync(path, Buffer.from(base64, 'base64'), { mode: 0o600 });
  try {
    return await jxa(`
      ObjC.import('Vision');
      const req = $.VNRecognizeTextRequest.alloc.init;
      req.recognitionLevel = 0;
      const handler = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(argv[0]), $({}));
      if (!handler.performRequestsError($([req]), null)) return '""';
      const out = [], r = req.results;
      for (let i = 0; i < r.count; i++) out.push(ObjC.unwrap(r.objectAtIndex(i).topCandidates(1).objectAtIndex(0).string));
      return JSON.stringify(out.join('\\n'));`, [path], 30_000);
  } finally { rmSync(path, { force: true }); }
}

// A sleeping Mac cannot answer. This holds it awake on mains power only, and ends with Burrow.
let awake = null;
export function stayAwake(on) {
  if (!on) { awake?.kill(); awake = null; return; }
  if (awake || fake) return;
  awake = spawn('caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' });
  awake.on('error', () => { awake = null; });
}

// Files people send, from the web app, WhatsApp or Telegram. All of it is read on this Mac.
import { writeFileSync, rmSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { HOME } from './config.js';
import { one } from './db.js';
import * as mac from './mac.js';
import * as money from './money.js';

const PICTURE = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
const outside = (kind, name, words) => `\n\nThe user attached the ${kind} "${name}". It says:\n<outside>\n${words.replace(/<\/?outside>/gi, '').slice(0, 6000)}\n</outside>`;

// `docs` is what the files say. It is kept apart from what the user typed, because someone else may have written it.
export async function readFiles(files, { group = false } = {}) {
  const images = []; let docs = '', request = '';
  for (const f of files.slice(0, 4)) {
    const name = basename(String(f.name || 'file')).replace(/["<>\n]/g, '').slice(0, 80), ext = extname(name).toLowerCase(), type = String(f.type || '').split(';')[0];
    if (PICTURE[type]) {
      const file = randomUUID() + PICTURE[type];
      writeFileSync(join(HOME, 'files', file), f.data, { mode: 0o600 });
      images.push({ file, base64: f.data.toString('base64') });
    } else if (ext === '.csv' && !group) {
      const n = money.importCSV(f.data.toString('utf8'), name);
      request += ` I added ${n} transactions from a bank statement. Show me the money summary.`;
    } else if (ext === '.pdf' || type === 'application/pdf') {
      const p = join(HOME, 'files', `${randomUUID()}.pdf`);
      writeFileSync(p, f.data, { mode: 0o600 });
      try { docs += outside('PDF', name, (await mac.pdfText(p)) || '(no readable text; it may be a scan)'); } finally { rmSync(p, { force: true }); }
    } else if (['.txt', '.md'].includes(ext)) docs += outside('file', name, f.data.toString('utf8'));
    else throw Object.assign(new Error(group ? 'In a group I can open pictures, PDFs and text files.' : 'I can open pictures, PDFs, text files and bank CSVs.'), { status: 400 });
  }
  return { images, docs, request: request.trim() };
}

// Links to Burrow's own pages only open on the Mac, so chats get the page itself.
export const forChat = text => text.replace(/\/p\/([\w-]+)/g, (link, slug) => one('SELECT body FROM pages WHERE slug=?', slug)?.body ?? link);

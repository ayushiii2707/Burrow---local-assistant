// Long-term memory. You can see and delete every entry. Group chats get their own, separate from yours.
import { all, run } from './db.js';
import { embed, cosine } from './llm.js';

const ALL = 25; // up to this many are simply always included, so no second model has to load
const vec = blob => new Float32Array(new Uint8Array(blob).buffer);
const words = s => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !['the', 'user', 'and', 'that'].includes(w)));

export async function add(scope, text) {
  text = String(text).trim().slice(0, 400);
  if (!text) throw new Error('There was nothing to save.');
  const mine = words(text);
  const twin = all('SELECT * FROM memories WHERE scope=?', scope).find(m => {
    const other = words(m.text), shared = [...mine].filter(w => other.has(w)).length;
    return shared && shared === mine.size && shared === other.size;
  });
  if (twin) run('UPDATE memories SET text=?, vec=NULL, ts=? WHERE id=?', text, Date.now(), twin.id);
  else run('INSERT INTO memories(scope,text,ts) VALUES(?,?,?)', scope, text, Date.now());
  return text;
}

export async function recall(scope, query, n = 12) {
  const rows = all('SELECT * FROM memories WHERE scope=? ORDER BY id', scope);
  if (rows.length <= ALL) return rows.map(r => r.text);
  try {
    for (const r of rows) if (!r.vec) { r.vec = Buffer.from((await embed(r.text)).buffer); run('UPDATE memories SET vec=? WHERE id=?', r.vec, r.id); }
    const q = await embed(query);
    return rows.map(r => [r.text, cosine(q, vec(r.vec))]).sort((a, b) => b[1] - a[1]).slice(0, n).map(r => r[0]);
  } catch { return rows.slice(-n).map(r => r.text); }
}

export function forget(scope, about) {
  const want = [...words(about)];
  const hit = all('SELECT * FROM memories WHERE scope=?', scope).filter(m => want.length && want.every(w => m.text.toLowerCase().includes(w)));
  for (const m of hit) run('DELETE FROM memories WHERE id=?', m.id);
  return hit.map(m => m.text);
}

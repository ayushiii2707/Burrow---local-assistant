import { DatabaseSync } from 'node:sqlite';
import { chmodSync } from 'node:fs';
import { join } from 'node:path';
import { HOME } from './config.js';

const path = join(HOME, 'burrow.db');
export const db = new DatabaseSync(path);
chmodSync(path, 0o600);
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA secure_delete=ON;
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS messages(id INTEGER PRIMARY KEY, thread TEXT, role TEXT, content TEXT, meta TEXT, ts INTEGER);
CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread, id);
CREATE TABLE IF NOT EXISTS memories(id INTEGER PRIMARY KEY, scope TEXT, text TEXT, vec BLOB, ts INTEGER);
CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY, thread TEXT, kind TEXT, title TEXT, data TEXT, repeat TEXT, next_at INTEGER, status TEXT DEFAULT 'active', last TEXT, ts INTEGER);
CREATE TABLE IF NOT EXISTS approvals(id INTEGER PRIMARY KEY, thread TEXT, tool TEXT, args TEXT, summary TEXT, status TEXT DEFAULT 'pending', result TEXT, goal TEXT, ts INTEGER);
CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY, scope TEXT, list TEXT, text TEXT, done INTEGER DEFAULT 0, ts INTEGER);
CREATE TABLE IF NOT EXISTS places(id INTEGER PRIMARY KEY, name TEXT UNIQUE, lat REAL, lon REAL, radius REAL, inside INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS txns(id INTEGER PRIMARY KEY, date TEXT, description TEXT, amount REAL, category TEXT, source TEXT);
CREATE TABLE IF NOT EXISTS pages(slug TEXT PRIMARY KEY, title TEXT, body TEXT, ts INTEGER);
CREATE TABLE IF NOT EXISTS logins(site TEXT PRIMARY KEY, username TEXT);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, ts INTEGER, thread TEXT, tool TEXT, args TEXT, outcome TEXT);
`);

const cache = new Map();
const q = sql => { if (!cache.has(sql)) cache.set(sql, db.prepare(sql)); return cache.get(sql); };
export const all = (sql, ...a) => q(sql).all(...a);
export const one = (sql, ...a) => q(sql).get(...a);
export const run = (sql, ...a) => q(sql).run(...a);

export const kv = {
  get: (k, d = null) => { const r = one('SELECT value FROM kv WHERE key=?', k); return r ? JSON.parse(r.value) : d; },
  set: (k, v) => run('INSERT INTO kv VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v)),
};

export function addMessage(thread, role, content, meta = {}) {
  const ts = Date.now();
  const { lastInsertRowid } = run('INSERT INTO messages(thread,role,content,meta,ts) VALUES(?,?,?,?,?)', thread, role, content, JSON.stringify(meta), ts);
  return { id: Number(lastInsertRowid), thread, role, content, meta, ts };
}
export const history = (thread, n = 12) =>
  all('SELECT * FROM messages WHERE thread=? ORDER BY id DESC LIMIT ?', thread, n).reverse().map(m => ({ ...m, meta: JSON.parse(m.meta) }));
export const audit = (thread, tool, args, outcome) =>
  run('INSERT INTO audit(ts,thread,tool,args,outcome) VALUES(?,?,?,?,?)', Date.now(), thread, tool, JSON.stringify(args).slice(0, 2000), String(outcome).slice(0, 500));

// Passwords and channel keys live in the macOS Keychain.
// They are never shown to the model, written to the database, or put in a log.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { HOME } from './config.js';

const fileMode = process.env.BURROW_VAULT === 'file'; // used by the tests only
const FILE = join(HOME, 'test-vault.json');
const load = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {});
const safe = name => { if (!/^[\w.:@-]{1,120}$/.test(name)) throw new Error('That name has characters I cannot store.'); return name; };

export function vaultSet(name, value) {
  safe(name);
  if (fileMode) return writeFileSync(FILE, JSON.stringify({ ...load(), [name]: value }), { mode: 0o600 });
  // Sent over stdin as hex, so the value never appears in the process list.
  const hex = Buffer.from(value, 'utf8').toString('hex');
  spawnSync('security', ['-i'], { input: `add-generic-password -U -a burrow -s "burrow:${name}" -X ${hex}\n` });
  if (vaultGet(name) !== value) throw new Error('The Keychain did not accept that.');
}

export function vaultGet(name) {
  safe(name);
  if (fileMode) return load()[name] ?? null;
  const r = spawnSync('security', ['find-generic-password', '-a', 'burrow', '-s', `burrow:${name}`, '-g'], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const m = /^password: (?:0x([0-9A-F]+)\s*)?(?:"([\s\S]*)")?\s*$/m.exec(r.stderr);
  if (!m) return null;
  return m[1] ? Buffer.from(m[1], 'hex').toString('utf8') : m[2] ?? '';
}

export function vaultDelete(name) {
  safe(name);
  if (fileMode) { const s = load(); delete s[name]; return writeFileSync(FILE, JSON.stringify(s)); }
  spawnSync('security', ['delete-generic-password', '-a', 'burrow', '-s', `burrow:${name}`]);
}

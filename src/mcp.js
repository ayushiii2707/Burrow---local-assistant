// Plug-ins: connects to MCP servers that run on this computer, listed under "mcp" in config.json.
// Every plug-in action asks you first unless you list it in that server's "autoApprove".
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { tools } from './tools.js';

const running = [];
export const status = {};

function connect(name, { command, args = [], env = {} }) {
  const p = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
  running.push(p);
  let id = 1, buf = '';
  const waiting = new Map();
  const fail = e => { for (const w of waiting.values()) w.reject(e); waiting.clear(); };
  p.on('error', () => fail(new Error(`The "${name}" plug-in would not start.`)));
  p.on('close', () => { status[name] = 'stopped'; fail(new Error(`The "${name}" plug-in stopped.`)); });
  p.stdin.on('error', () => {});
  p.stdout.on('data', d => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      const w = waiting.get(m.id);
      if (w) { waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result); }
    }
  });
  const write = m => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  const request = (method, params = {}) => new Promise((resolve, reject) => {
    const n = id++;
    const t = setTimeout(() => { waiting.delete(n); reject(new Error(`The "${name}" plug-in did not answer.`)); }, 60_000);
    waiting.set(n, { resolve: v => { clearTimeout(t); resolve(v); }, reject: e => { clearTimeout(t); reject(e); } });
    write({ id: n, method, params });
  });
  return { request, notify: method => write({ method }) };
}

export async function startPlugins() {
  for (const [name, server] of Object.entries(config.mcp)) {
    try {
      const c = connect(name, server);
      await c.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'burrow', version: '0.1.0' } });
      c.notify('notifications/initialized');
      const { tools: list } = await c.request('tools/list');
      for (const t of list) {
        const auto = server.autoApprove?.includes(t.name);
        tools[`${name}_${t.name}`.replace(/\W/g, '_')] = {
          d: (t.description || t.name).slice(0, 200), schema: t.inputSchema, r: t.inputSchema?.required, reads: ['untrusted', 'private'],
          when: new RegExp([name, ...t.name.split(/\W|_/)].filter(w => w.length > 2).map(w => w.replace(/[^\w]/g, '')).join('|') || name, 'i'),
          confirm: a => (auto ? null : `Let the "${name}" plug-in run "${t.name}"?\n\n${JSON.stringify(a, null, 2).slice(0, 1500)}`),
          run: async a => {
            const r = await c.request('tools/call', { name: t.name, arguments: a });
            const text = (r.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n').slice(0, 4000);
            if (r.isError) throw new Error(text || 'The plug-in reported an error.');
            return text || 'Done.';
          },
        };
      }
      status[name] = `${list.length} tools`;
    } catch (e) { status[name] = e.message; }
  }
}
process.on('exit', () => running.forEach(p => p.kill()));

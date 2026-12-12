import { mkdirSync, readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

export const HOME = process.env.BURROW_HOME || join(homedir(), '.burrow');
mkdirSync(join(HOME, 'files'), { recursive: true, mode: 0o700 });
chmodSync(HOME, 0o700);

const FILE = join(HOME, 'config.json');
const defaults = {
  port: 4747,
  lan: false,                       // true = reachable from your phone on home Wi-Fi
  token: randomBytes(18).toString('base64url'),
  locationToken: randomBytes(18).toString('base64url'),
  ollama: 'http://127.0.0.1:11434',
  chatModel: 'granite4.1:3b',
  visionModel: 'qwen2.5vl:3b',
  embedModel: 'qwen3-embedding:0.6b',
  contextTokens: 8192,
  name: '',                         // what Burrow calls you
  quietFrom: 22, quietTo: 7,        // no proactive messages between these hours
  morningBrief: '08:00',            // '' turns it off
  watchMail: false,
  watchCalendar: false,
  browserVisible: true,
  stayAwake: false,                 // keep this Mac awake while it is plugged in
  betterSearch: true,               // true = Parallel (free, no account); false = DuckDuckGo in Burrow's browser
  searchApi: 'https://mcp.parallel.ai/mcp',
  searchUrl: '',                    // your own SearXNG address, used instead of either
  telegramOwner: '',
  telegramApi: 'https://api.telegram.org',
  whatsappApi: 'https://api.whatsapp.com/agent/v1',
  homeThread: 'web',                // where proactive messages go
  mcp: {},                          // { name: { command, args, env, autoApprove: [] } }
};

export const config = { ...defaults, ...(existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}) };
if (process.env.BURROW_PORT) config.port = Number(process.env.BURROW_PORT);

export function saveConfig(patch = {}) {
  Object.assign(config, patch);
  writeFileSync(FILE, JSON.stringify(config, null, 2), { mode: 0o600 });
}
if (!existsSync(FILE)) saveConfig();

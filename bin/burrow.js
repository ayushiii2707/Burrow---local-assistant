#!/usr/bin/env -S node --no-warnings
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) { console.error(`Burrow needs Node 22.13 or newer. You have ${process.versions.node}.`); process.exit(1); }

const cmd = process.argv[2] || 'start';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LABEL = process.env.BURROW_LABEL || 'local.burrow';          // the tests use another name and folder
const PLIST = join(process.env.BURROW_AGENTS || join(homedir(), 'Library/LaunchAgents'), `${LABEL}.plist`);
const job = `gui/${process.getuid()}/${LABEL}`;
const { HOME, config, saveConfig } = await import('../src/config.js');
const link = () => `http://127.0.0.1:${config.port}/#${config.token}`;

if (cmd === 'start') {
  if (process.argv.includes('--lan')) saveConfig({ lan: true });
  if (process.argv.includes('--no-lan')) saveConfig({ lan: false });
  const { ensureOllama, installedModels } = await import('../src/llm.js');
  const { startServer, addresses } = await import('../src/server.js');
  const { startScheduler } = await import('../src/scheduler.js');
  const { startPlugins } = await import('../src/mcp.js');
  const telegram = await import('../src/channels/telegram.js'), whatsapp = await import('../src/channels/whatsapp.js'), twilio = await import('../src/channels/twilio.js');
  if (await ensureOllama()) {
    const have = await installedModels();
    for (const m of [config.chatModel, config.visionModel, config.embedModel]) if (!have.includes(m) && !have.includes(`${m}:latest`)) console.log(`Missing model. Run:  ollama pull ${m}`);
  } else console.log('Ollama is not running. Install it from https://ollama.com, then start Burrow again.');
  try { await startServer(); } catch (e) { console.error(e.code === 'EADDRINUSE' ? `Burrow is already running, or port ${config.port} is taken.` : e.message); process.exit(1); }
  (await import('../src/mac.js')).stayAwake(config.stayAwake);
  startScheduler(); startPlugins(); telegram.start(); whatsapp.start(); twilio.start();
  console.log(`\nBurrow is running. Open:\n  ${link()}\n`);
  if (config.lan) for (const a of addresses()) console.log(`On your phone (same Wi-Fi):\n  http://${a}:${config.port}/#${config.token}\n`);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0));
} else if (cmd === 'open') {
  const up = () => fetch(`http://127.0.0.1:${config.port}/`, { signal: AbortSignal.timeout(1000) }).then(r => r.ok, () => false);
  let ready = await up();
  for (let i = 0; i < 60 && !ready; i++) { await new Promise(r => setTimeout(r, 500)); ready = await up(); }   // it may still be starting
  if (!ready) { console.error(`Burrow is not running. Start it with "npm start", or look in ${join(HOME, 'burrow.log')}.`); process.exit(1); }
  if (process.env.BURROW_NO_BROWSER) console.log('Burrow is ready.'); else spawn('open', [link()]);
} else if (cmd === 'models') {                                                // the installer asks which ones are missing
  const { ensureOllama, installedModels } = await import('../src/llm.js');
  if (!await ensureOllama()) { console.error('Ollama did not start. Open it once, then try again.'); process.exit(1); }
  const have = await installedModels();
  console.log([config.chatModel, config.visionModel, config.embedModel].filter(m => !have.includes(m) && !have.includes(`${m}:latest`)).join('\n'));
} else if (cmd === 'install') {
  const x = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  mkdirSync(dirname(PLIST), { recursive: true });
  writeFileSync(PLIST, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array><string>${x(process.execPath)}</string><string>--no-warnings</string><string>${x(join(root, 'bin/burrow.js'))}</string><string>start</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>${Object.entries(process.env).filter(([k]) => /^BURROW_(HOME|PORT|VAULT|FAKE_MAC)$/.test(k)).map(([k, v]) => `<key>${k}</key><string>${x(v)}</string>`).join('')}</dict>
<key>StandardErrorPath</key><string>${x(join(HOME, 'burrow.log'))}</string>
</dict></plist>\n`);
  spawnSync('launchctl', ['bootout', job]);
  for (let i = 0; i < 20 && spawnSync('launchctl', ['print', job]).status === 0; i++) await new Promise(r => setTimeout(r, 250));   // the old one is still closing
  const r = spawnSync('launchctl', ['bootstrap', `gui/${process.getuid()}`, PLIST], { encoding: 'utf8' });
  if (r.status !== 0) { console.error(`macOS refused: ${r.stderr}`); process.exit(1); }
  console.log('Burrow is running, and starts by itself when you log in.');
} else if (cmd === 'uninstall') {
  spawnSync('launchctl', ['bootout', job]);
  rmSync(PLIST, { force: true });
  console.log(`Burrow no longer starts by itself. Your data is still in ${HOME}`);
} else if (cmd === 'update') {
  if (!existsSync(join(root, '.git'))) { console.log('This copy was not made with git. Download the newest one and run install.sh again; your data stays where it is.'); process.exit(1); }
  try { execFileSync('git', ['-C', root, 'pull', '--ff-only'], { stdio: 'inherit' }); } catch { process.exit(1); }
  if (existsSync(PLIST)) spawnSync('launchctl', ['kickstart', '-k', job]);
  console.log(existsSync(PLIST) ? 'Burrow is up to date and has restarted.' : 'Burrow is up to date. Start it again to use the new version.');
} else if (cmd === 'doctor') {
  const { installedModels } = await import('../src/llm.js'), { canListen } = await import('../src/voice.js');
  const have = await installedModels().catch(() => null), row = (ok, t) => console.log(`${ok ? 'ok  ' : 'fix '} ${t}`);
  row(have, have ? 'Ollama is running' : 'Ollama is not running');
  for (const m of [config.chatModel, config.visionModel, config.embedModel]) row(have?.includes(m), `model ${m}${have && !have.includes(m) ? `  ->  ollama pull ${m}` : ''}`);
  row(existsSync('/Applications/Google Chrome.app'), 'Google Chrome, for using websites');
  row(canListen(), 'voice input (install.sh adds it)');
  console.log(`\nYour data: ${HOME}`);
} else console.log('Usage: burrow [start [--lan|--no-lan] | open | install | uninstall | update | doctor]');

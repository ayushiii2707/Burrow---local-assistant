// Speech, on this computer only. Speaking uses the Mac's own voice. Listening needs whisper.cpp (install.sh adds it).
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { HOME } from './config.js';

const run = promisify(execFile);
const has = c => spawnSync('which', [c]).status === 0;
const MODELS = join(HOME, 'models');
const model = () => (existsSync(MODELS) ? readdirSync(MODELS).find(f => /^ggml-.*\.bin$/.test(f)) : null);

export const canListen = () => has('whisper-cli') && has('ffmpeg') && !!model();

export async function listen(buffer) {
  if (!canListen()) throw new Error('Voice input is not set up yet. Run install.sh in the burrow folder to add it.');
  const base = join(HOME, 'files', `voice-${randomUUID()}`);
  try {
    writeFileSync(`${base}.in`, buffer, { mode: 0o600 });
    await run('ffmpeg', ['-y', '-i', `${base}.in`, '-ar', '16000', '-ac', '1', `${base}.wav`]);
    await run('whisper-cli', ['-m', join(MODELS, model()), '-f', `${base}.wav`, '-l', 'auto', '-nt', '-otxt', '-of', base], { timeout: 120_000 });
    return readFileSync(`${base}.txt`, 'utf8').replace(/\[.*?\]|\(.*?\)/g, '').trim();
  } finally { for (const e of ['in', 'wav', 'txt']) rmSync(`${base}.${e}`, { force: true }); }
}

export async function speak(text) {
  const base = join(HOME, 'files', `say-${randomUUID()}`);
  try {
    writeFileSync(`${base}.txt`, text.replace(/https?:\S+/g, 'a link').slice(0, 1200));
    await run('say', ['-f', `${base}.txt`, '-o', `${base}.aiff`]);
    await run('afconvert', ['-f', 'm4af', '-d', 'aac', `${base}.aiff`, `${base}.m4a`]);
    return readFileSync(`${base}.m4a`);
  } finally { for (const e of ['txt', 'aiff', 'm4a']) rmSync(`${base}.${e}`, { force: true }); }
}

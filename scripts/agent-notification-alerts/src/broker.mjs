import { createServer, createConnection } from 'node:net';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnDetached } from '../../detached-launch.mjs';
import { z } from 'zod';
import { alertSchema, readConfig, speak } from './alerts.mjs';
import { PendingAlerts } from './pending.mjs';
import { voiceMuted } from './voice-control.mjs';
import { readDiscordCredentials, startDiscordVoiceWatcher } from './discord-voice.mjs';

const stateDir = process.env.AGENT_ALERT_STATE_DIR || join(homedir(), '.agent-notification-alerts');
const hash = createHash('sha256').update(stateDir).digest('hex').slice(0, 20);
const endpoint = process.platform === 'win32' ? '\\\\.\\pipe\\agent-alerts-' + hash
  : process.platform === 'linux' ? '\0agent-alerts-' + hash
  : join(tmpdir(), 'agent-alerts-' + hash + '.sock');
const stateFile = join(stateDir, 'pending.json');
const appSchema = z.enum(['codex', 'claude', 'other']);
const entrySchema = z.object({ notificationId: z.string().uuid(), app: appSchema, alert: alertSchema }).strict();
const requestSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('notify'), app: appSchema, alert: alertSchema }).strict(),
  z.object({ type: z.literal('acknowledge'), app: appSchema, notificationId: z.string().uuid() }).strict(),
  z.object({ type: z.literal('status') }).strict(),
  z.object({ type: z.literal('stop') }).strict(),
]);

function exchange(request) {
  return new Promise((resolve, reject) => {
    const socket = createConnection(endpoint);
    let buffer = '';
    socket.setTimeout(10000, () => socket.destroy(new Error('Notifier response timed out')));
    socket.on('error', reject);
    socket.on('connect', () => socket.write(JSON.stringify(request) + '\n'));
    socket.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > 65536) return socket.destroy(new Error('Notifier response too large'));
      if (!buffer.includes('\n')) return;
      socket.end();
      try {
        const result = JSON.parse(buffer.split('\n')[0]);
        if (result.error) reject(new Error(result.error)); else resolve(result);
      } catch (error) { reject(error); }
    });
    socket.on('end', () => { if (!buffer.includes('\n')) reject(new Error('Notifier disconnected')); });
  });
}
export async function requestBroker(input) {
  const request = requestSchema.parse(input);
  try { return await exchange(request); }
  catch (error) {
    if (!['ENOENT', 'ECONNREFUSED'].includes(error.code)) throw error;
    if (request.type === 'stop') return { stopped: true };
  }
  const child = spawnDetached(process.execPath, [fileURLToPath(import.meta.url)], {
    stdio: 'ignore', env: process.env,
  });
  let startError;
  child.on('error', error => { startError = error; });
  child.unref();
  for (let attempt = 0; attempt < 40; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    if (startError) throw startError;
    try { return await exchange(request); }
    catch (error) { if (!['ENOENT', 'ECONNREFUSED'].includes(error.code)) throw error; }
  }
  throw new Error('Could not start the notification background process.');
}

export async function runBroker() {
  const config = await readConfig();
  await mkdir(stateDir, { recursive: true });
  let pending = new PendingAlerts();
  const status = { speech: config.speech ? 'idle' : 'disabled' };
  let discord, discordCredentialSignature;
  const syncDiscordWatcher = async () => {
    if (process.platform !== 'win32') return;
    const credentials = await readDiscordCredentials();
    const nextSignature = credentials ? `${credentials.clientId}\0${credentials.clientSecret}` : null;
    if (nextSignature === discordCredentialSignature) return;
    await discord?.stop();
    discord = credentials ? startDiscordVoiceWatcher(credentials) : undefined;
    discordCredentialSignature = nextSignature;
  };
  await syncDiscordWatcher();
  let timer, queue = Promise.resolve(), stopping = false, speechQueue = Promise.resolve();
  const persist = async () => {
    await writeFile(stateFile + '.tmp', JSON.stringify(pending.entries), { mode: 0o600 });
    await rename(stateFile + '.tmp', stateFile);
  };
  const enqueue = fn => { const job = queue.then(fn); queue = job.catch(() => {}); return job; };
  const handle = async request => {
    if (request.type === 'status') return { pending: pending.entries, channels: { ...status, ...(config.speech && voiceMuted() ? { speech: 'muted' } : {}) }, discord: discord ? discord.getStatus() : 'disabled' };
    if (request.type === 'stop') {
      stopping = true;
      clearTimeout(timer);
      await discord?.stop();
      server.close(() => process.exit(0));
      return { stopped: true, pendingRetained: true };
    }
    const previous = [...pending.entries];
    let entry, acknowledged;
    if (request.type === 'notify') entry = pending.add(request.alert, request.app);
    else acknowledged = pending.acknowledge(request.notificationId, request.app);
    try { await persist(); } catch (error) { pending.entries = previous; throw error; }
    if (entry && config.speech && !voiceMuted()) {
      speechQueue = speechQueue.then(async () => {
        status.speech = 'speaking';
        try { await speak(entry.alert, config); status.speech = 'idle'; }
        catch (error) { status.speech = error.message; }
      });
    }
    return entry ? { notificationId: entry.notificationId, status: 'queued', persistent: true } : { notificationId: request.notificationId, acknowledged, status: acknowledged ? 'acknowledged' : 'already_cleared_or_unknown' };
  };
  let markReady;
  const initialized = new Promise(resolve => { markReady = resolve; });
  const server = createServer(socket => {
    let buffer = '';
    socket.setTimeout(10000, () => socket.destroy());
    socket.on('error', () => {});
    socket.on('data', chunk => {
      buffer += chunk;
      if (buffer.length > 8192) return socket.destroy();
      if (!buffer.includes('\n')) return;
      socket.removeAllListeners('data');
      enqueue(async () => {
        await initialized;
        return handle(requestSchema.parse(JSON.parse(buffer.split('\n')[0])));
      }).then(result => socket.end(JSON.stringify(result) + '\n'), error => socket.end(JSON.stringify({ error: error.message }) + '\n'));
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(endpoint, resolve); });
  try { pending = new PendingAlerts(z.array(entrySchema).parse(JSON.parse(await readFile(stateFile, 'utf8')))); }
  catch (error) { if (error.code !== 'ENOENT') { server.close(); throw error; } }
  markReady();
  process.send?.({ type: 'ready' });
  const tick = () => {
    if (!stopping && process.platform === 'win32') {
      timer = setTimeout(() => enqueue(async () => {
        if (!stopping) await syncDiscordWatcher();
      }).catch(() => {}).finally(tick), 1000);
    }
  };
  tick();
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  runBroker().catch(error => { console.error(error.message); process.exitCode = 1; });
}

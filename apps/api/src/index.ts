import fs from 'node:fs';
import path from 'node:path';
import { createApp } from './app';
import { loadEnv } from './env';
import { readSnapshot, writeSnapshot } from './persistence';

// Load .env from the API folder or the repo root before reading configuration.
for (const file of [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '../../.env')]) {
  if (!fs.existsSync(file)) continue;
  try {
    process.loadEnvFile(file);
  } catch (err) {
    console.warn(`[shohra-api] could not load ${file}: ${(err as Error).message}`);
  }
}

const env = loadEnv();
const { app, store, close: closeBus } = createApp({ env });
const host = process.env.HOST ?? '127.0.0.1';

// ---- Local data persistence (JSON snapshot) ----
const persistFile = env.PERSIST_FILE ? path.resolve(process.cwd(), env.PERSIST_FILE) : '';
let lastSaved = '';
if (persistFile) {
  const snap = readSnapshot(persistFile);
  if (snap) {
    try {
      store.importSnapshot(snap);
      lastSaved = JSON.stringify(snap);
      console.log(`[shohra-api] restored data from ${persistFile} (saved ${snap.savedAt})`);
    } catch (err) {
      console.error(`[shohra-api] snapshot ignored: ${(err as Error).message}`);
    }
  }
}

function checkpoint(reason: 'interval' | 'shutdown' | 'signal'): void {
  if (!persistFile) return;
  try {
    const snap = store.exportSnapshot();
    const json = JSON.stringify(snap);
    if (json === lastSaved) return;
    if (writeSnapshot(persistFile, snap)) {
      lastSaved = json;
      if (reason !== 'interval') console.log(`[shohra-api] data saved to ${persistFile} (${reason})`);
    }
  } catch (err) {
    console.error(`[shohra-api] save failed: ${(err as Error).message}`);
  }
}

const saveTimer = persistFile ? setInterval(() => checkpoint('interval'), 10_000) : null;

const server = app.listen(env.PORT, host, () => {
  console.log(`[shohra-api] listening on http://${host}:${env.PORT}`);
  console.log(
    `[shohra-api] seed: ${store.users.length} users, ${store.media.length} media, ${store.subscriptions.length} subscriptions, ${store.journalEntries.length} journal entries`,
  );
  if (env.SERVE_WEB) console.log(`[shohra-api] serving web app from ${path.resolve(process.cwd(), env.WEB_DIST)}`);
});

function shutdown(signal: string) {
  console.log(`[shohra-api] ${signal} received, shutting down`);
  if (saveTimer) clearInterval(saveTimer);
  checkpoint('signal');
  closeBus();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

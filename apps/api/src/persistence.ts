import fs from 'node:fs';
import path from 'node:path';
import type { StoreSnapshot } from './store';

/** Read the JSON snapshot written by writeSnapshot. Returns null when missing or unreadable. */
export function readSnapshot(file: string): StoreSnapshot | null {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as StoreSnapshot;
  } catch (err) {
    console.error(`[shohra-api] could not read snapshot ${file}: ${(err as Error).message}`);
    return null;
  }
}

/** Write the snapshot atomically (temp file + rename) so a crash never leaves half a file. */
export function writeSnapshot(file: string, snapshot: StoreSnapshot): boolean {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(snapshot));
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    console.error(`[shohra-api] could not write snapshot ${file}: ${(err as Error).message}`);
    return false;
  }
}

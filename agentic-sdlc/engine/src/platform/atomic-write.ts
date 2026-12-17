/**
 * Write-to-temp, fsync, rename. On Windows a rename over a file that another process
 * (editor, antivirus, indexer) has open fails transiently, so those codes are retried.
 */
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export interface AtomicWriteOptions {
  rename?: (from: string, to: string) => void;
  attempts?: number;
  delayMs?: number;
}

const TRANSIENT = new Set(['EPERM', 'EBUSY', 'EACCES']);

export async function writeFileAtomic(path: string, data: string, options: AtomicWriteOptions = {}): Promise<void> {
  const { rename = renameSync, attempts = 6, delayMs = 25 } = options;
  const temp = `${path}.tmp-${randomUUID()}`;
  const fd = openSync(temp, 'wx');
  try {
    writeSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    for (let attempt = 1; ; attempt++) {
      try {
        rename(temp, path);
        return;
      } catch (error) {
        const code = (error as { code?: string }).code;
        if (!code || !TRANSIENT.has(code) || attempt >= attempts) throw error;
        await sleep(delayMs * attempt);
      }
    }
  } finally {
    rmSync(temp, { force: true });
  }
}

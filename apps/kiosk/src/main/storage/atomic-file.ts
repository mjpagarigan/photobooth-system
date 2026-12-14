import {
  constants,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
  closeSync,
  fsyncSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export type AtomicWriteOperations = {
  open: typeof openSync;
  write: typeof writeFileSync;
  sync: typeof fsyncSync;
  close: typeof closeSync;
  rename: typeof renameSync;
  remove: typeof rmSync;
  sleep?: (ms: number) => void;
};

const RENAME_LOCK_BACKOFF_MS = [15, 30, 60, 120] as const;

function defaultSleep(ms: number): void {
  if (ms <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isTransientRenameLockError(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  const code = (error as { code?: unknown }).code;
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
}

const DEFAULT_OPERATIONS: AtomicWriteOperations = {
  open: openSync,
  write: writeFileSync,
  sync: fsyncSync,
  close: closeSync,
  rename: renameSync,
  remove: rmSync,
  sleep: defaultSleep,
};

function renameWithLockRetry(
  temporaryPath: string,
  targetPath: string,
  operations: AtomicWriteOperations,
): void {
  const sleep = operations.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt += 1) {
    try {
      operations.rename(temporaryPath, targetPath);
      return;
    } catch (error) {
      const delayMs = RENAME_LOCK_BACKOFF_MS[attempt];
      if (!isTransientRenameLockError(error) || delayMs === undefined) {
        throw error;
      }
      sleep(delayMs);
    }
  }
}

export function writeFileAtomic(
  targetPath: string,
  bytes: Uint8Array,
  operations: AtomicWriteOperations = DEFAULT_OPERATIONS,
): void {
  const temporaryPath = join(dirname(targetPath), `.${randomUUID()}.tmp`);
  let descriptor: number | null = null;
  try {
    descriptor = operations.open(
      temporaryPath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY,
      0o600,
    );
    operations.write(descriptor, bytes);
    operations.sync(descriptor);
    operations.close(descriptor);
    descriptor = null;
    renameWithLockRetry(temporaryPath, targetPath, operations);
  } catch (error) {
    if (descriptor !== null) operations.close(descriptor);
    operations.remove(temporaryPath, { force: true });
    throw error;
  }
}

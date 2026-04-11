const activeLocks = new Set<string>();

export class KeeperLockError extends Error {
  constructor(key: string) {
    super(`keeper execution already running for ${key}`);
    this.name = "KeeperLockError";
  }
}

export async function withKeeperLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (activeLocks.has(key)) {
    throw new KeeperLockError(key);
  }

  activeLocks.add(key);
  try {
    return await fn();
  } finally {
    activeLocks.delete(key);
  }
}

/**
 * Tasks with the same key run one after another. Check-ins and value changes of one (user, definition) share a queue,
 * so the snapshots are stored in the order the changes were written (a slow older resolve can't overwrite a newer one).
 */
export function createSerialQueue() {
  const tails = new Map<string, Promise<unknown>>();
  return function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (tails.get(key) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => undefined);
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return run;
  };
}

export type SerialQueue = ReturnType<typeof createSerialQueue>;

/** The queue key of one (user, definition). */
export const definitionQueueKey = (userId: string, definitionId: string): string => `${userId}|${definitionId}`;

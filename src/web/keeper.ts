import type { NumberedChange } from "../shared/messages.js";

/** The changes of one tab that the server has not confirmed. */
export interface Kept {
  lastNumber: number;
  pending: NumberedChange[];
}

export interface Keeper {
  /** Identifies this tab to the server. */
  readonly name: string;
  /** What an earlier tab could not send. */
  readonly kept: Kept | null;
  /** Keeps changes, or forgets them if `null`. Returns whether that worked. */
  save(kept: Kept | null): boolean;
}

/**
 * Keeps unsent changes in the browser, so that closing the tab does not lose them.
 *
 * Each tab has its own name and keeps a lock on it. The browser releases the lock when
 * the tab closes or crashes. A new tab can then take over the name with its changes,
 * while a second tab that is open at the same time cannot.
 *
 * Several tabs may have left changes behind, so there can be more than one result. The
 * first is for this tab. There is none if `signal` was aborted.
 */
export async function openKeepers(board: string, signal: AbortSignal): Promise<Keeper[]> {
  // Lets the caller change its mind at once, as React does during development.
  await Promise.resolve();
  const prefix = `unsent:${board}:`;
  const names = Object.keys(localStorage)
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length));
  const keepers: Keeper[] = [];
  for (const name of [...names, crypto.randomUUID()]) {
    if (signal.aborted) {
      return [];
    }
    const isNew = !names.includes(name);
    if ((!isNew || keepers.length === 0) && (await lock(prefix + name, signal))) {
      keepers.push(new TabKeeper(name, prefix + name));
    }
  }
  return keepers;
}

/** Tries to get a lock, and holds it until `signal` or the end of the tab. */
function lock(name: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(name, { ifAvailable: true }, async (granted) => {
        resolve(granted !== null);
        if (granted !== null && !signal.aborted) {
          await new Promise((release) => signal.addEventListener("abort", release));
        }
      })
      .catch(reject);
  });
}

class TabKeeper implements Keeper {
  readonly kept: Kept | null;

  constructor(
    readonly name: string,
    private readonly key: string,
  ) {
    const saved = localStorage.getItem(key);
    this.kept = saved === null ? null : (JSON.parse(saved) as Kept);
  }

  save(kept: Kept | null): boolean {
    try {
      if (kept === null) {
        localStorage.removeItem(this.key);
      } else {
        localStorage.setItem(this.key, JSON.stringify(kept));
      }
      return true;
    } catch {
      // The browser's storage is full or turned off.
      return false;
    }
  }
}

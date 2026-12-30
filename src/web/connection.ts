import { type FromBrowser, type FromServer } from "../shared/messages.js";
import { SyncedBoard } from "./synced-board.js";

/**
 * At most ten messages a second. Every message for a dragged shape writes to the
 * server's storage, and the free plan has a daily limit for that.
 */
const PAUSE_MS = 100;

export type Status = "opening" | "open" | "missing" | "lost";

/** Keeps a board the same as the one on the server. */
export class Connection {
  status: Status = "opening";
  readonly board = new SyncedBoard(() => this.schedule());
  private readonly socket: WebSocket;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private lastSent = 0;
  /** Stops listening, so that a connection the page has closed says nothing more. */
  private readonly closing = new AbortController();

  /** Calls `onUpdate` when the status or the board changes, except by the user. */
  constructor(
    address: string,
    private readonly onUpdate: () => void,
  ) {
    this.socket = new WebSocket(address);
    const { signal } = this.closing;
    const read = ({ data }: MessageEvent): void => {
      const message = JSON.parse(data as string) as FromServer;
      if (message.type === "board") {
        this.board.load(message.shapes);
        this.setStatus("open");
        // The user may have started to draw already.
        this.schedule();
      } else if (message.type === "missing") {
        this.setStatus("missing");
        this.close();
      } else {
        this.board.receive(message.changes);
        this.onUpdate();
      }
    };
    this.socket.addEventListener("message", read, { signal });
    this.socket.addEventListener("close", () => this.setStatus("lost"), { signal });
  }

  close(): void {
    clearTimeout(this.timer);
    this.flush();
    this.closing.abort();
    this.socket.close();
  }

  /** The first change goes at once. Later ones wait for the end of the pause. */
  private schedule(): void {
    if (this.status === "open" && this.timer === undefined) {
      const wait = Math.max(0, this.lastSent + PAUSE_MS - Date.now());
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.flush();
      }, wait);
    }
  }

  private flush(): void {
    if (this.status !== "open") {
      return;
    }
    let changes = this.board.takeUnsent();
    while (changes.length > 0) {
      const message: FromBrowser = { type: "changes", changes };
      this.socket.send(JSON.stringify(message));
      this.lastSent = Date.now();
      changes = this.board.takeUnsent();
    }
  }

  private setStatus(status: Status): void {
    this.status = status;
    this.onUpdate();
  }
}

export function boardAddress(id: string): string {
  return `${location.origin.replace(/^http/, "ws")}/api/boards/${id}/live`;
}

/** Creates a board and returns its id. */
export async function createBoard(): Promise<string> {
  const response = await fetch("/api/boards", { method: "POST" });
  if (!response.ok) {
    throw new Error("The board could not be created.");
  }
  return ((await response.json()) as { id: string }).id;
}

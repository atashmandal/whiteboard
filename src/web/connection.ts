import { Allowance } from "../shared/allowance.js";
import type { Point } from "../shared/board.js";
import {
  BAD_MESSAGE,
  type FromBrowser,
  type FromServer,
  MAX_CHANGES,
  PAGE_SPEED,
  PING,
} from "../shared/messages.js";
import { rounded } from "./geometry.js";
import type { Keeper } from "./keeper.js";
import { Others } from "./others.js";
import { SyncedBoard } from "./synced-board.js";

/**
 * At most ten messages a second. Every message for a dragged shape writes to the
 * server's storage, and the free plan has a daily limit for that.
 */
const PAUSE_MS = 100;
/** How long a change may be unconfirmed before it is kept in the browser. */
const KEEP_MS = 300;
/** A connection can die without anyone noticing, so ask for a sign of life. */
const PING_MS = 25_000;
const ANSWER_MS = 10_000;
const FIRST_RETRY_MS = 500;
const LAST_RETRY_MS = 15_000;

export type Status =
  | "opening"
  | "open"
  /** Not connected. Changes are kept, and it tries to connect again. */
  | "offline"
  /** Too many people are here. It tries again until someone has left. */
  | "crowded"
  /** There is no such board. */
  | "missing"
  /** The server did not accept a change, so this tab cannot go on. */
  | "refused";

type Timer = ReturnType<typeof setTimeout> | undefined;

/** Keeps a board the same as the one on the server, also after losing the connection. */
export class Connection {
  status: Status = "opening";
  /** False if changes would be lost by closing the tab. */
  kept = true;
  /** True if the board had no space for the latest change. */
  full = false;
  readonly board: SyncedBoard;
  readonly others = new Others();
  /** Where the user's pointer is on the board. */
  private cursor: Point | null = null;
  private cursorSent = true;
  private socket: WebSocket | undefined;
  /** Stops listening to `socket`, so that an old connection says nothing more. */
  private listening = new AbortController();
  private failures = 0;
  private lastSent = 0;
  private speed = new Allowance(PAGE_SPEED.max, PAGE_SPEED.perSecond);
  private sendTimer: Timer;
  private keepTimer: Timer;
  private retryTimer: Timer;
  private pingTimer: Timer;
  private answerTimer: Timer;

  /** Calls `onUpdate` when the status or the board changes, except by the user. */
  constructor(
    private readonly address: string,
    private readonly keeper: Keeper,
    private readonly onUpdate: () => void,
    /** What the others see. Without it, they do not see that this tab is here. */
    private name: string | null = null,
  ) {
    this.board = new SyncedBoard(() => this.changed(), keeper.kept);
    this.connect();
  }

  rename(name: string): void {
    if (name !== this.name) {
      this.name = name;
      this.introduce();
    }
  }

  /** Shows the others where the user's pointer is. */
  pointTo(position: Point | null): void {
    this.cursor = position && rounded(position);
    this.cursorSent = false;
    this.scheduleCursor();
  }

  /** Connects now instead of waiting for the next try. */
  connect(): void {
    if (this.status === "open" || this.status === "missing" || this.status === "refused") {
      return;
    }
    this.hangUp();
    this.speed = new Allowance(PAGE_SPEED.max, PAGE_SPEED.perSecond);
    this.listening = new AbortController();
    const { signal } = this.listening;
    this.socket = new WebSocket(`${this.address}?tab=${this.keeper.name}`);
    this.socket.addEventListener("message", ({ data }) => this.read(data as string), { signal });
    this.socket.addEventListener(
      "close",
      ({ code }) => (code === BAD_MESSAGE ? this.refused() : this.disconnected()),
      { signal },
    );
    this.expectAnswer();
  }

  /** Call this when the browser says that the network is gone. */
  disconnected(status: "offline" | "crowded" = "offline"): void {
    this.hangUp();
    if (this.status === "missing" || this.status === "refused") {
      return;
    }
    // Longer after each failure, and never the same for everyone. Otherwise all
    // browsers would come back in the same moment after the server had a problem.
    const longest = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** this.failures++);
    this.retryTimer = setTimeout(() => this.connect(), longest * (0.5 + Math.random() / 2));
    this.setStatus(status);
  }

  /** Keeps unconfirmed changes at once. Call this when the tab may be about to close. */
  keep(): void {
    clearTimeout(this.keepTimer);
    this.keepTimer = undefined;
    const kept = this.keeper.save(this.board.unconfirmed);
    if (kept !== this.kept) {
      this.kept = kept;
      this.onUpdate();
    }
  }

  close(): void {
    clearTimeout(this.sendTimer);
    this.flush();
    this.keep();
    this.hangUp();
  }

  private read(data: string): void {
    clearTimeout(this.answerTimer);
    this.schedulePing();
    if (data === PING.answer) {
      return;
    }
    const message = JSON.parse(data) as FromServer;
    switch (message.type) {
      case "board":
        this.failures = 0;
        this.board.load(message.shapes, message.last);
        this.setStatus("open");
        this.introduce();
        this.scheduleSending();
        break;
      case "changes":
        this.board.receive(message.changes);
        if (message.changes.some((each) => each.number !== undefined || each.change.type === "remove")) {
          this.full = false;
        }
        this.onUpdate();
        break;
      case "people":
        this.others.set(message.people);
        // Someone may be new here, and not know where the pointer is.
        this.cursorSent = this.cursor === null;
        this.scheduleCursor();
        break;
      case "cursor":
        this.others.move(message.id, message.position);
        break;
      case "full":
        this.board.reject(message.last);
        this.full = true;
        this.onUpdate();
        break;
      case "crowded":
        this.disconnected("crowded");
        return;
      case "missing":
        this.setStatus("missing");
        this.keeper.save(null);
        this.hangUp();
        return;
    }
    if (this.board.unconfirmed === null) {
      this.keep();
    }
  }

  private introduce(): void {
    if (this.name !== null && this.status === "open") {
      this.send({ type: "me", name: this.name });
    }
  }

  private scheduleCursor(): void {
    // Most boards have one person on them, and then nobody needs to know.
    if (!this.cursorSent && this.others.list.length > 0) {
      this.scheduleSending();
    }
  }

  private refused(): void {
    this.hangUp();
    // Sending the same change again would fail for ever.
    this.keeper.save(null);
    this.setStatus("refused");
  }

  private changed(): void {
    this.scheduleSending();
    this.keepTimer ??= setTimeout(() => this.keep(), KEEP_MS);
  }

  /** The first change goes at once. Later ones wait for the end of the pause. */
  private scheduleSending(): void {
    if (this.status === "open" && this.sendTimer === undefined) {
      const wait = Math.max(0, this.lastSent + PAUSE_MS - Date.now());
      this.sendTimer = setTimeout(() => {
        this.sendTimer = undefined;
        this.flush();
      }, wait);
    }
  }

  private flush(): void {
    if (this.status !== "open") {
      return;
    }
    const changes = this.board.takeUnsent(Math.min(MAX_CHANGES, this.speed.available));
    if (changes.length > 0) {
      this.speed.take(changes.length);
      this.send({ type: "changes", changes });
    }
    if (!this.cursorSent && this.others.list.length > 0) {
      this.send({ type: "cursor", position: this.cursor });
      this.cursorSent = true;
    }
    this.lastSent = Date.now();
    if (this.board.hasUnsent) {
      this.scheduleSending();
    }
  }

  private send(message: FromBrowser): void {
    this.socket?.send(JSON.stringify(message));
  }

  private schedulePing(): void {
    clearTimeout(this.pingTimer);
    this.pingTimer = setTimeout(() => {
      this.socket?.send(PING.question);
      this.expectAnswer();
    }, PING_MS);
  }

  private expectAnswer(): void {
    clearTimeout(this.answerTimer);
    this.answerTimer = setTimeout(() => this.disconnected(), ANSWER_MS);
  }

  private hangUp(): void {
    clearTimeout(this.sendTimer);
    this.sendTimer = undefined;
    clearTimeout(this.retryTimer);
    clearTimeout(this.pingTimer);
    clearTimeout(this.answerTimer);
    this.listening.abort();
    this.socket?.close();
    this.socket = undefined;
    this.others.set([]);
  }

  private setStatus(status: Status): void {
    this.status = status;
    this.onUpdate();
  }
}

/** Sends what another tab left behind, under the name of that tab. */
export function sendLeftovers(address: string, keeper: Keeper): Connection {
  const connection = new Connection(address, keeper, () => {
    if (connection.status === "open" && connection.board.unconfirmed === null) {
      connection.close();
    }
  });
  return connection;
}

export function boardAddress(id: string): string {
  return `${location.origin.replace(/^http/, "ws")}/api/boards/${id}/live`;
}

/** Creates a board and returns its id. */
export async function createBoard(): Promise<string> {
  const response = await fetch("/api/boards", { method: "POST" });
  if (response.status === 429) {
    throw new Error("Too many new boards were started here. Wait a minute, then try again.");
  }
  if (!response.ok) {
    throw new Error("The board could not be created. Try again later.");
  }
  return ((await response.json()) as { id: string }).id;
}

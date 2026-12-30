import { useEffect, useState, useSyncExternalStore } from "react";
import type { Point } from "../shared/board.js";
import { MAX_PEOPLE } from "../shared/messages.js";
import { boardAddress, Connection, sendLeftovers, type Status } from "./connection.js";
import { measureText, pictureOf } from "./draw.js";
import { Editor } from "./editor.js";
import { openKeepers } from "./keeper.js";
import { Cursors, Sharing } from "./People.js";
import { Start } from "./Start.js";
import { Surface } from "./Surface.js";
import { Icon, Tray, TOOLS } from "./Tray.js";
import { forgetBoard, rememberPicture, rememberVisit, savedName } from "./visited.js";

const ARROWS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const NOTICES: Partial<Record<Status, string>> = {
  opening: "Opening the board…",
  offline: "Not connected. Your changes are kept in this browser and sent when you are back.",
  crowded: `${MAX_PEOPLE} people are here, which is the most a board allows. It opens when someone leaves.`,
  refused: "The board did not accept your last change. Reload the page to go on without it.",
};

export function App() {
  const id = /^\/b\/([\w-]+)$/.exec(location.pathname)?.[1];
  return id === undefined ? <Start text="Draw together, live." /> : <BoardPage id={id} />;
}

function BoardPage({ id }: { id: string }) {
  const [open, setOpen] = useState<{ editor: Editor; connection: Connection } | null>(null);
  const [status, setStatus] = useState<Status>("opening");
  const [kept, setKept] = useState(true);
  const [full, setFull] = useState(false);

  useEffect(() => {
    const leaving = new AbortController();
    const { signal } = leaving;
    const start = async (): Promise<void> => {
      const [keeper, ...leftBehind] = await openKeepers(id, signal);
      if (keeper === undefined || signal.aborted) {
        return;
      }
      const update = (): void => {
        setStatus(connection.status);
        setKept(connection.kept);
        setFull(connection.full);
        editor.boardChanged();
      };
      const connection = new Connection(boardAddress(id), keeper, update, savedName());
      const editor = new Editor(connection.board, measureText);
      setOpen({ editor, connection });
      addEventListener("online", () => connection.connect(), { signal });
      addEventListener("offline", () => connection.disconnected(), { signal });
      const leave = (): void => {
        connection.keep();
        if (connection.status === "open") {
          rememberPicture(id, pictureOf(connection.board.shapes));
        }
      };
      addEventListener("pagehide", leave, { signal });
      // On a phone, this may be the last thing that happens before the tab is closed.
      document.addEventListener("visibilitychange", () => document.hidden && leave(), { signal });
      signal.addEventListener("abort", () => connection.close());
      for (const other of leftBehind) {
        const leftovers = sendLeftovers(boardAddress(id), other);
        signal.addEventListener("abort", () => leftovers.close());
      }
    };
    start().catch((error: unknown) => {
      console.error(error);
      setStatus("offline");
      setKept(false);
    });
    return () => leaving.abort();
  }, [id]);

  useEffect(() => {
    if (status === "open") {
      rememberVisit(id);
    } else if (status === "missing") {
      forgetBoard(id);
    }
  }, [id, status]);

  let notice = NOTICES[status];
  if (status === "offline" && !kept) {
    notice = "Not connected, and your changes cannot be kept in this browser. Leave this page open.";
  } else if (status === "open" && full) {
    notice = "The board is full, so your last change was not made. Delete something, or start a new board.";
  }

  if (status === "missing") {
    return <Start text="This board does not exist. Check the link, or start a new one." />;
  }
  return (
    <>
      {open !== null && <Workspace {...open} />}
      {notice !== undefined && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
    </>
  );
}

function Workspace({ editor, connection }: { editor: Editor; connection: Connection }) {
  const view = useSyncExternalStore(editor.subscribe, () => editor.view);
  useShortcuts(editor);

  const zoom = (factor: number): void => editor.zoom([innerWidth / 2, innerHeight / 2], factor);
  return (
    <main>
      <Surface editor={editor} view={view} onPoint={(place) => connection.pointTo(place)} />
      <Cursors others={connection.others} camera={view.camera} />
      <Sharing connection={connection} />
      <div className="corner">
        <button
          aria-label="Undo"
          title="Undo your last change (Ctrl+Z)"
          disabled={!view.canUndo}
          onClick={() => editor.undo()}
        >
          <Icon>
            <path d="M8 5L4 9l4 4M4 9h10a5 5 0 010 10H9" />
          </Icon>
        </button>
        <button
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          disabled={!view.canRedo}
          onClick={() => editor.redo()}
        >
          <Icon>
            <path d="M16 5l4 4-4 4M20 9H10a5 5 0 000 10h5" />
          </Icon>
        </button>
        <button className="zoom-step" aria-label="Zoom out" onClick={() => zoom(1 / 1.25)}>
          −
        </button>
        <button aria-label="Back to 100%" onClick={() => zoom(1 / view.camera.zoom)}>
          {Math.round(view.camera.zoom * 100)}%
        </button>
        <button className="zoom-step" aria-label="Zoom in" onClick={() => zoom(1.25)}>
          +
        </button>
      </div>
      <Tray editor={editor} view={view} />
    </main>
  );
}

function useShortcuts(editor: Editor): void {
  useEffect(() => {
    const press = (event: KeyboardEvent): void => {
      const key = event.key.toLowerCase();
      const arrow = ARROWS[event.key];
      if ((event.ctrlKey || event.metaKey) && key === "a") {
        editor.selectAll();
      } else if ((event.ctrlKey || event.metaKey) && key === "z") {
        if (event.shiftKey) {
          editor.redo();
        } else {
          editor.undo();
        }
      } else if (event.ctrlKey && key === "y") {
        editor.redo();
      } else if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      } else if (event.key === "Delete" || event.key === "Backspace") {
        editor.removeSelected();
      } else if (event.key === "Escape") {
        editor.escape();
      } else if (arrow !== undefined && editor.view.selected.size > 0) {
        const step = event.shiftKey ? 10 : 1;
        editor.nudge([arrow[0] * step, arrow[1] * step]);
      } else {
        const tool = TOOLS.find((each) => each.key === key);
        if (tool === undefined) {
          return;
        }
        editor.setTool(tool.tool);
      }
      event.preventDefault();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [editor]);
}

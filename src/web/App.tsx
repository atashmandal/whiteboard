import { useEffect, useState, useSyncExternalStore } from "react";
import type { Point } from "../shared/board.js";
import { boardAddress, Connection, createBoard, sendLeftovers, type Status } from "./connection.js";
import { measureText } from "./draw.js";
import { Editor } from "./editor.js";
import { openKeepers } from "./keeper.js";
import { Surface } from "./Surface.js";
import { Icon, Tray, TOOLS } from "./Tray.js";

const ARROWS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const NOTICES: Partial<Record<Status, string>> = {
  opening: "Opening the board…",
  offline: "Not connected. Your changes are kept in this browser and sent when you are back.",
  refused: "The board did not accept your last change. Reload the page to go on without it.",
};

export function App() {
  const id = /^\/b\/([\w-]+)$/.exec(location.pathname)?.[1];
  return id === undefined ? <Start text="Draw together, live." /> : <BoardPage id={id} />;
}

function Start({ text }: { text: string }) {
  const [error, setError] = useState("");
  const create = async (): Promise<void> => {
    try {
      location.assign(`/b/${await createBoard()}`);
    } catch {
      setError("The board could not be created. Check your connection, then try again.");
    }
  };
  return (
    <main className="start">
      <h1>Whiteboard</h1>
      <p>{text}</p>
      <button onClick={create}>New board</button>
      {error !== "" && <p role="alert">{error}</p>}
    </main>
  );
}

function BoardPage({ id }: { id: string }) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [status, setStatus] = useState<Status>("opening");
  const [kept, setKept] = useState(true);

  useEffect(() => {
    const leaving = new AbortController();
    const { signal } = leaving;
    const start = async (): Promise<void> => {
      const [keeper, ...leftBehind] = await openKeepers(id, signal);
      if (keeper === undefined || signal.aborted) {
        return;
      }
      const connection = new Connection(boardAddress(id), keeper, () => {
        setStatus(connection.status);
        setKept(connection.kept);
        editor.boardChanged();
      });
      const editor = new Editor(connection.board, measureText);
      setEditor(editor);
      addEventListener("online", () => connection.connect(), { signal });
      addEventListener("offline", () => connection.disconnected(), { signal });
      addEventListener("pagehide", () => connection.keep(), { signal });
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

  if (status === "missing") {
    return <Start text="This board does not exist. Check the link, or start a new one." />;
  }
  return (
    <>
      {editor !== null && <Workspace editor={editor} />}
      {NOTICES[status] !== undefined && (
        <p className="notice" role="status">
          {status === "offline" && !kept
            ? "Not connected, and your changes cannot be kept in this browser. Leave this page open."
            : NOTICES[status]}
        </p>
      )}
    </>
  );
}

function Workspace({ editor }: { editor: Editor }) {
  const view = useSyncExternalStore(editor.subscribe, () => editor.view);
  useShortcuts(editor);

  const zoom = (factor: number): void => editor.zoom([innerWidth / 2, innerHeight / 2], factor);
  return (
    <main>
      <Surface editor={editor} view={view} />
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
        <button aria-label="Zoom out" onClick={() => zoom(1 / 1.25)}>
          −
        </button>
        <button aria-label="Back to 100%" onClick={() => zoom(1 / view.camera.zoom)}>
          {Math.round(view.camera.zoom * 100)}%
        </button>
        <button aria-label="Zoom in" onClick={() => zoom(1.25)}>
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

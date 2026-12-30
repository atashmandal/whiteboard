import { useEffect, useState, useSyncExternalStore } from "react";
import type { Point } from "../shared/board.js";
import { boardAddress, Connection, createBoard, type Status } from "./connection.js";
import { measureText } from "./draw.js";
import { Editor } from "./editor.js";
import { Surface } from "./Surface.js";
import { Tray, TOOLS } from "./Tray.js";

const ARROWS: Record<string, Point> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const NOTICES: Partial<Record<Status, string>> = {
  opening: "Opening the board…",
  lost: "The connection was lost. Reload the page to go on. Your latest changes may be missing.",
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
  const [open, setOpen] = useState<{ editor: Editor; connection: Connection } | null>(null);
  const [status, setStatus] = useState<Status>("opening");

  useEffect(() => {
    const connection = new Connection(boardAddress(id), () => {
      setStatus(connection.status);
      editor.boardChanged();
    });
    const editor = new Editor(connection.board, measureText);
    setOpen({ editor, connection });
    return () => connection.close();
  }, [id]);

  if (status === "missing") {
    return <Start text="This board does not exist. Check the link, or start a new one." />;
  }
  return (
    <>
      {open !== null && <Workspace editor={open.editor} />}
      {NOTICES[status] !== undefined && (
        <p className="notice" role="status">
          {NOTICES[status]}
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
      <div className="zoom" role="group" aria-label="Zoom">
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

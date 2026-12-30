import { useEffect, useState, useSyncExternalStore } from "react";
import { Board, type Point } from "../shared/board.js";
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

export function App() {
  const [editor] = useState(() => new Editor(new Board(), measureText));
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

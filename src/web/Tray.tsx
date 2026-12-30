import type { ReactNode } from "react";
import { COLORS } from "../shared/board.js";
import { INK } from "./draw.js";
import type { Editor, Tool, View } from "./editor.js";

export const TOOLS: { tool: Tool; name: string; key: string; icon: ReactNode }[] = [
  { tool: "select", name: "Select", key: "v", icon: <path d="M6 3l12 9-6 1.500L9 20z" /> },
  { tool: "pen", name: "Draw", key: "p", icon: <path d="M4 17c3-9 6-11 7-9s-4 8-1 8 4-6 6-6-1 5 4 5" /> },
  { tool: "rectangle", name: "Rectangle", key: "r", icon: <path d="M4 6h16v12H4z" /> },
  { tool: "ellipse", name: "Ellipse", key: "o", icon: <ellipse cx="12" cy="12" rx="8.500" ry="6.500" /> },
  { tool: "arrow", name: "Arrow", key: "a", icon: <path d="M5 19L19 5m-9 0h9v9" /> },
  { tool: "text", name: "Text", key: "t", icon: <path d="M5 8V5h14v3M12 5v14m-3 0h6" /> },
];

interface Props {
  editor: Editor;
  view: View;
}

/** The ledge under the board, with the tools on it and the markers behind it. */
export function Tray({ editor, view }: Props) {
  return (
    <div className="tray">
      <div className="tools" role="group" aria-label="Tools">
        {TOOLS.map(({ tool, name, key, icon }) => (
          <button
            key={tool}
            aria-label={name}
            aria-pressed={view.tool === tool}
            title={`${name} (${key.toUpperCase()})`}
            onClick={() => editor.setTool(tool)}
          >
            <Icon>{icon}</Icon>
          </button>
        ))}
        <button
          aria-label="Delete"
          title="Delete what is selected (Delete)"
          disabled={view.selected.size === 0}
          onClick={() => editor.removeSelected()}
        >
          <Icon>
            <path d="M4 7h16M9 7V4h6v3M6.500 7l1 13h9l1-13" />
          </Icon>
        </button>
      </div>
      <div className="markers" role="group" aria-label="Markers">
        {COLORS.map((color) => (
          <button
            key={color}
            className="marker"
            aria-label={`${color} marker`}
            aria-pressed={view.color === color}
            // Keeps the focus in a text that is being typed.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => editor.setColor(color)}
            style={{ color: INK[color] }}
          >
            <span className="cap" />
            <span className="body" />
          </button>
        ))}
      </div>
    </div>
  );
}

export function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  );
}

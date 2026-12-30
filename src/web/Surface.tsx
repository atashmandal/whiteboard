import { type PointerEvent, useEffect, useRef } from "react";
import type { Point } from "../shared/board.js";
import { MAX_TEXT } from "../shared/messages.js";
import { toBoard, toScreen } from "./camera.js";
import { draw, FONT_SIZE, INK, LINE_HEIGHT, measureText } from "./draw.js";
import type { Editor, View } from "./editor.js";

interface Props {
  editor: Editor;
  view: View;
}

interface SurfaceProps extends Props {
  /** Called with the place of the pointer on the board, or `null` when it leaves. */
  onPoint: (position: Point | null) => void;
}

/** The part of the page that is drawn on. */
export function Surface({ editor, view, onPoint }: SurfaceProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const spaceHeld = useRef(false);

  // Many things can change between two pictures on the screen. Draw them once.
  useEffect(() => {
    let request = 0;
    const redraw = (): void => {
      request ||= requestAnimationFrame(() => {
        request = 0;
        if (canvas.current !== null) {
          draw(canvas.current, editor);
        }
      });
    };
    redraw();
    document.fonts.ready.then(redraw, () => {});
    const unsubscribe = editor.subscribe(redraw);
    addEventListener("resize", redraw);
    return () => {
      cancelAnimationFrame(request);
      unsubscribe();
      removeEventListener("resize", redraw);
    };
  }, [editor]);

  useEffect(() => {
    // React cannot stop the browser from zooming the page, but this can.
    const wheel = (event: WheelEvent): void => {
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 20 : 1;
      const moved: Point = [event.deltaX * unit, event.deltaY * unit];
      editor.wheel([event.clientX, event.clientY], moved, event.ctrlKey || event.metaKey);
    };
    const space = (event: KeyboardEvent): void => {
      if (event.key === " ") {
        spaceHeld.current = event.type === "keydown";
      }
    };
    const element = canvas.current;
    element?.addEventListener("wheel", wheel, { passive: false });
    addEventListener("keydown", space);
    addEventListener("keyup", space);
    return () => {
      element?.removeEventListener("wheel", wheel);
      removeEventListener("keydown", space);
      removeEventListener("keyup", space);
    };
  }, [editor]);

  const down = (event: PointerEvent<HTMLCanvasElement>): void => {
    // A press beside an open panel only closes it.
    if (event.button === 2 || document.querySelector(":popover-open") !== null) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    editor.pointerDown(event.pointerId, at(event), {
      panning: event.button === 1 || spaceHeld.current,
      adding: event.shiftKey,
    });
  };

  const move = (event: PointerEvent<HTMLCanvasElement>): void => {
    // The browser joins fast movements into one event. This gets all of them back.
    const all = event.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const each of all.length > 0 ? all : [event]) {
      editor.pointerMove(event.pointerId, at(each));
    }
    if (event.isPrimary) {
      onPoint(toBoard(editor.view.camera, at(event)));
    }
  };

  return (
    <>
      <canvas
        ref={canvas}
        className={`surface ${view.tool}`}
        aria-label="Board"
        onPointerDown={down}
        onPointerMove={move}
        onPointerLeave={(event) => event.isPrimary && onPoint(null)}
        onPointerUp={(event) => editor.pointerUp(event.pointerId)}
        onPointerCancel={(event) => editor.pointerCancel(event.pointerId)}
        onDoubleClick={(event) => editor.doubleClick(at(event))}
      />
      {view.textInput !== null && <TextField editor={editor} view={view} />}
    </>
  );
}

function TextField({ editor, view }: Props) {
  const { textInput, camera } = view;
  if (textInput === null) {
    return null;
  }
  const [left, top] = toScreen(camera, textInput.position);
  const [width, height] = measureText(textInput.text);
  return (
    <textarea
      autoFocus
      maxLength={MAX_TEXT}
      className="text-input"
      aria-label="Text"
      value={textInput.text}
      onChange={(event) => editor.typeText(event.target.value)}
      onBlur={() => editor.finishText()}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          editor.finishText();
        }
        // Letters typed here are not shortcuts.
        event.stopPropagation();
      }}
      style={{
        left,
        top,
        width: width + FONT_SIZE,
        height,
        color: INK[textInput.color],
        fontSize: FONT_SIZE,
        lineHeight: `${LINE_HEIGHT}px`,
        transform: `scale(${camera.zoom})`,
      }}
    />
  );
}

function at(event: { clientX: number; clientY: number }): Point {
  return [event.clientX, event.clientY];
}

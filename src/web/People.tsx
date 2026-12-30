import { type FocusEvent, type KeyboardEvent, useRef, useState, useSyncExternalStore } from "react";
import { MAX_NAME } from "../shared/messages.js";
import type { Camera } from "./camera.js";
import type { Connection } from "./connection.js";
import { INK } from "./draw.js";
import type { Others } from "./others.js";
import { Icon } from "./Tray.js";
import { cleanName, savedName, saveName } from "./visited.js";

/** Shows where the pointers of the other people are. */
export function Cursors({ others, camera }: { others: Others; camera: Camera }) {
  const list = useSyncExternalStore(others.subscribe, () => others.list);
  const { zoom, corner } = camera;
  return (
    <div className="cursors" aria-hidden="true">
      {/* Moves with the board at once. Only the pointers in it glide. */}
      <div style={{ transform: `scale(${zoom}) translate(${-corner[0]}px, ${-corner[1]}px)` }}>
        {list.map(
          ({ id, name, color, position }) =>
            position !== null && (
              <div
                key={id}
                className="cursor"
                style={{ translate: `${position[0]}px ${position[1]}px`, color: INK[color] }}
              >
                <div style={{ scale: 1 / zoom }}>
                  <svg viewBox="0 0 24 24">
                    <path d="M2 2l6 16 3-7 7-3z" />
                  </svg>
                  <span style={{ borderColor: INK[color] }}>{name}</span>
                </div>
              </div>
            ),
        )}
      </div>
    </div>
  );
}

/** The way back to the first page, and a panel with the link, the name and who is here. */
export function Sharing({ connection }: { connection: Connection }) {
  const { others } = connection;
  const list = useSyncExternalStore(others.subscribe, () => others.list);
  const [name, setName] = useState(savedName);
  const [copied, setCopied] = useState("");
  const link = useRef<HTMLInputElement>(null);

  const copy = async (): Promise<void> => {
    link.current?.select();
    try {
      await navigator.clipboard.writeText(location.origin + location.pathname);
      setCopied("Link copied.");
    } catch {
      setCopied("Copy the selected link yourself. The browser did not allow it.");
    }
  };

  const rename = (event: FocusEvent<HTMLInputElement>): void => {
    const cleaned = cleanName(event.target.value);
    setName(cleaned);
    saveName(cleaned);
    connection.rename(cleaned);
  };

  const typed = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.target.blur();
    }
    // Letters typed here are not shortcuts.
    event.stopPropagation();
  };

  return (
    <div className="corner left">
      <a href="/" aria-label="All boards" title="All boards">
        <Icon>
          <path d="M4 11l8-7 8 7M6 10v10h12V10" />
        </Icon>
      </a>
      <button className="share" popoverTarget="sharing">
        Share
        {list.length > 0 && (
          <span aria-label={`${list.length + 1} people here`}>{list.length + 1}</span>
        )}
      </button>
      <div
        id="sharing"
        className="sharing"
        popover="auto"
        onKeyDown={typed}
        onToggle={() => setCopied("")}
      >
        <label htmlFor="link">Link to this board</label>
        <div className="link">
          <input
            id="link"
            ref={link}
            readOnly
            value={location.origin + location.pathname}
            onFocus={(event) => event.target.select()}
          />
          <button className="main-action" onClick={copy}>
            Copy
          </button>
        </div>
        <p role="status">{copied ||
            "Anyone with this link can draw, change and delete here. A board that nobody opens for 30 days is deleted."}</p>
        <label htmlFor="name">Your name</label>
        <input
          id="name"
          maxLength={MAX_NAME}
          autoComplete="nickname"
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={rename}
        />
        <h2>Here now</h2>
        <ul>
          <li>You</li>
          {list.map((each) => (
            <li key={each.id} style={{ color: INK[each.color] }}>
              <span>{each.name}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

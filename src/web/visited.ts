/** What this browser remembers about the user. There are no accounts. */

import { MAX_NAME } from "../shared/messages.js";

export interface Visited {
  id: string;
  /** When it was last opened, in milliseconds since 1970. */
  opened: number;
  /** A small picture as a data URL. */
  picture: string | null;
}

const BOARDS = "boards";
const NAME = "name";
/** Pictures need much more space than links, so older boards are listed without one. */
const MAX_PICTURES = 30;

/** The boards that were opened in this browser, latest first. */
export function visitedBoards(): Visited[] {
  try {
    const boards: unknown = JSON.parse(localStorage.getItem(BOARDS) ?? "[]");
    return Array.isArray(boards) ? (boards as Visited[]) : [];
  } catch {
    return [];
  }
}

export function rememberVisit(id: string): void {
  const boards = visitedBoards();
  const picture = boards.find((each) => each.id === id)?.picture ?? null;
  save([{ id, opened: Date.now(), picture }, ...boards.filter((each) => each.id !== id)]);
}

export function rememberPicture(id: string, picture: string | null): void {
  save(visitedBoards().map((each) => (each.id === id ? { ...each, picture } : each)));
}

export function forgetBoard(id: string): void {
  save(visitedBoards().filter((each) => each.id !== id));
}

function save(boards: Visited[]): void {
  const withoutPictures = boards.map((each) => ({ ...each, picture: null }));
  const some = boards.map((each, i) => (i < MAX_PICTURES ? each : withoutPictures[i]));
  // The links matter most, if there is not enough space for everything.
  if (!store(BOARDS, JSON.stringify(some))) {
    store(BOARDS, JSON.stringify(withoutPictures));
  }
}

export function savedName(): string {
  try {
    return cleanName(localStorage.getItem(NAME) ?? "");
  } catch {
    return cleanName("");
  }
}

export function saveName(name: string): void {
  store(NAME, name);
}

/** Makes a name that the server accepts. */
export function cleanName(name: string): string {
  return name.trim().slice(0, MAX_NAME).trim() || "Guest";
}

function store(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    // The browser's storage is full or turned off.
    return false;
  }
}

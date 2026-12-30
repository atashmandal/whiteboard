/** What the server and the browsers say to each other. */

import { z } from "zod";
import { type Change, type Color, COLORS, type Point, type Shape } from "./board.js";

/** The page keeps to these limits. The server refuses whatever does not. */
export const MAX_COORDINATE = 10_000_000;
export const MAX_POINTS = 5_000;
export const MAX_TEXT = 5_000;
export const MAX_CHANGES = 200;
export const MAX_NAME = 30;
/** In characters. The page sends less, unless a single shape is bigger. */
export const MAX_MESSAGE = 500_000;
export const USUAL_MESSAGE = 200_000;

/** How much fits on a board, in characters as it is stored. */
export const MAX_BOARD = 3_000_000;
/** Counted for each shape as well, because many small ones are slow to draw. */
export const SHAPE_COST = 200;

export const MAX_PEOPLE = 30;

/**
 * How many changes one connection may make. The page stays below what the server
 * allows, so only someone who does not use the page is ever stopped.
 */
export const PAGE_SPEED = { max: 200, perSecond: 25 } as const;
export const SERVER_SPEED = { max: 300, perSecond: 40 } as const;
/** The same for messages of any kind. The page sends at most about 20 a second. */
export const MESSAGE_SPEED = { max: 200, perSecond: 40 } as const;

/** Each browser tab counts its changes from 1. */
export interface NumberedChange {
  number: number;
  change: Change;
}

export interface ConfirmedChange {
  change: Change;
  /** Only for the tab that made it. */
  number?: number;
}

/** Someone who has the board open. */
export interface Person {
  /** Made by the server for each connection. It gives no access to anything. */
  id: string;
  name: string;
  color: Color;
}

export type FromBrowser =
  | { type: "changes"; changes: NumberedChange[] }
  /** Tells the others who this is. */
  | { type: "me"; name: string }
  /** Where the pointer is on the board. `null` if it is not on it. */
  | { type: "cursor"; position: Point | null };

export type FromServer =
  /** Everything on the board, with this tab's changes up to number `last`. Sent first. */
  | { type: "board"; shapes: Shape[]; last: number }
  /** Sent instead if nobody has created this board. */
  | { type: "missing" }
  /** Sent instead if too many people are here. */
  | { type: "crowded" }
  /** The board is full. Not all of this tab's changes up to number `last` were made. */
  | { type: "full"; last: number }
  /** Changes in the order that counts for everyone. Their sender gets them too. */
  | { type: "changes"; changes: ConfirmedChange[] }
  /** Everyone else who is here. Sent each time that changes. */
  | { type: "people"; people: Person[] }
  | { type: "cursor"; id: string; position: Point | null };

/** The code with which the server closes a connection. Codes from 4000 are free to use. */
export const BAD_MESSAGE = 4000;
export const TOO_FAST = 4001;

/** Shows that a connection still works. */
export const PING = { question: "ping", answer: "pong" } as const;

const id = z.string().regex(/^[\w-]{1,64}$/);
const coordinate = z.number().min(-MAX_COORDINATE).max(MAX_COORDINATE);
const point = z.tuple([coordinate, coordinate]);
const color = z.enum(COLORS);
const text = z.string().max(MAX_TEXT);
const common = { id, color, position: point };

const shape = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("stroke"),
    ...common,
    points: z.array(point).min(1).max(MAX_POINTS),
  }),
  z.strictObject({ kind: z.enum(["rectangle", "ellipse", "arrow"]), ...common, size: point }),
  z.strictObject({ kind: z.literal("text"), ...common, text }),
]);

const change = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("add"), shape }),
  z.strictObject({
    type: z.literal("edit"),
    id,
    edit: z.strictObject({
      position: point.optional(),
      color: color.optional(),
      text: text.optional(),
    }),
  }),
  z.strictObject({ type: z.literal("remove"), id }),
]);

const numbered = z.strictObject({ number: z.int().positive(), change });

const fromBrowser = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("changes"), changes: z.array(numbered).min(1).max(MAX_CHANGES) }),
  z.strictObject({ type: z.literal("me"), name: z.string().trim().min(1).max(MAX_NAME) }),
  z.strictObject({ type: z.literal("cursor"), position: point.nullable() }),
]);

/** Checks the name of a browser tab. */
export function isTab(name: string | null): name is string {
  return id.safeParse(name).success;
}

/** Reads a message from a browser. Returns `null` if it is not valid. */
export function readFromBrowser(message: string): FromBrowser | null {
  if (message.length > MAX_MESSAGE) {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(message);
  } catch {
    return null;
  }
  // JSON has no "undefined", so an optional part is either missing or has a value.
  return (fromBrowser.safeParse(json).data as FromBrowser | undefined) ?? null;
}

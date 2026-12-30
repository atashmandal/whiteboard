/** What the server and the browsers say to each other. */

import { z } from "zod";
import { type Change, COLORS, type Shape } from "./board.js";

/** The page keeps to these limits. The server refuses whatever does not. */
export const MAX_COORDINATE = 10_000_000;
export const MAX_POINTS = 5_000;
export const MAX_TEXT = 5_000;
export const MAX_CHANGES = 200;

/** Each browser tab counts its changes from 1. */
export interface NumberedChange {
  number: number;
  change: Change;
}

export interface ConfirmedChange extends NumberedChange {
  /** The name of the tab that made it. */
  by: string;
}

export interface FromBrowser {
  type: "changes";
  changes: NumberedChange[];
}

export type FromServer =
  /** Everything on the board, with this tab's changes up to number `last`. Sent first. */
  | { type: "board"; shapes: Shape[]; last: number }
  /** Sent instead if nobody has created this board. */
  | { type: "missing" }
  /** Changes in the order that counts for everyone. Their sender gets them too. */
  | { type: "changes"; changes: ConfirmedChange[] };

/** The code with which the server closes a connection. Codes from 4000 are free to use. */
export const BAD_MESSAGE = 4000;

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

const fromBrowser = z.strictObject({
  type: z.literal("changes"),
  changes: z.array(z.strictObject({ number: z.int().positive(), change })).min(1).max(MAX_CHANGES),
});

/** Checks the name of a browser tab. */
export function isName(name: string | null): name is string {
  return id.safeParse(name).success;
}

/** Reads a message from a browser. Returns `null` if it is not valid. */
export function readFromBrowser(message: string): FromBrowser | null {
  let json: unknown;
  try {
    json = JSON.parse(message);
  } catch {
    return null;
  }
  // JSON has no "undefined", so an optional part is either missing or has a value.
  return (fromBrowser.safeParse(json).data as FromBrowser | undefined) ?? null;
}

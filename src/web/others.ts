import type { Point } from "../shared/board.js";
import type { Person } from "../shared/messages.js";

export interface Other extends Person {
  /** Where their pointer is on the board. `null` if it is not on it. */
  position: Point | null;
}

/** The other people on the board. */
export class Others {
  /** A new list each time something changes. */
  list: readonly Other[] = [];
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Takes over who is here now. Those who stayed keep their position. */
  set(people: readonly Person[]): void {
    const positions = new Map(this.list.map(({ id, position }) => [id, position]));
    this.update(people.map((each) => ({ ...each, position: positions.get(each.id) ?? null })));
  }

  move(id: string, position: Point | null): void {
    this.update(this.list.map((each) => (each.id === id ? { ...each, position } : each)));
  }

  private update(list: Other[]): void {
    this.list = list;
    this.listeners.forEach((listener) => listener());
  }
}

/**
 * Allows a number of things at once, and then only so many a second.
 *
 * It is like a bucket that is filled at a constant speed. Taking more than is in it
 * is not possible.
 */
export class Allowance {
  private left: number;
  private filled: number;

  constructor(
    private readonly max: number,
    private readonly perSecond: number,
  ) {
    this.left = max;
    this.filled = Date.now();
  }

  /** How many can be taken now. */
  get available(): number {
    const now = Date.now();
    this.left = Math.min(this.max, this.left + ((now - this.filled) / 1000) * this.perSecond);
    this.filled = now;
    return Math.floor(this.left);
  }

  /** Takes a number of them, or nothing if there are not enough. */
  take(count: number): boolean {
    if (count > this.available) {
      return false;
    }
    this.left -= count;
    return true;
  }
}

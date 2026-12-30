import { DurableObject } from "cloudflare:workers";
import { Allowance } from "../shared/allowance.js";

/**
 * Limits how many boards one internet address can start. There is one of these for each
 * address, so its count is exact. Cloudflare's own rate limit counts on each machine
 * separately, and let most of a quick series of new boards through.
 *
 * The count is only in memory. It is lost after some quiet seconds, which is much
 * cheaper than storing it and still stops a flood.
 */
export class Gate extends DurableObject {
  private readonly boards = new Allowance(
    this.env.NEW_BOARDS_PER_MINUTE,
    this.env.NEW_BOARDS_PER_MINUTE / 60,
  );

  mayStartBoard(): boolean {
    return this.boards.take(1);
  }
}

# Whiteboard

A whiteboard that several people draw on together, live. No account needed: start a board and share its link.

**Try it: https://whiteboard.atashmandal.workers.dev**

![Three people planning a trip on one board](docs/board.png)

- Pen, rectangles, ellipses, arrows and text, on a board without edges
- Everyone's changes and pointers appear live
- Keeps working offline, and sends your changes when the connection is back
- Undo takes back only your own changes
- Works on phones

Anyone who has a board's link can draw on it. A board is deleted after 30 days without use.

## How it works

```mermaid
flowchart LR
    A[Browser] <-->|WebSocket| B
    C[Browser] <-->|WebSocket| B
    subgraph Cloudflare
        W[Worker] -->|finds the board| B[Board server]
        B --> S[(SQLite)]
    end
    A -->|new board| W
```

Each board has its own small server, a Cloudflare Durable Object. There is exactly one for each board, so the
order in which changes arrive there is the order for everyone.

- **No waiting.** The page keeps the board as the server confirmed it, and your unconfirmed changes on top. You see
  your own line at once, and everyone ends with the same board.
- **Conflicts.** Each part of a shape (position, color, text) keeps the last change that reached the server. One person
  can move a box while another paints it. Two people typing in the same text do not merge.
- **Nothing lost, nothing twice.** Each tab numbers its changes, and the server stores the last number together with
  the changes. After a lost connection, the tab sends what is missing and the server skips what it has.
- **Closed while offline.** Unsent changes stay in the browser, and are sent at the next visit to the board.
- **Quiet boards cost nothing.** A board leaves memory when nothing happens, while its browsers stay connected.
- **Limits.** Speed, size and people per board are limited, and so are new boards per internet address.

## Performance

Measured on the live site on 30 December 2026, with all connections from one computer. It is the time until a new shape
reached another user. Each of the other people moved the pointer all the time and made two changes a second.

| People on the board | Half within | 95% within |
|---|---|---|
| 2 | 100 ms | 118 ms |
| 5 | 86 ms | 99 ms |
| 15 | 81 ms | 101 ms |
| 30 (the most allowed) | 90 ms | 104 ms |

Most of this is probably the way to the server and back, because it does not grow with the number of people.

**The free plan** allows 100,000 stored rows a day for the whole site. A new shape takes up to 3 and any other change up
to 2. That is about 33,000 shapes a day, or about 80 minutes of dragging without a break. After that, the site
stops until midnight UTC.

## Run it

You need Node.js 22.19 or newer. A Cloudflare account is only needed to put it online.

```bash
npm ci
npm run dev      # then open the address that it shows
```

## Tests

```bash
npm run check    # types
npm test         # uses Microsoft Edge; for Chrome, set BROWSER_CHANNEL=chrome
```

- **Simulations:** hundreds of random runs with several users, delays and lost connections. All must end with the same
  board. Each has a seed, so a failure can be repeated.
- **Server:** real connections to the real server code, also across a restart.
- **Browser:** drawing, sharing and working offline in a real browser.
- **Live site:** `LIVE_SITE=<address> npx vitest run tests/live.test.ts` lets 8 users make random changes while connections
  are cut, then measures the speed. It uses the site's daily limits.

## Code

| Folder | What it does |
|---|---|
| `src/shared` | The board, its changes, and the messages between page and server |
| `src/server` | The Worker, the board server and the limit on new boards |
| `src/web` | The page: drawing, sync, offline changes and undo |

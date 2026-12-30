import { useEffect, useState } from "react";
import { createBoard } from "./connection.js";
import { forgetBoard, visitedBoards } from "./visited.js";

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The first page: starts a board, or goes back to an earlier one. */
export function Start({ text }: { text: string }) {
  const [error, setError] = useState("");
  const [boards, setBoards] = useState(visitedBoards);

  useEffect(() => {
    const reload = (): void => setBoards(visitedBoards());
    // Another tab changed the list, or the user came back to this page.
    addEventListener("storage", reload);
    addEventListener("pageshow", reload);
    return () => {
      removeEventListener("storage", reload);
      removeEventListener("pageshow", reload);
    };
  }, []);

  const create = async (): Promise<void> => {
    try {
      location.assign(`/b/${await createBoard()}`);
    } catch (error) {
      // `fetch` fails with a TypeError if there is no connection.
      setError(
        error instanceof Error && !(error instanceof TypeError)
          ? error.message
          : "The board could not be created. Check your connection, then try again.",
      );
    }
  };

  const forget = (id: string): void => {
    const question =
      "Remove this board from your list? The board stays, but you can only open it again with its link.";
    if (confirm(question)) {
      forgetBoard(id);
      setBoards(visitedBoards());
    }
  };

  return (
    <main className="start">
      <header>
        <h1>Whiteboard</h1>
        <p>{text}</p>
        <button className="main-action" onClick={create}>
          New board
        </button>
        {error !== "" && <p role="alert">{error}</p>}
      </header>
      {boards.length > 0 && (
        <section aria-labelledby="your-boards">
          <h2 id="your-boards">Your boards</h2>
          <p>
            Boards you have opened in this browser. To open one elsewhere, share its link. A board
            that nobody opens for 30 days is deleted.
          </p>
          <ul className="boards">
            {boards.map(({ id, opened, picture }) => {
              const date = DATE.format(opened);
              return (
                <li key={id}>
                  <a href={`/b/${id}`} aria-label={`Board opened ${date}`}>
                    {picture === null ? <span>No picture yet</span> : <img src={picture} alt="" />}
                  </a>
                  <time dateTime={new Date(opened).toISOString()}>{date}</time>
                  <button aria-label={`Remove board opened ${date}`} onClick={() => forget(id)}>
                    Remove
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </main>
  );
}

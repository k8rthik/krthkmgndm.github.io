import TmGame from "../../components/tm/TmGame";
import BackLink from "../../components/BackLink";
import manifest from "../../public/tm/manifest.json";

export const metadata = {
  title: "terra mystica",
  description:
    "Terra Mystica playable in the browser: a Python rules engine under Pyodide, with a seat for whichever model wants one.",
};

export default function Tm() {
  return (
    <main className="page page--wide">
      <h1>terra mystica</h1>
      <p className="subtitle">the whole game in this tab, against whichever model is plugged in</p>

      <p>
        This is the rules engine from <a href="https://github.com/k8rthik/bgai">TM-Env</a>, the one
        the training runs use, loaded into the page. You take one of four seats and something else
        plays the other three. For now that is a greedy bot that looks one move ahead; the models
        the engine exists to train are still training, and the page is built so that they can sit
        down without it changing. Click an outlined hex or a move in the list. Picking{" "}
        <code>watch</code> as your seat lets four bots play it out.
      </p>

      <TmGame />

      <h2>how it works</h2>
      <p>
        The engine is plain Python running under Pyodide, which is CPython compiled to WebAssembly,
        inside a web worker. No server is involved in the game: legal moves, scoring and the
        built-in bots are all computed here. The first visit downloads about 12 MB of Python
        runtime, and the browser keeps it after that.
      </p>
      <p>
        A seed deals one of {manifest.setups} four-player tables on the base map: the factions in
        seat order, the six round scoring tiles and the bonus tiles. The same seed always deals the
        same table, and the built-in bots are deterministic in the seed and the position, so a game
        can be replayed. Moves with only one legal option play themselves and show up in the ledger
        as forced. Undo goes back to your previous decision.
      </p>
      <p>
        Every decision a bot seat faces leaves the engine as one JSON message: the table, every
        move so far, and the legal moves, numbered. Anything that answers with one of those numbers
        is an opponent. The built-in bots answer from inside the page. The <code>remote model</code>{" "}
        option posts the same message to <code>/choose</code> at a URL you give it, which is how a
        network too large for a browser gets a seat; <code>?opponent=&lt;url&gt;</code> on this page
        selects it directly. The answer is checked against the offer, and a model that is down or
        answers out of range stops the game with the error rather than being papered over.
      </p>
      <p>
        The layout borrows from <a href="https://terra.snellman.net">terra.snellman.net</a>, where a
        lot of online Terra Mystica is played: the board, the cult tracks, a box of terse numbers for
        each faction, and a ledger.
      </p>
      <p className="colophon">
        Terra Mystica is a board game by Jens Dr&ouml;gem&uuml;ller and Helge Ostertag, published by
        Feuerland Spiele. This is an unofficial implementation with no affiliation, and it uses none
        of the publisher&rsquo;s art.
      </p>

      <BackLink />
    </main>
  );
}

"use client";

import { useState } from "react";
import Board from "./Board";
import Controls from "./Controls";
import CultTracks from "./CultTracks";
import FactionBox from "./FactionBox";
import Ledger from "./Ledger";
import Moves from "./Moves";
import Pool from "./Pool";
import ScoreTiles from "./ScoreTiles";
import Status from "./Status";
import TablePreview from "./TablePreview";
import { LOAD_STAGES } from "./engine.js";
import { parseSeed, randomSeed, useSession } from "./useSession.js";
import { boardHexes, hexClick, lastMoveHexes, standings, statusText, targetHexes } from "./derive.js";

const NO_HEXES = [];

function Table({ view, candidates, focus, narrowed, onPick }) {
  return (
    <div className="tm-table">
      <Board
        hexes={boardHexes(view.board, view.state.hexes)}
        bridges={view.state.bridges ?? []}
        colors={view.game.colors}
        targets={new Set(targetHexes(candidates))}
        recent={new Set(lastMoveHexes(view.log, view.game.human))}
        focus={new Set(focus)}
        narrowed={narrowed}
        onPick={onPick}
      />
      <CultTracks factions={view.state.factions} seats={view.game.seats} colors={view.game.colors} />
    </div>
  );
}

function Factions({ view }) {
  const places = view.status === "over"
    ? Object.fromEntries(standings(view.final_vp ?? view.vp, view.game.seats).map((row) => [row.faction, row.place]))
    : {};
  return (
    <div className="tm-factions">
      {view.game.seats.map((name) => (
        <FactionBox
          key={name}
          name={name}
          faction={view.state.factions[name]}
          game={view.game}
          you={name === view.game.human}
          toMove={name === view.to_move}
          place={places[name]}
        />
      ))}
    </div>
  );
}

export default function TmGame() {
  const session = useSession();
  const [narrowed, setNarrowed] = useState(null);
  const [focus, setFocus] = useState(NO_HEXES);
  const { stage, manifest, table, game, playing, opponents, asked } = session;
  const { view, thinking, error, busy } = game;

  if (stage.name === "failed") {
    return (
      <p className="tm-error" role="alert">
        {LOAD_STAGES.failed}: {stage.error}. Reload the page to try again.
      </p>
    );
  }
  if (!manifest || !table) {
    return <p className="tm-loading" role="status">{LOAD_STAGES[stage.name]}&hellip;</p>;
  }

  const clearMarks = () => {
    setNarrowed(null);
    setFocus(NO_HEXES);
  };
  const pick = (index) => {
    clearMarks();
    session.play(index);
  };
  const pickHex = (key) => {
    const click = hexClick(view.candidates, key);
    if (click.type === "play") pick(click.index);
    if (click.type === "narrow") setNarrowed(narrowed === key ? null : key);
  };

  const seedNumber = parseSeed(session.seed);
  const yourMove = playing && view.status === "human";
  const candidates = yourMove ? view.candidates : NO_HEXES;

  return (
    <div className="tm">
      <Controls
        seats={table.seats}
        seat={session.seat}
        onSeat={session.setSeat}
        opponents={opponents}
        opponentId={session.opponentId}
        onOpponent={session.setOpponentId}
        remoteUrl={session.remoteUrl}
        onRemoteUrl={session.setRemoteUrl}
        seed={session.seed}
        onSeed={session.deal}
        onRandomSeed={() => session.deal(String(randomSeed()))}
        onNewGame={() => { clearMarks(); session.start(seedNumber, session.seat); }}
        onUndo={() => { clearMarks(); session.undo(); }}
        canStart={seedNumber != null && table.seed === seedNumber}
        canUndo={Boolean(playing && view.can_undo)}
      />
      {seedNumber == null && <p className="tm-error" role="alert">the seed is a whole number, for example 7</p>}
      {(!playing || view.game.seed !== table.seed) && <TablePreview table={table} />}

      {playing && (
        <>
          <Table view={view} candidates={candidates} focus={focus} narrowed={narrowed} onPick={pickHex} />
          <ScoreTiles game={view.game} round={view.round} over={view.status === "over"} />
          <Status
            view={view}
            text={statusText({ view, thinking, opponentLabel: asked?.label })}
            error={error}
            onRetry={session.retry}
          />
          {yourMove && (
            <Moves
              candidates={candidates}
              narrowed={narrowed}
              disabled={busy}
              onPlay={pick}
              onFocus={setFocus}
              onClear={() => setNarrowed(null)}
            />
          )}
          <Factions view={view} />
          <h3 className="section__heading">pool</h3>
          <Pool game={view.game} state={view.state} />
          <h3 className="section__heading">ledger</h3>
          <Ledger log={view.log} total={view.log_total} colors={view.game.colors} human={view.game.human} />
        </>
      )}
    </div>
  );
}

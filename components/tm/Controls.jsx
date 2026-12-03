import { useEffect, useState } from "react";
import { seatOptions } from "./derive.js";

// a text field that reports its value when the visitor is done typing
function CommittedInput({ value, onCommit, ...rest }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => { if (draft !== value) onCommit(draft); };
  return (
    <input
      {...rest}
      className="elo-select"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => { if (event.key === "Enter") commit(); }}
    />
  );
}

export default function Controls({
  seats, seat, onSeat, opponents, opponentId, onOpponent, remoteUrl, onRemoteUrl,
  seed, onSeed, onRandomSeed, onNewGame, onUndo, canStart, canUndo,
}) {
  const chosen = opponents.find((o) => o.id === opponentId);
  return (
    <div className="erc-controls tm-controls">
      <label>
        seat{" "}
        <select className="elo-select" value={seat} onChange={(event) => onSeat(event.target.value)}>
          {seatOptions(seats).map(({ value, label }) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>
      <label>
        opponent{" "}
        <select className="elo-select" value={opponentId ?? ""} onChange={(event) => onOpponent(event.target.value)}>
          {opponents.map(({ id, label }) => (
            <option key={id} value={id}>{label}</option>
          ))}
        </select>
      </label>
      {chosen?.needs === "url" && (
        <label>
          url{" "}
          <CommittedInput
            type="url"
            name="opponent-url"
            size={24}
            placeholder="http://127.0.0.1:8770"
            value={remoteUrl}
            onCommit={onRemoteUrl}
          />
        </label>
      )}
      <label>
        seed{" "}
        <input
          className="elo-select"
          name="seed"
          inputMode="numeric"
          size={7}
          value={seed}
          onChange={(event) => onSeed(event.target.value)}
        />
      </label>
      <button type="button" className="btn-link" onClick={onRandomSeed}>[random seed]</button>
      <button type="button" className="btn-link" onClick={onNewGame} disabled={!canStart}>[new game]</button>
      <button type="button" className="btn-link" onClick={onUndo} disabled={!canUndo}>[undo]</button>
    </div>
  );
}

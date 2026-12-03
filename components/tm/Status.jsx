import { RECENT_MAX, recentMoves, standings } from "./derive.js";

function Recent({ view }) {
  const recent = recentMoves(view.log, view.game.human).slice(-RECENT_MAX);
  if (recent.length === 0) return null;
  return (
    <ul className="tm-recent" aria-label="latest moves">
      {recent.map((entry) => (
        <li key={entry.i} className={entry.forced ? "tm-forced" : undefined}>
          <span className={`tm-swatch tm-c-${view.game.colors[entry.faction]}`} aria-hidden="true" />
          {entry.faction}: {entry.text}
          {entry.vp_gain ? ` (+${entry.vp_gain} vp)` : ""}
        </li>
      ))}
    </ul>
  );
}

function Final({ view }) {
  return (
    <ol className="tm-final" aria-label="final scores">
      {standings(view.final_vp ?? view.vp, view.game.seats).map(({ faction, vp, place }) => (
        <li key={faction} value={place} data-faction={faction}>
          <span className={`tm-swatch tm-c-${view.game.colors[faction]}`} aria-hidden="true" />
          {faction}{faction === view.game.human ? " (you)" : ""} <b>{vp}</b> vp
        </li>
      ))}
    </ol>
  );
}

export default function Status({ view, text, error, onRetry }) {
  return (
    <div className="tm-status">
      <p className="tm-status__line" role="status" aria-live="polite" data-status={view.status} data-version={view.version}>
        <b>{text}</b>
      </p>
      {error && (
        <p className="tm-error" role="alert">
          {error}{" "}
          <button type="button" className="btn-link" onClick={onRetry}>[retry]</button>{" "}
          or pick another opponent above.
        </p>
      )}
      {view.status === "over" ? <Final view={view} /> : <Recent view={view} />}
    </div>
  );
}

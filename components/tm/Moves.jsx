import { groupCandidates, narrowCandidates } from "./derive.js";

export default function Moves({ candidates, narrowed, disabled, onPlay, onFocus, onClear }) {
  const groups = groupCandidates(narrowCandidates(candidates, narrowed));
  return (
    <div className="tm-moves" onMouseLeave={() => onFocus([])}>
      {narrowed && (
        <p className="tm-moves__narrow">
          moves on {narrowed}{" "}
          <button type="button" className="btn-link" onClick={onClear}>[all moves]</button>
        </p>
      )}
      {groups.map(({ verb, label, items }) => (
        <div key={verb} className="tm-moves__group">
          <span className="tm-label">{label}</span>
          <span className="tm-moves__list">
            {items.map((c) => (
              <button
                key={c.index}
                type="button"
                className="btn-link"
                data-index={c.index}
                disabled={disabled}
                title={c.move}
                onClick={() => onPlay(c.index)}
                onMouseEnter={() => onFocus(c.hexes)}
                onFocus={() => onFocus(c.hexes)}
                onBlur={() => onFocus([])}
              >
                {c.text}
              </button>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

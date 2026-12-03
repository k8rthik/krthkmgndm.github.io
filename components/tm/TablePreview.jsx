// The table a seed would deal, shown until that game is started.
export default function TablePreview({ table }) {
  return (
    <p className="tm-preview">
      seed {table.seed} deals{" "}
      {table.seats.map((faction, k) => (
        <span key={faction}>
          {k > 0 && ", "}
          <span className={`tm-swatch tm-c-${table.colors[faction]}`} aria-hidden="true" />
          {faction}
        </span>
      ))}
      ; scoring {table.score_tiles.join(", ")}; bonus tiles {table.bonus_tiles.join(", ")}. [new game] starts it.
    </p>
  );
}

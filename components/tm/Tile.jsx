// A game tile as text: id in bold, each clause of its text on its own line.
export default function Tile({ id, text, note, mark }) {
  const lines = String(text ?? "").split(" | ").filter(Boolean);
  return (
    <span className={`tm-tile${mark ? ` tm-tile--${mark}` : ""}`}>
      <b>{id}</b>
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
      {note && <span className="tm-tile__note">{note}</span>}
    </span>
  );
}

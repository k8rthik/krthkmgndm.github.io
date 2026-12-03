export default function Ledger({ log, total, colors, human }) {
  const rows = [...log].reverse();
  return (
    <>
      <div className="elo-tablewrap tm-ledger">
        <table className="elo-data">
          <thead>
            <tr>
              <th>round</th>
              <th className="elo-left">faction</th>
              <th className="elo-left">move</th>
              <th>vp</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((entry) => (
              <tr key={entry.i} className={entry.forced ? "tm-forced" : undefined}>
                <td>{entry.round}</td>
                <td className="elo-left">
                  <span className={`tm-swatch tm-c-${colors[entry.faction]}`} aria-hidden="true" />
                  {entry.faction}
                  {entry.faction === human ? " (you)" : ""}
                </td>
                <td className="elo-left">{entry.text}{entry.forced ? " (forced)" : ""}</td>
                <td>{entry.vp_gain ? `+${entry.vp_gain}` : ""}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="elo-left elo-dim">no moves yet</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {total > log.length && <p className="elo-sub">the last {log.length} of {total} moves</p>}
    </>
  );
}

import { CULTS, cultRows } from "./derive.js";

export default function CultTracks({ factions, seats, colors }) {
  return (
    <table className="tm-cults">
      <caption>cult tracks</caption>
      <thead>
        <tr>
          <th scope="col" aria-label="level" />
          {CULTS.map((cult) => (
            <th key={cult} scope="col">{cult}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {cultRows(factions, seats).map(({ level, cells }) => (
          <tr key={level}>
            <th scope="row">{level}</th>
            {cells.map((here, k) => (
              <td key={CULTS[k]}>
                {here.map((faction) => (
                  <span key={faction} className={`tm-marker tm-c-${colors[faction]}`} title={`${faction}: ${CULTS[k]} ${level}`}>
                    {faction[0]}
                  </span>
                ))}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

import Tile from "./Tile";
import { incomeLine, resourceLine, trackLine } from "./derive.js";

function flags({ toMove, passed, place }) {
  return [place && `place ${place}`, toMove && "to move", passed && "passed"].filter(Boolean).join(", ");
}

export default function FactionBox({ name, faction, game, you, toMove, place }) {
  const flag = flags({ toMove, passed: faction.passed, place });
  return (
    <section className={`tm-faction tm-c-${game.colors[name]}${toMove ? " tm-faction--move" : ""}`} data-faction={name}>
      <h3 className="tm-faction__bar">
        <span>{name}{you ? " (you)" : ""}</span>
        {flag && <span>{flag}</span>}
      </h3>
      <p className="tm-lines">
        <span data-line="resources">{resourceLine(faction)}</span>
        <span>{trackLine(faction)}</span>
        <span>{incomeLine(faction)}</span>
      </p>
      <p className="tm-tiles">
        {faction.bonus && <Tile id={faction.bonus} text={game.bonus_tile_text?.[faction.bonus]} />}
        {faction.favors.map((id) => (
          <Tile key={id} id={id} text={game.favor_tile_text?.[id]} />
        ))}
        {faction.towns.map((id, k) => (
          <Tile key={`${id}-${k}`} id={id} text={game.town_tile_text?.[id]} />
        ))}
      </p>
    </section>
  );
}

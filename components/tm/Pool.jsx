import Tile from "./Tile";
import { bonusLeft, poolTiles } from "./derive.js";

const times = (count) => (count > 1 ? `x${count}` : null);

function Row({ label, children }) {
  return (
    <div className="tm-pool__row">
      <span className="tm-label">{label}</span>
      <span className="tm-tiles">{children}</span>
    </div>
  );
}

export default function Pool({ game, state }) {
  const taken = state.actions_taken ?? [];
  return (
    <div className="tm-pool">
      <Row label="bonus tiles">
        {bonusLeft(game, state).map(({ id, text, coins }) => (
          <Tile key={id} id={id} text={text} note={coins > 0 ? `+${coins} c` : null} />
        ))}
      </Row>
      <Row label="favors">
        {poolTiles(state.favors_left, game.favor_tile_text).map(({ id, text, count }) => (
          <Tile key={id} id={id} text={text} note={times(count)} />
        ))}
      </Row>
      <Row label="towns">
        {poolTiles(state.towns_left, game.town_tile_text).map(({ id, text, count }) => (
          <Tile key={id} id={id} text={text} note={times(count)} />
        ))}
      </Row>
      <Row label="power actions taken">{taken.length ? taken.join(", ") : "none this round"}</Row>
    </div>
  );
}

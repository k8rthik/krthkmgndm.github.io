import Tile from "./Tile";
import { roundMark } from "./derive.js";

export default function ScoreTiles({ game, round, over }) {
  return (
    <ol className="tm-scoring" aria-label="round scoring tiles">
      {game.score_tiles.map((id, k) => {
        const mark = roundMark(round, k + 1, over);
        return (
          <li key={`${k}-${id}`} aria-current={mark === "now" ? "step" : undefined}>
            <Tile id={`r${k + 1} ${id}`} text={game.score_tile_text?.[id]} mark={mark} note={mark === "now" ? "this round" : null} />
          </li>
        );
      })}
    </ol>
  );
}

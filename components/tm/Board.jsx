import { HEX_RADIUS, boardSize, hexCentre, hexCorners } from "./derive.js";

const LABEL_DY = 13.5;
const BUILDING_DY = -3;
const RING_INSET = 2.5;

const SHAPES = {
  D: <polygon points="-5,5 -5,-1 0,-6 5,-1 5,5" />,
  TP: <polygon points="-6,6 -6,-4 -3,-8 0,-4 0,-1 6,-1 6,6" />,
  TE: <circle r="6.5" />,
  SH: <path d="M-7,-7 Q0,-4 7,-7 Q4,0 7,7 Q0,4 -7,7 Q-4,0 -7,-7 Z" />,
  SA: <path d="M-5,-5.5 H5 A5.5,5.5 0 0 1 5,5.5 H-5 A5.5,5.5 0 0 1 -5,-5.5 Z M0,-5.5 V5.5" />,
};
const BUILDING_NAME = { D: "dwelling", TP: "trading post", TE: "temple", SH: "stronghold", SA: "sanctuary" };

const points = (corners) => corners.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");

function hexTitle(hex) {
  if (hex.river) return "river";
  const built = hex.building ? `, ${hex.owner} ${BUILDING_NAME[hex.building] ?? hex.building}` : "";
  return `${hex.key} ${hex.terrain}${built}`;
}

function Hex({ hex, centre, target, onPick }) {
  const act = target ? () => onPick(hex.key) : undefined;
  const onKeyDown = (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    onPick(hex.key);
  };
  return (
    <g className={`tm-hex tm-c-${hex.terrain}${target ? " tm-hex--target" : ""}`} data-hex={hex.key}>
      <polygon
        className="tm-hex__cell"
        points={points(hexCorners(centre))}
        onClick={act}
        {...(target ? { role: "button", tabIndex: 0, onKeyDown, "aria-label": `moves on ${hexTitle(hex)}` } : {})}
      >
        <title>{hexTitle(hex)}</title>
      </polygon>
      {!hex.river && (
        <text className="tm-hex__key" x={centre.x} y={centre.y + LABEL_DY} textAnchor="middle">
          {hex.key}
        </text>
      )}
    </g>
  );
}

function Ring({ hex, centre, kind }) {
  return (
    <polygon
      className={`tm-ring tm-ring--${kind} tm-c-${hex.terrain}`}
      points={points(hexCorners(centre, HEX_RADIUS - RING_INSET))}
    />
  );
}

function ringKind(key, { narrowed, focus, targets, recent }) {
  if (key === narrowed) return "picked";
  if (focus.has(key)) return "focus";
  if (targets.has(key)) return "target";
  return recent.has(key) ? "recent" : null;
}

export default function Board({ hexes, bridges, colors, targets, recent, focus, narrowed, onPick }) {
  const size = boardSize(hexes);
  const centres = new Map(hexes.map((hex) => [hex.key, hexCentre(hex)]));
  const marks = { narrowed, focus, targets, recent };
  return (
    <svg
      className="tm-board"
      viewBox={`0 0 ${size.width.toFixed(1)} ${size.height.toFixed(1)}`}
      role="group"
      aria-label="the board"
    >
      {hexes.map((hex) => (
        <Hex key={hex.key} hex={hex} centre={centres.get(hex.key)} target={targets.has(hex.key)} onPick={onPick} />
      ))}
      {bridges.map(([a, b, owner]) => {
        const from = centres.get(a);
        const to = centres.get(b);
        if (!from || !to) return null;
        const line = { x1: from.x, y1: from.y, x2: to.x, y2: to.y };
        return (
          <g key={`${a}-${b}`} className={`tm-bridge tm-c-${colors[owner]}`}>
            <line className="tm-bridge__under" {...line} />
            <line className="tm-bridge__over" {...line} />
          </g>
        );
      })}
      {hexes.filter((hex) => hex.building).map((hex) => {
        const { x, y } = centres.get(hex.key);
        return (
          <g
            key={hex.key}
            className={`tm-building tm-c-${colors[hex.owner]}`}
            data-building={hex.building}
            transform={`translate(${x.toFixed(2)} ${(y + BUILDING_DY).toFixed(2)})`}
          >
            {SHAPES[hex.building]}
          </g>
        );
      })}
      {hexes.map((hex) => {
        const kind = ringKind(hex.key, marks);
        return kind && <Ring key={hex.key} hex={hex} centre={centres.get(hex.key)} kind={kind} />;
      })}
    </svg>
  );
}

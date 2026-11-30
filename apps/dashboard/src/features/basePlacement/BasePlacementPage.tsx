// Base placement tester: put 3x3 bases around a structure and see whether the
// territory it claims is left with room for another one.
//
// Nothing here is read from or written to the database except the roster the
// name boxes offer. The layout is local to the browser (a per-viewer
// convenience, kept in localStorage when it works; see state.ts), and the
// rules are in placement.ts.

import { useMemo, useState } from 'react';
import { useTrackedServers } from '../../lib/trackedServers';
import { useAssignableMembers } from '../hive/hiveFormations';
import { BaseList, MEMBER_LIST_ID, MemberOptions, renamed } from './BaseList';
import './basePlacement.css';
import {
  BASE_SIZE,
  type Cell,
  type Structure,
  TILE_H,
  TILE_W,
  TRADE_SHOP,
  areaRect,
  baseCaption,
  baseRect,
  coordinateList,
  footprintRect,
  openSlots,
  packedExtra,
  refusal,
  refusalText,
  ringFor,
  sameCell,
  validSide,
} from './placement';
import { type State, load, save } from './state';

export { parseState } from './state';

const MARGIN = 3;

/** A caption longer than this is squeezed to the base's width rather than
 * spilling onto the neighbours; shorter ones keep their natural letter width. */
const CAPTION_FIT_FROM = 5;

function bounds(state: State) {
  const rects = [
    ...state.structures.flatMap((s) => [footprintRect(s), areaRect(s)]),
    ...state.bases.map(baseRect),
  ].filter((r) => r !== null);
  if (rects.length === 0) return { x0: -10, y0: -10, x1: 10, y1: 10 };
  return {
    x0: Math.min(...rects.map((r) => r.x0)) - MARGIN,
    y0: Math.min(...rects.map((r) => r.y0)) - MARGIN,
    x1: Math.max(...rects.map((r) => r.x1)) + MARGIN,
    y1: Math.max(...rects.map((r) => r.y1)) + MARGIN,
  };
}

let nextId = 1;
const newId = () => `s${Date.now().toString(36)}${nextId++}`;

function toInt(raw: string, fallback: number): number {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function BasePlacementPage() {
  const [state, setState] = useState<State>(load);
  const [hover, setHover] = useState<Cell | null>(null);
  const [typed, setTyped] = useState({ x: '', y: '' });
  // Who the NEXT base is for, however it is placed — by click or by typed
  // coordinates. Spent on placing, the way picking a member in the hive plan
  // and dropping them on a tile is.
  const [nextLabel, setNextLabel] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const tracked = useTrackedServers();
  const members = useAssignableMembers();
  const serverChoices = tracked.includes(state.server) ? tracked : [...tracked, state.server];

  const update = (next: State) => {
    setState(next);
    save(next);
    setSaid(null);
  };

  const { structures, bases } = state;
  const open = useMemo(() => openSlots(bases, structures), [bases, structures]);
  const extra = useMemo(() => packedExtra(bases, structures), [bases, structures]);
  const view = bounds(state);
  const width = view.x1 - view.x0 + 1;
  const height = view.y1 - view.y0 + 1;
  const hasArea = structures.some((s) => s.area !== null);
  const sealed = hasArea && open.length === 0;
  const ring = structures.map(ringFor).find((r) => r !== null) ?? null;

  // Any of a base's nine tiles picks it up, not only its centre.
  const baseIndexAt = (cell: Cell) =>
    bases.findIndex((b) => {
      const r = baseRect(b);
      return cell.x >= r.x0 && cell.x <= r.x1 && cell.y >= r.y0 && cell.y <= r.y1;
    });

  const addBase = (at: Cell) => {
    update({ ...state, bases: [...bases, { ...at, label: nextLabel.trim() }] });
    setNextLabel('');
  };

  const place = (at: Cell) => {
    const hit = baseIndexAt(at);
    if (hit >= 0) {
      update({ ...state, bases: bases.filter((_, i) => i !== hit) });
      return;
    }
    if (refusal(at, bases, structures) === null) addBase(at);
  };

  // The ring replaces the bases, but a base already standing on one of its
  // eight places keeps its name: it is the same base.
  const placeRing = (cells: readonly Cell[]) =>
    update({
      ...state,
      bases: cells.map((c) => ({ ...c, label: bases.find((b) => sameCell(b, c))?.label ?? '' })),
    });

  // The tile under the pointer. Read through the SVG's own screen transform,
  // not the element's box: the picture is a square inside a box that can be
  // wider or taller than it (the height is capped), and dividing by the box
  // shifts every tile toward the side the picture is pushed away from.
  const cellAt = (event: React.MouseEvent<SVGSVGElement>): Cell => {
    const svg = event.currentTarget;
    const ctm = svg.getScreenCTM?.();
    if (ctm) {
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
      return { x: Math.floor(point.x / TILE_W), y: Math.floor(point.y / TILE_H) };
    }
    const box = svg.getBoundingClientRect();
    return {
      x: view.x0 + Math.floor(((event.clientX - box.left) / box.width) * width),
      y: view.y0 + Math.floor(((event.clientY - box.top) / box.height) * height),
    };
  };

  // Clicking a base removes it, so the ghost on one says "remove", not a refusal.
  const ghost = hover;
  const ghostOnBase = ghost !== null && baseIndexAt(ghost) >= 0;
  const ghostRefusal = ghost !== null && !ghostOnBase ? refusal(ghost, bases, structures) : null;

  const typedAt: Cell | null =
    typed.x.trim() !== '' && typed.y.trim() !== ''
      ? { x: toInt(typed.x, Number.NaN), y: toInt(typed.y, Number.NaN) }
      : null;
  const typedValid = typedAt !== null && Number.isFinite(typedAt.x) && Number.isFinite(typedAt.y);
  const typedRefusal = typedValid && typedAt !== null ? refusal(typedAt, bases, structures) : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(coordinateList(state.server, bases));
      setSaid('Copied');
    } catch {
      setSaid('Select the list below and copy it');
    }
  };

  const editStructure = (id: string, patch: Partial<Structure>) =>
    update({
      ...state,
      structures: structures.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    });

  const placeWord = nextLabel.trim() === '' ? 'a base' : `${nextLabel.trim()}'s base`;

  return (
    <main>
      <section>
        <h2>Merchant tester</h2>
        <p className="bp-intro">
          Place 3x3 bases around a structure and check whether anyone else can still place one
          inside its territory. Bases cannot overlap each other or a structure's footprint; they can
          stand inside a territory, and structures can overlap each other. Name a base after the
          member who will stand on it, or anything else; the layout is saved in this browser only.
        </p>
      </section>
      <MemberOptions bases={bases} members={members.data ?? []} />
      <div className="bp">
        <div className="bp-board">
          <svg
            aria-label="Placement grid. Click an empty tile to place a base, a base to remove it."
            className="bp-svg"
            onClick={(event) => place(cellAt(event))}
            onKeyDown={undefined}
            onMouseLeave={() => setHover(null)}
            onMouseMove={(event) => setHover(cellAt(event))}
            role="img"
            style={{ aspectRatio: `${width * TILE_W} / ${height * TILE_H}` }}
            viewBox={`${view.x0 * TILE_W} ${view.y0 * TILE_H} ${width * TILE_W} ${height * TILE_H}`}
          >
            <title>Placement grid</title>
            <g transform={`scale(${TILE_W} ${TILE_H})`}>
              {Array.from({ length: width + 1 }, (_, i) => (
                <line
                  className="bp-grid"
                  key={`v${view.x0 + i}`}
                  x1={view.x0 + i}
                  x2={view.x0 + i}
                  y1={view.y0}
                  y2={view.y1 + 1}
                />
              ))}
              {Array.from({ length: height + 1 }, (_, i) => (
                <line
                  className="bp-grid"
                  key={`h${view.y0 + i}`}
                  x1={view.x0}
                  x2={view.x1 + 1}
                  y1={view.y0 + i}
                  y2={view.y0 + i}
                />
              ))}
              {structures.map((s) => {
                const area = areaRect(s);
                return area === null ? null : (
                  <rect
                    className="bp-area"
                    height={area.y1 - area.y0 + 1}
                    key={`a${s.id}`}
                    width={area.x1 - area.x0 + 1}
                    x={area.x0}
                    y={area.y0}
                  />
                );
              })}
              {open.map((c) => (
                <ellipse
                  className="bp-open"
                  cx={c.x + 0.5}
                  cy={c.y + 0.5}
                  key={`o${c.x},${c.y}`}
                  rx={0.12}
                  ry={0.16}
                />
              ))}
              {structures.map((s) => {
                const f = footprintRect(s);
                return (
                  <rect
                    className="bp-footprint"
                    height={f.y1 - f.y0 + 1}
                    key={`f${s.id}`}
                    width={f.x1 - f.x0 + 1}
                    x={f.x0}
                    y={f.y0}
                  />
                );
              })}
              {bases.map((b) => {
                const r = baseRect(b);
                return (
                  <rect
                    className="bp-base"
                    height={BASE_SIZE}
                    key={`b${b.x},${b.y}`}
                    width={BASE_SIZE}
                    x={r.x0}
                    y={r.y0}
                  />
                );
              })}
              {ghost !== null && (
                <rect
                  className={
                    ghostOnBase
                      ? 'bp-ghost bp-ghost-remove'
                      : ghostRefusal
                        ? 'bp-ghost bp-ghost-no'
                        : 'bp-ghost'
                  }
                  height={BASE_SIZE}
                  width={BASE_SIZE}
                  x={baseRect(ghost).x0}
                  y={baseRect(ghost).y0}
                />
              )}
            </g>
            {/* Captions sit outside the scaled group: a 4:3 scale would
                stretch the letters. Positions are multiplied out instead. */}
            {bases.map((b) => {
              const caption = baseCaption(b, bases);
              const fit = caption.length >= CAPTION_FIT_FROM;
              return (
                <text
                  className="bp-caption"
                  dominantBaseline="central"
                  fontSize={TILE_H * 0.9}
                  key={`t${b.x},${b.y}`}
                  lengthAdjust={fit ? 'spacingAndGlyphs' : undefined}
                  textAnchor="middle"
                  textLength={fit ? BASE_SIZE * TILE_W - 1 : undefined}
                  x={(b.x + 0.5) * TILE_W}
                  y={(b.y + 0.5) * TILE_H}
                >
                  {caption}
                </text>
              );
            })}
          </svg>
          <p className="bp-hint">
            {ghost === null
              ? `Hover a tile to see where ${placeWord} would stand.`
              : `${ghost.x}, ${ghost.y} — ${
                  ghostOnBase
                    ? 'click to remove this base'
                    : ghostRefusal
                      ? refusalText(ghostRefusal)
                      : `click to place ${placeWord}`
                }`}
          </p>
        </div>

        <div className="bp-side">
          <div className={sealed ? 'bp-verdict bp-sealed' : 'bp-verdict'}>
            {!hasArea ? (
              <strong>No structure has a territory to check.</strong>
            ) : sealed ? (
              <strong>Sealed: no other base fits inside the territory.</strong>
            ) : (
              <>
                <strong>Not sealed.</strong> {open.length} spots left for a base to stand
                {extra > 0 && `; at least ${extra} more could be placed`}. They are the dots on the
                grid.
              </>
            )}
            <div className="bp-count">
              {bases.length} base{bases.length === 1 ? '' : 's'} placed
            </div>
          </div>

          <div className="bp-actions">
            <button
              disabled={ring === null}
              onClick={() => ring !== null && placeRing(ring)}
              title={
                ring === null
                  ? 'The sealing ring is only known for a 5x5 structure with a 17x17 territory'
                  : 'Replace the bases with the eight-base ring that seals the Trade Shop'
              }
              type="button"
            >
              Place the sealing ring
            </button>
            <button
              disabled={bases.length === 0}
              onClick={() => update({ ...state, bases: [] })}
              type="button"
            >
              Clear bases
            </button>
            <label>
              Server
              <select
                onChange={(event) => update({ ...state, server: Number(event.target.value) })}
                value={state.server}
              >
                {serverChoices.map((id) => (
                  <option key={id} value={id}>
                    #{id}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={bases.length === 0} onClick={copy} type="button">
              Copy coordinates
            </button>
            {said !== null && <output className="bp-said">{said}</output>}
          </div>

          <form
            className="bp-add"
            onSubmit={(event) => {
              event.preventDefault();
              if (typedAt !== null && typedValid && typedRefusal === null) {
                addBase(typedAt);
                setTyped({ x: '', y: '' });
              }
            }}
          >
            <label className="bp-next">
              Next base is for
              <input
                list={MEMBER_LIST_ID}
                onChange={(event) => setNextLabel(event.target.value)}
                placeholder="pick a member or type a name"
                value={nextLabel}
              />
            </label>
            <label>
              Base x
              <input
                inputMode="numeric"
                onChange={(event) => setTyped({ ...typed, x: event.target.value })}
                value={typed.x}
              />
            </label>
            <label>
              y
              <input
                inputMode="numeric"
                onChange={(event) => setTyped({ ...typed, y: event.target.value })}
                value={typed.y}
              />
            </label>
            <button disabled={!typedValid || typedRefusal !== null} type="submit">
              Add base
            </button>
            {typedRefusal !== null && <p className="bp-refused">{refusalText(typedRefusal)}</p>}
          </form>

          {bases.length > 0 && (
            <>
              <h3>Bases</h3>
              <BaseList
                bases={bases}
                onRemove={(base) =>
                  update({ ...state, bases: bases.filter((b) => !sameCell(b, base)) })
                }
                onRename={(base, label) => update({ ...state, bases: renamed(bases, base, label) })}
              />
              <pre className="bp-list">{coordinateList(state.server, bases)}</pre>
            </>
          )}

          <h3>Structures</h3>
          {structures.map((s) => (
            <fieldset className="bp-structure" key={s.id}>
              <legend>{s.name || 'Structure'}</legend>
              <label>
                Name
                <input
                  onChange={(event) => editStructure(s.id, { name: event.target.value })}
                  value={s.name}
                />
              </label>
              <div className="bp-row">
                <label>
                  x
                  <input
                    inputMode="numeric"
                    onChange={(event) => editStructure(s.id, { x: toInt(event.target.value, s.x) })}
                    value={s.x}
                  />
                </label>
                <label>
                  y
                  <input
                    inputMode="numeric"
                    onChange={(event) => editStructure(s.id, { y: toInt(event.target.value, s.y) })}
                    value={s.y}
                  />
                </label>
                <label>
                  Footprint
                  <input
                    inputMode="numeric"
                    onChange={(event) => {
                      const n = toInt(event.target.value, s.footprint);
                      if (validSide(n)) editStructure(s.id, { footprint: n });
                    }}
                    value={s.footprint}
                  />
                </label>
                <label>
                  Territory
                  <input
                    inputMode="numeric"
                    onChange={(event) => {
                      if (event.target.value.trim() === '') {
                        editStructure(s.id, { area: null });
                        return;
                      }
                      const n = toInt(event.target.value, s.area ?? 0);
                      if (validSide(n)) editStructure(s.id, { area: n });
                    }}
                    placeholder="none"
                    value={s.area ?? ''}
                  />
                </label>
              </div>
              <button
                disabled={structures.length === 1}
                onClick={() =>
                  update({ ...state, structures: structures.filter((o) => o.id !== s.id) })
                }
                type="button"
              >
                Remove
              </button>
            </fieldset>
          ))}
          <p className="bp-note">
            Footprint and territory are odd sizes: the structure sits on the centre tile.
          </p>
          <button
            onClick={() =>
              update({
                ...state,
                structures: [
                  ...structures,
                  { id: newId(), name: 'Structure', x: 377, y: 436, ...TRADE_SHOP },
                ],
              })
            }
            type="button"
          >
            Add a structure
          </button>
        </div>
      </div>
    </main>
  );
}

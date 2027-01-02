import { useId, type ReactNode } from "react";

import { BACKGROUNDS, CLOTHES, EYE_COLORS, HAIR_COLORS, SKINS, type AvatarRecipe } from "./recipe";

/*
 * Holoraa's own avatar art: flat shapes with soft shading, drawn in a 400 by 400
 * box. The face is centred at x = 200; the skull top is at y = 88. Hair is drawn
 * for a head 84 wide at the cheeks and stretched to the chosen face.
 */

const CX = 200;
const EYE_Y = 198;
const EYE_DX = 34;
const BROW_Y = 168;
const NOSE_Y = 232;
const MOUTH_Y = 262;

type Head = { w: number; jw: number; cw: number; cy: number };
const HEADS: Record<AvatarRecipe["face"], Head> = {
  oval: { w: 82, jw: 62, cw: 22, cy: 288 },
  round: { w: 88, jw: 74, cw: 36, cy: 282 },
  square: { w: 84, jw: 78, cw: 44, cy: 284 },
  heart: { w: 88, jw: 54, cw: 12, cy: 288 },
  long: { w: 76, jw: 60, cw: 24, cy: 298 },
};

function headPath({ w, jw, cw, cy }: Head): string {
  const R = (x: number) => CX + x;
  const L = (x: number) => CX - x;
  return [
    `M ${CX} 88`,
    `C ${R(w * 0.62)} 88 ${R(w)} 122 ${R(w)} 185`,
    `C ${R(w)} 218 ${R(jw + 4)} 240 ${R(jw)} 252`,
    `C ${R(jw - 10)} ${cy - 18} ${R(cw)} ${cy} ${CX} ${cy}`,
    `C ${L(cw)} ${cy} ${L(jw - 10)} ${cy - 18} ${L(jw)} 252`,
    `C ${L(jw + 4)} 240 ${L(w)} 218 ${L(w)} 185`,
    `C ${L(w)} 122 ${L(w * 0.62)} 88 ${CX} 88 Z`,
  ].join(" ");
}

/** Mixes two #rrggbb colours; t = 0 gives a, t = 1 gives b. */
export function mix(a: string, b: string, t: number): string {
  const p = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const c = [0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
const darker = (c: string, t: number) => mix(c, "#1a0c08", t);
/** A soft line around a shape, a deeper tone of its own colour. */
const outline = (c: string) => mix(c, "#1a0c08", 0.42);
const lighter = (c: string, t: number) => mix(c, "#ffffff", t);

/** Draws `children` for the right eye, and mirrored for the left. */
function Pair({ x, y, children }: { x: number; y: number; children: (side: 1 | -1) => ReactNode }) {
  return (
    <>
      <g transform={`translate(${CX + x} ${y})`}>{children(1)}</g>
      <g transform={`translate(${CX - x} ${y}) scale(-1 1)`}>{children(-1)}</g>
    </>
  );
}

// ---------------------------------------------------------------- eyes

function Eye({ kind, iris, line, skin, id }: { kind: AvatarRecipe["eyes"] | "closed"; iris: string; line: string; skin: string; id: string }) {
  const almond = "M -15 1 C -9 -11 9 -12 15 -2 C 9 8 -9 9 -15 1 Z";
  const lid = <path d="M -16 1 C -9 -12 9 -13 16 -2" fill="none" stroke={line} strokeWidth={3.2} strokeLinecap="round" />;
  const iris_ = (r: number, dy = 0) => (
    <>
      <circle cx={0} cy={dy} r={r} fill={iris} />
      <circle cx={0} cy={dy} r={r * 0.78} fill={darker(iris, 0.25)} opacity={0.5} />
      <circle cx={0} cy={dy} r={r * 0.5} fill="#120b08" />
      <circle cx={r * 0.38} cy={dy - r * 0.4} r={r * 0.3} fill="#fff" />
      <circle cx={-r * 0.35} cy={dy + r * 0.35} r={r * 0.13} fill="#fff" opacity={0.8} />
    </>
  );
  switch (kind) {
    case "closed":
    case "happy":
      return <path d="M -13 3 Q 0 -11 13 3" fill="none" stroke={line} strokeWidth={4} strokeLinecap="round" />;
    case "round":
      return (
        <g className="av-eye">
          <ellipse cx={0} cy={0} rx={13.5} ry={14} fill="#fff" />
          {iris_(8.8, 1)}
          <path d="M -14 -3 C -9 -15 9 -15 14 -3" fill="none" stroke={line} strokeWidth={3} strokeLinecap="round" />
        </g>
      );
    case "big":
      return (
        <g className="av-eye">
          <ellipse cx={0} cy={0} rx={11.5} ry={14.5} fill={darker(iris, 0.55)} />
          <ellipse cx={0} cy={2} rx={8.5} ry={10.5} fill={iris} opacity={0.55} />
          <ellipse cx={0} cy={1} rx={6} ry={8} fill="#0f0907" />
          <circle cx={4} cy={-5} r={3.6} fill="#fff" />
          <circle cx={-3.5} cy={6} r={1.6} fill="#fff" opacity={0.85} />
        </g>
      );
    case "sleepy":
      return (
        <g className="av-eye">
          <clipPath id={id}>
            <path d={almond} />
          </clipPath>
          <path d={almond} fill="#fff" />
          <g clipPath={`url(#${id})`}>
            {iris_(7.6, 2)}
            <path d="M -17 -14 L 17 -14 L 17 0 Q 0 -4 -17 2 Z" fill={skin} />
          </g>
          <path d="M -16 2 Q 0 -4 16 0" fill="none" stroke={line} strokeWidth={3.2} strokeLinecap="round" />
        </g>
      );
    default: // almond, lashes
      return (
        <g className="av-eye">
          <clipPath id={id}>
            <path d={almond} />
          </clipPath>
          <path d={almond} fill="#fff" />
          <g clipPath={`url(#${id})`}>{iris_(7.8, 0)}</g>
          {lid}
          {kind === "lashes" && <path d="M 11 -6 l 6 -5 M 14 -2 l 7 -3 M 7 -9 l 3 -6" stroke={line} strokeWidth={2.4} strokeLinecap="round" />}
        </g>
      );
  }
}

function Eyes({ r, skin, id }: { r: AvatarRecipe; skin: string; id: string }) {
  const iris = EYE_COLORS[r.eyeColor]!;
  const line = darker(skin, 0.75);
  return (
    <Pair x={EYE_DX} y={EYE_Y}>
      {(side) => (
        <g transform="scale(1.18)">
          <Eye kind={r.eyes === "wink" ? (side === 1 ? "closed" : "round") : r.eyes} iris={iris} line={line} skin={skin} id={`${id}-eye${side}`} />
        </g>
      )}
    </Pair>
  );
}

function Brows({ r, color }: { r: AvatarRecipe; color: string }) {
  if (r.brows === "none") return null;
  const shape: Record<Exclude<AvatarRecipe["brows"], "none">, [string, number]> = {
    natural: ["M -14 4 Q 0 -5 17 1", 5],
    thick: ["M -14 4 Q 0 -6 17 1", 8],
    arched: ["M -14 6 Q -1 -9 17 3", 4.2],
    straight: ["M -14 1 L 17 -1", 6],
    raised: ["M -14 -4 Q 0 -14 17 -7", 5],
  };
  const [d, width] = shape[r.brows];
  return (
    <Pair x={EYE_DX} y={BROW_Y}>
      {() => <path d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" />}
    </Pair>
  );
}

function Nose({ kind, skin }: { kind: AvatarRecipe["nose"]; skin: string }) {
  const line = darker(skin, 0.32);
  const s = { fill: "none", stroke: line, strokeWidth: 3.2, strokeLinecap: "round" as const };
  return (
    <g transform={`translate(${CX} ${NOSE_Y})`}>
      {kind === "button" && (
        <>
          <ellipse cx={0} cy={-3} rx={8} ry={6} fill={lighter(skin, 0.25)} opacity={0.5} />
          <path d="M -7 1 Q 0 7 7 1" {...s} />
        </>
      )}
      {kind === "soft" && <path d="M 3 -24 Q 9 -7 7 1 Q 1 7 -6 2" {...s} />}
      {kind === "round" && (
        <>
          <ellipse cx={0} cy={-1} rx={11} ry={8} fill={darker(skin, 0.12)} />
          <ellipse cx={-3} cy={-4} rx={4} ry={2.6} fill={lighter(skin, 0.35)} />
        </>
      )}
      {kind === "long" && <path d="M -1 -28 L 5 -1 Q 1 6 -7 2" {...s} />}
      {kind === "wide" && <path d="M -13 -3 Q -12 6 -5 4 Q 0 7 5 4 Q 12 6 13 -3" {...s} />}
    </g>
  );
}

function Mouth({ kind, skin, id }: { kind: AvatarRecipe["mouth"]; skin: string; id: string }) {
  const lip = mix(darker(skin, 0.35), "#b3404c", 0.45);
  const inside = "#4a1b1f";
  const tongue = "#e8707a";
  const s = { fill: "none", stroke: lip, strokeWidth: 4.2, strokeLinecap: "round" as const };
  const open = (d: string, teethY: number) => (
    <>
      <clipPath id={id}>
        <path d={d} />
      </clipPath>
      <path d={d} fill={inside} />
      <g clipPath={`url(#${id})`}>
        <rect x={-30} y={-12} width={60} height={teethY + 12} fill="#fff" />
        <ellipse cx={0} cy={teethY + 18} rx={13} ry={9} fill={tongue} />
      </g>
      <path d={d} fill="none" stroke={lip} strokeWidth={2} strokeLinejoin="round" />
    </>
  );
  return (
    <g transform={`translate(${CX} ${MOUTH_Y})`}>
      {kind === "smile" && <path d="M -20 -3 Q 0 14 20 -3" {...s} />}
      {kind === "grin" && open("M -24 -4 Q 0 0 24 -4 Q 19 22 0 22 Q -19 22 -24 -4 Z", 1)}
      {kind === "laugh" && open("M -23 -7 Q 0 -3 23 -7 Q 21 31 0 31 Q -21 31 -23 -7 Z", -1)}
      {kind === "smirk" && <path d="M -15 3 Q 5 9 20 -6" {...s} />}
      {kind === "calm" && <path d="M -11 0 Q 0 3 11 0" {...s} />}
      {kind === "tongue" && (
        <>
          <path d="M -7 3 Q -8 18 0 18 Q 8 18 7 3 Z" fill={tongue} />
          <path d="M 0 6 L 0 13" stroke={darker(tongue, 0.25)} strokeWidth={1.6} strokeLinecap="round" />
          <path d="M -20 -3 Q 0 11 20 -3" {...s} />
        </>
      )}
      {kind === "oh" && (
        <>
          <ellipse cx={0} cy={4} rx={8.5} ry={10.5} fill={inside} />
          <ellipse cx={0} cy={9} rx={5} ry={4} fill={tongue} />
          <ellipse cx={0} cy={4} rx={8.5} ry={10.5} fill="none" stroke={lip} strokeWidth={2} />
        </>
      )}
    </g>
  );
}

function Marks({ kind, skin }: { kind: AvatarRecipe["marks"]; skin: string }) {
  const dot = darker(skin, 0.35);
  return (
    <>
      <Pair x={54} y={236}>
        {() => <ellipse cx={0} cy={0} rx={17} ry={9} fill="#ff6f73" opacity={kind === "blush" ? 0.32 : 0.12} />}
      </Pair>
      {kind === "freckles" && (
        <Pair x={50} y={226}>
          {() => (
            <g fill={dot} opacity={0.55}>
              {[
                [-9, -2],
                [-2, 3],
                [5, -3],
                [10, 4],
                [1, -8],
                [-6, 8],
              ].map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r={1.7} />
              ))}
            </g>
          )}
        </Pair>
      )}
      {kind === "mole" && <circle cx={CX + 40} cy={252} r={2.6} fill={darker(skin, 0.55)} />}
    </>
  );
}

// ---------------------------------------------------------------- facial hair

function FacialHair({ kind, color, head, id }: { kind: AvatarRecipe["facialHair"]; color: string; head: Head; id: string }) {
  if (kind === "none") return null;
  const d = headPath(head);
  const moustache = `M ${CX - 26} ${MOUTH_Y - 7} Q ${CX - 14} ${MOUTH_Y - 19} ${CX} ${MOUTH_Y - 12} Q ${CX + 14} ${MOUTH_Y - 19} ${CX + 26} ${MOUTH_Y - 7} Q ${CX + 14} ${MOUTH_Y - 3} ${CX} ${MOUTH_Y - 5} Q ${CX - 14} ${MOUTH_Y - 3} ${CX - 26} ${MOUTH_Y - 7} Z`;
  const goatee = `M ${CX - 15} ${MOUTH_Y + 10} Q ${CX} ${MOUTH_Y + 5} ${CX + 15} ${MOUTH_Y + 10} Q ${CX + 17} ${MOUTH_Y + 30} ${CX} ${MOUTH_Y + 34} Q ${CX - 17} ${MOUTH_Y + 30} ${CX - 15} ${MOUTH_Y + 10} Z`;
  if (kind === "moustache") return <path d={moustache} fill={color} />;
  if (kind === "goatee")
    return (
      <g fill={color}>
        <path d={moustache} />
        <path d={goatee} />
      </g>
    );
  const line = kind === "stubble" ? 232 : 222;
  const drop = kind === "full" ? 16 : 0;
  return (
    <g opacity={kind === "stubble" ? 0.3 : 1}>
      <clipPath id={id}>
        <path d={`M 60 ${line} Q ${CX} ${line + 56} 340 ${line} L 340 400 L 60 400 Z`} />
      </clipPath>
      <g clipPath={`url(#${id})`} fill={color}>
        <path d={d} />
        {drop > 0 && <path d={d} transform={`translate(${CX} ${head.cy}) scale(0.92 1.08) translate(${-CX} ${-head.cy + drop})`} />}
      </g>
      {kind !== "stubble" && <path d={moustache} fill={color} />}
      {kind !== "stubble" && <path d={`M ${CX - 60} 240 Q ${CX} 268 ${CX + 60} 240`} fill="none" stroke={lighter(color, 0.18)} strokeWidth={2} opacity={0.5} />}
    </g>
  );
}

// ---------------------------------------------------------------- hair

type HairArt = { back?: ReactNode; front?: ReactNode };

function hairArt(kind: AvatarRecipe["hair"], c: string, accent: string): HairArt {
  const shade = darker(c, 0.22);
  const line = outline(c);
  const shine = lighter(c, 0.35);
  const gloss = (d: string) => <path d={d} fill="none" stroke={shine} strokeWidth={7} strokeLinecap="round" opacity={0.32} />;
  const strand = (d: string) => <path d={d} fill="none" stroke={shade} strokeWidth={2.4} strokeLinecap="round" opacity={0.6} />;
  const cap = "M 114 174 C 110 118 140 74 200 72 C 260 74 290 118 286 174 C 280 150 270 132 250 124 C 230 118 214 120 200 118 C 186 120 170 118 150 124 C 130 132 120 150 114 174 Z";
  const curls = (cx: number, cy: number, r: number, from: number, to: number, n: number, size: number) =>
    Array.from({ length: n }, (_, i) => {
      const a = ((from + ((to - from) * i) / (n - 1)) * Math.PI) / 180;
      return <circle key={`${cx}-${i}`} cx={cx + r * Math.cos(a)} cy={cy + r * Math.sin(a)} r={size + ((i * 7) % 5)} />;
    });
  switch (kind) {
    case "short":
      return {
        front: (
          <>
            <path
              fill={c} stroke={line} strokeWidth={2.5}
              d="M 112 178 C 106 118 132 68 200 64 C 270 68 294 118 288 178 C 284 154 278 140 270 134 C 262 126 256 132 248 124 C 236 130 224 122 214 128 C 202 120 190 130 180 124 C 168 132 158 124 146 132 C 136 128 128 140 122 146 C 118 156 114 166 112 178 Z"
            />
            {gloss("M 150 90 Q 190 74 238 86")}
            {strand("M 176 80 Q 168 96 170 112 M 214 78 Q 226 92 226 110")}
          </>
        ),
      };
    case "sidepart":
      return {
        front: (
          <>
            <path fill={c} stroke={line} strokeWidth={2.5} d="M 110 182 C 104 118 132 64 204 62 C 272 64 296 112 290 182 C 286 162 280 146 270 138 C 262 118 236 102 214 106 C 190 120 160 128 134 148 C 122 158 114 170 110 182 Z" />
            <path d="M 216 66 Q 214 86 214 104" fill="none" stroke={shade} strokeWidth={3} strokeLinecap="round" />
            {gloss("M 140 112 Q 168 84 204 76")}
            {strand("M 240 80 Q 262 96 270 124")}
          </>
        ),
      };
    case "quiff":
      return {
        front: (
          <>
            <path fill={c} stroke={line} strokeWidth={2.5} d="M 114 176 C 108 130 118 100 144 86 C 148 50 198 30 250 44 C 280 54 296 86 284 116 C 292 134 292 154 288 176 C 282 152 272 138 258 134 C 232 126 214 132 196 128 C 172 130 148 124 132 138 C 122 148 116 160 114 176 Z" />
            {gloss("M 168 62 Q 210 40 254 56")}
            {strand("M 180 56 Q 200 80 198 110 M 222 48 Q 244 70 246 100")}
          </>
        ),
      };
    case "buzz":
      return {
        front: (
          <path
            fill={c} stroke={line} strokeWidth={2.5}
            opacity={0.88}
            d="M 116 170 C 114 116 142 84 200 82 C 258 84 286 116 284 170 C 280 150 272 136 262 130 C 238 120 222 124 200 122 C 178 124 162 120 138 130 C 128 136 120 150 116 170 Z"
          />
        ),
      };
    case "curlytop":
      return {
        front: (
          <g fill={c} stroke={line} strokeWidth={2.5}>
            <path d={cap} />
            {curls(200, 150, 80, 200, 340, 11, 17)}
            {curls(200, 142, 52, 215, 325, 7, 15)}
            <g fill={shine} opacity={0.25}>
              {curls(200, 142, 72, 225, 315, 6, 5)}
            </g>
          </g>
        ),
      };
    case "afro":
      return {
        back: (
          <g fill={c} stroke={line} strokeWidth={2.5}>
            <ellipse cx={200} cy={156} rx={116} ry={104} />
            {curls(200, 156, 108, 150, 390, 16, 20)}
          </g>
        ),
        front: (
          <g fill={c} stroke={line} strokeWidth={2.5}>
            <path d="M 116 172 C 112 118 140 90 200 88 C 260 90 288 118 284 172 C 278 146 266 132 250 128 C 230 122 214 126 200 124 C 186 126 170 122 150 128 C 134 132 122 146 116 172 Z" />
            {curls(200, 140, 66, 205, 335, 9, 14)}
            <g fill={shine} opacity={0.22}>
              {curls(200, 118, 96, 215, 325, 8, 6)}
            </g>
          </g>
        ),
      };
    case "waves":
      return {
        back: (
          <>
            <path fill={c} stroke={line} strokeWidth={2.5} d="M 200 62 C 280 62 312 120 306 190 C 302 236 312 262 296 282 C 282 276 272 262 270 246 L 130 246 C 128 262 118 276 104 282 C 88 262 98 236 94 190 C 88 120 120 62 200 62 Z" />
            {strand("M 100 200 Q 110 230 100 262 M 300 200 Q 290 230 300 262")}
          </>
        ),
        front: (
          <>
            <path fill={c} stroke={line} strokeWidth={2.5} d="M 112 196 C 106 120 136 70 204 68 C 266 70 294 112 290 186 C 282 160 272 144 258 136 C 240 140 218 124 206 110 C 190 130 160 144 138 146 C 126 160 118 176 112 196 Z" />
            {gloss("M 150 100 Q 190 76 240 86")}
            {strand("M 206 76 Q 196 100 206 112 M 250 90 Q 270 110 268 134")}
          </>
        ),
      };
    case "bob":
      return {
        back: <path fill={shade} stroke={line} strokeWidth={2.5} d="M 200 60 C 284 60 314 120 308 200 C 306 236 312 262 300 272 C 280 278 262 270 254 262 L 146 262 C 138 270 120 278 100 272 C 88 262 94 236 92 200 C 86 120 116 60 200 60 Z" />,
        front: (
          <>
            <path fill={c} stroke={line} strokeWidth={2.5} d="M 104 266 C 92 236 98 200 100 170 C 102 112 136 66 200 64 C 264 66 298 112 300 170 C 302 200 308 236 296 266 C 282 270 270 262 268 250 C 280 210 284 170 280 150 C 252 146 226 150 200 150 C 174 150 148 146 120 150 C 116 170 120 210 132 250 C 130 262 118 270 104 266 Z" />
            {gloss("M 136 100 Q 180 74 232 80")}
            {strand("M 118 180 Q 112 220 118 252 M 282 180 Q 288 220 282 252")}
          </>
        ),
      };
    case "long":
      return {
        back: (
          <>
            <path fill={shade} stroke={line} strokeWidth={2.5} d="M 200 60 C 286 60 316 124 310 206 C 306 270 318 320 322 372 C 300 382 272 380 256 366 L 256 280 L 144 280 L 144 366 C 128 380 100 382 78 372 C 82 320 94 270 90 206 C 84 124 114 60 200 60 Z" />
            {strand("M 96 240 Q 104 300 94 360 M 304 240 Q 296 300 306 360")}
          </>
        ),
        front: (
          <>
            <path fill={c} stroke={line} strokeWidth={2.5} d="M 110 210 C 104 128 136 70 200 68 C 264 70 296 128 290 210 C 286 176 272 146 248 126 C 230 112 212 98 200 90 C 188 98 170 112 152 126 C 128 146 114 176 110 210 Z" />
            <path fill={c} stroke={line} strokeWidth={2.5} d="M 110 200 C 108 250 118 300 112 352 C 124 360 140 356 150 346 C 140 300 132 250 130 214 C 126 200 118 196 110 200 Z" />
            <path fill={c} stroke={line} strokeWidth={2.5} d="M 290 200 C 292 250 282 300 288 352 C 276 360 260 356 250 346 C 260 300 268 250 270 214 C 274 200 282 196 290 200 Z" />
            {gloss("M 150 96 Q 176 80 196 82 M 222 84 Q 246 88 262 104")}
            {strand("M 120 240 Q 126 290 122 340 M 280 240 Q 274 290 278 340")}
          </>
        ),
      };
    case "ponytail":
      return {
        back: (
          <>
            <path fill={shade} stroke={line} strokeWidth={2.5} d="M 262 96 C 312 92 334 140 330 198 C 328 244 314 274 294 292 C 300 252 298 212 284 174 C 276 152 266 130 262 96 Z" />
            <circle cx={280} cy={106} r={9} fill={accent} />
          </>
        ),
        front: (
          <>
            <path fill={c} stroke={line} strokeWidth={2.5} d={cap} />
            {gloss("M 146 100 Q 190 80 240 90")}
            {strand("M 160 92 Q 200 96 272 110 M 150 112 Q 200 112 268 122")}
          </>
        ),
      };
    case "bun":
      return {
        back: (
          <>
            <circle cx={200} cy={60} r={36} fill={c} stroke={line} strokeWidth={2.5} />
            <path d="M 172 56 Q 200 38 228 56" fill="none" stroke={shine} strokeWidth={5} strokeLinecap="round" opacity={0.35} />
            <path d="M 168 82 Q 200 94 232 82" fill="none" stroke={shade} strokeWidth={4} opacity={0.6} />
          </>
        ),
        front: (
          <>
            <path fill={c} stroke={line} strokeWidth={2.5} d={cap} />
            {gloss("M 146 100 Q 190 80 240 90")}
            {strand("M 200 74 Q 170 90 150 122 M 200 74 Q 230 90 250 122")}
          </>
        ),
      };
    case "braids":
      return {
        back: (
          <g fill={c} stroke={line} strokeWidth={2.5}>
            {[112, 288].map((x) =>
              Array.from({ length: 7 }, (_, i) => <ellipse key={`${x}-${i}`} cx={x + (i % 2 ? 4 : -4)} cy={200 + i * 24} rx={17} ry={15} stroke={shade} strokeWidth={2} />),
            )}
            {[112, 288].map((x) => (
              <circle key={x} cx={x} cy={372} r={7} fill={accent} />
            ))}
          </g>
        ),
        front: (
          <>
            <path fill={c} stroke={line} strokeWidth={2.5} d="M 112 196 C 106 124 136 70 200 68 C 264 70 294 124 288 196 C 282 164 270 140 250 126 C 230 112 212 98 200 90 C 188 98 170 112 150 126 C 130 140 118 164 112 196 Z" />
            {gloss("M 152 98 Q 176 82 196 84")}
          </>
        ),
      };
    case "locs":
      return {
        back: (
          <g fill={c} stroke={line} strokeWidth={2.5}>
            {[96, 118, 140, 162, 238, 260, 282, 304].map((x, i) => (
              <rect key={x} x={x - 10} y={110} width={20} height={200 + ((i * 37) % 60)} rx={10} />
            ))}
          </g>
        ),
        front: (
          <g fill={c} stroke={line} strokeWidth={2.5}>
            <path d={cap} />
            {[150, 172, 194, 216, 238].map((x, i) => (
              <rect key={x} x={x - 9} y={92} width={18} height={38 + ((i * 11) % 14)} rx={9} stroke={line} strokeWidth={2.5} />
            ))}
            {[114, 134, 266, 286].map((x, i) => (
              <rect key={x} x={x - 9} y={130} width={18} height={150 + ((i * 17) % 30)} rx={9} stroke={line} strokeWidth={2.5} />
            ))}
            {gloss("M 152 96 Q 200 80 248 96")}
          </g>
        ),
      };
    case "hijab":
      return {
        back: (
          <path fill={darker(accent, 0.12)} d="M 200 52 C 298 52 330 140 322 226 C 318 270 330 300 352 332 C 362 360 366 400 366 400 L 34 400 C 34 400 38 360 48 332 C 70 300 82 270 78 226 C 70 140 102 52 200 52 Z" />
        ),
        front: (
          <>
            <path
              fill={accent}
              fillRule="evenodd"
              d="M 200 58 C 294 58 316 140 312 212 C 308 276 272 322 200 326 C 128 322 92 276 88 212 C 84 140 106 58 200 58 Z M 126 204 A 74 96 0 1 0 274 204 A 74 96 0 1 0 126 204 Z"
            />
            <path d="M 118 150 Q 200 96 282 150" fill="none" stroke={darker(accent, 0.2)} strokeWidth={3} opacity={0.5} />
            <path d="M 104 250 Q 130 306 200 318" fill="none" stroke={darker(accent, 0.2)} strokeWidth={3} opacity={0.45} />
          </>
        ),
      };
    case "turban":
      return {
        front: (
          <>
            <path fill={accent} d="M 106 172 C 98 96 140 48 200 46 C 260 48 302 96 294 172 C 282 150 262 136 240 132 C 222 128 212 134 200 142 C 188 134 178 128 160 132 C 138 136 118 150 106 172 Z" />
            <path d="M 122 130 Q 190 70 276 96 M 128 158 Q 200 96 284 130 M 150 74 Q 210 60 262 76" fill="none" stroke={darker(accent, 0.22)} strokeWidth={3.5} strokeLinecap="round" opacity={0.55} />
          </>
        ),
      };
    case "bald":
      return { front: <ellipse cx={178} cy={112} rx={30} ry={14} fill="#fff" opacity={0.14} /> };
  }
}

function Hat({ kind, color }: { kind: AvatarRecipe["hat"]; color: string }) {
  if (kind === "beanie")
    return (
      <>
        <path fill={color} d="M 106 148 C 100 78 140 40 200 40 C 260 40 300 78 294 148 Z" />
        <path d="M 150 56 Q 146 100 150 140 M 200 44 L 200 140 M 250 56 Q 254 100 250 140" stroke={darker(color, 0.18)} strokeWidth={3} opacity={0.5} fill="none" />
        <rect x={100} y={128} width={200} height={36} rx={16} fill={darker(color, 0.12)} />
        <circle cx={200} cy={40} r={17} fill={lighter(color, 0.2)} />
      </>
    );
  if (kind === "cap")
    return (
      <>
        <path fill={color} d="M 112 142 C 110 80 150 52 200 52 C 250 52 290 80 288 142 Z" />
        <path fill={darker(color, 0.18)} d="M 116 136 C 170 122 252 118 318 142 C 306 156 244 154 192 152 C 160 152 130 150 116 136 Z" />
        <circle cx={200} cy={54} r={6} fill={darker(color, 0.2)} />
        <path d="M 200 56 Q 196 100 200 138" stroke={darker(color, 0.15)} strokeWidth={2.5} fill="none" opacity={0.6} />
      </>
    );
  return null;
}

// ---------------------------------------------------------------- body

function Outfit({ kind, color }: { kind: AvatarRecipe["outfit"]; color: string }): { base: ReactNode; front: ReactNode } {
  const shade = darker(color, 0.22);
  const light = lighter(color, 0.16);
  const body = "M 44 400 C 48 350 90 320 150 310 L 250 310 C 310 320 352 350 356 400 Z";
  const base = (
    <>
      <path d={body} fill={color} stroke={outline(color)} strokeWidth={2.5} />
      <path d="M 44 400 C 48 350 90 320 150 310 L 160 310 C 112 330 88 360 84 400 Z" fill={shade} opacity={0.55} />
      <path d="M 356 400 C 352 350 310 320 250 310 L 260 310 C 300 330 320 360 322 400 Z" fill={light} opacity={0.35} />
    </>
  );
  const neckline = (d: string, width = 8) => <path d={d} fill="none" stroke={shade} strokeWidth={width} strokeLinecap="round" />;
  switch (kind) {
    case "tee":
      return { base, front: neckline("M 168 314 Q 200 342 232 314") };
    case "hoodie":
      return {
        base: (
          <>
            {base}
            <path d="M 126 322 C 134 288 166 282 200 290 C 234 282 266 288 274 322 C 250 312 226 320 200 336 C 174 320 150 312 126 322 Z" fill={shade} />
          </>
        ),
        front: (
          <>
            {neckline("M 166 316 Q 200 348 234 316", 10)}
            <path d="M 186 336 L 182 376 M 214 336 L 218 376" stroke={lighter(color, 0.7)} strokeWidth={3.5} strokeLinecap="round" />
            <circle cx={182} cy={378} r={3.5} fill={lighter(color, 0.7)} />
            <circle cx={218} cy={378} r={3.5} fill={lighter(color, 0.7)} />
          </>
        ),
      };
    case "shirt":
      return {
        base,
        front: (
          <>
            <path d="M 200 344 L 200 400" stroke={shade} strokeWidth={3} />
            {[358, 380].map((y) => (
              <circle key={y} cx={206} cy={y} r={3} fill={lighter(color, 0.6)} />
            ))}
            <path d="M 168 308 L 200 344 L 182 358 L 156 318 Z" fill={light} stroke={shade} strokeWidth={2} strokeLinejoin="round" />
            <path d="M 232 308 L 200 344 L 218 358 L 244 318 Z" fill={light} stroke={shade} strokeWidth={2} strokeLinejoin="round" />
          </>
        ),
      };
    case "sweater":
      return {
        base: (
          <>
            {base}
            <path d="M 70 372 L 86 360 L 102 372 L 118 360 L 134 372 L 150 360 L 166 372 L 182 360 L 198 372 L 214 360 L 230 372 L 246 360 L 262 372 L 278 360 L 294 372 L 310 360 L 326 372" fill="none" stroke={light} strokeWidth={5} strokeLinejoin="round" opacity={0.8} />
          </>
        ),
        front: (
          <>
            {neckline("M 166 314 Q 200 346 234 314", 12)}
            <path d="M 176 324 l -2 8 M 188 330 l -1 8 M 200 333 l 0 8 M 212 330 l 1 8 M 224 324 l 2 8" stroke={darker(color, 0.35)} strokeWidth={2} strokeLinecap="round" />
          </>
        ),
      };
    case "jacket":
      return {
        base: (
          <>
            {base}
            <path d="M 166 312 L 200 400 L 234 312 Z" fill="#f4f1ea" />
          </>
        ),
        front: (
          <>
            {neckline("M 172 314 Q 200 330 228 314", 5)}
            <path d="M 160 312 L 150 336 L 176 352 L 198 400 L 188 400 L 146 340 Z" fill={shade} />
            <path d="M 240 312 L 250 336 L 224 352 L 202 400 L 212 400 L 254 340 Z" fill={shade} />
          </>
        ),
      };
    case "kurta":
      return {
        base,
        front: (
          <>
            <path d="M 170 312 Q 200 322 230 312 L 230 326 Q 200 336 170 326 Z" fill={shade} />
            <path d="M 200 332 L 200 400" stroke={shade} strokeWidth={4} />
            {[346, 364, 382].map((y) => (
              <circle key={y} cx={200} cy={y} r={3.4} fill="#f2c14e" />
            ))}
            <path d="M 192 336 Q 186 366 192 396 M 208 336 Q 214 366 208 396" fill="none" stroke="#f2c14e" strokeWidth={1.8} strokeDasharray="2 5" opacity={0.8} />
          </>
        ),
      };
    case "turtleneck":
      return {
        base,
        front: (
          <>
            <path d="M 172 284 Q 200 292 228 284 L 234 326 Q 200 338 166 326 Z" fill={color} />
            <path d="M 180 292 L 178 326 M 192 294 L 191 330 M 204 294 L 204 331 M 216 293 L 218 330" stroke={shade} strokeWidth={2.4} opacity={0.55} />
            <path d="M 166 326 Q 200 338 234 326" fill="none" stroke={shade} strokeWidth={4} />
          </>
        ),
      };
  }
}

// ---------------------------------------------------------------- whole

export type Crop = "full" | "head" | "face" | "body";
const VIEWS: Record<Crop, string> = { full: "36 30 328 328", head: "76 36 248 248", face: "112 136 176 176", body: "20 190 360 210" };

/** The avatar as an SVG. `live` adds blinking and breathing for the builder. */
export function AvatarArt({ recipe: r, crop = "full", live = false, className, title }: { recipe: AvatarRecipe; crop?: Crop; live?: boolean; className?: string; title?: string }) {
  const id = `av${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const skin = SKINS[r.skin]!;
  const hairColor = HAIR_COLORS[r.hairColor]!;
  const accent = CLOTHES[r.accentColor]!;
  const head = HEADS[r.face];
  const d = headPath(head);
  const [bgLight, bgDeep] = BACKGROUNDS[r.bg]!;
  const hair = hairArt(r.hair, hairColor, accent);
  const sx = head.w / 84;
  const stretch = `translate(${CX} 0) scale(${sx} 1) translate(${-CX} 0)`;
  const covered = r.hair === "hijab";
  const outfit = Outfit({ kind: r.outfit, color: CLOTHES[r.outfitColor]! });
  const hatted = r.hat !== "none" && r.hair !== "hijab" && r.hair !== "turban";
  const skinShade = darker(skin, 0.18);
  const browColor = r.hair === "bald" || r.hair === "hijab" || r.hair === "turban" ? darker(hairColor, 0.15) : darker(hairColor, 0.2);

  return (
    <svg viewBox={VIEWS[crop]} xmlns="http://www.w3.org/2000/svg" className={className} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <defs>
        <radialGradient id={`${id}-skin`} cx="42%" cy="36%" r="72%">
          <stop offset="0%" stopColor={lighter(skin, 0.1)} />
          <stop offset="62%" stopColor={skin} />
          <stop offset="100%" stopColor={darker(skin, 0.16)} />
        </radialGradient>
        <radialGradient id={`${id}-bg`} cx="50%" cy="38%" r="75%">
          <stop offset="0%" stopColor={bgLight} />
          <stop offset="100%" stopColor={bgDeep} />
        </radialGradient>
        <clipPath id={`${id}-head`}>
          <path d={d} />
        </clipPath>
        <clipPath id={`${id}-neck`}>
          <rect x={174} y={250} width={52} height={90} />
        </clipPath>
        <clipPath id={`${id}-hat`}>
          <rect x={0} y={150} width={400} height={250} />
        </clipPath>
      </defs>
      <rect x={-50} y={-50} width={500} height={500} fill={`url(#${id}-bg)`} />
      <circle cx={200} cy={170} r={150} fill="#fff" opacity={0.12} />

      <g className={live ? "av-live" : undefined}>
        {outfit.base}
        {hair.back && (
          <g transform={stretch} clipPath={hatted ? `url(#${id}-hat)` : undefined}>
            {hair.back}
          </g>
        )}
        {/* neck, with the chin's shadow on it */}
        <rect x={174} y={250} width={52} height={90} rx={16} fill={skin} stroke={outline(skin)} strokeWidth={2.5} />
        <g clipPath={`url(#${id}-neck)`}>
          <path d={d} transform="translate(0 16)" fill={skinShade} />
        </g>
        {outfit.front}

        {!covered && (
          <Pair x={head.w - 2} y={202}>
            {() => (
              <>
                <ellipse cx={0} cy={0} rx={14} ry={21} fill={skin} stroke={outline(skin)} strokeWidth={2.5} />
                <path d="M 4 -10 Q 10 0 4 10" fill="none" stroke={skinShade} strokeWidth={3} strokeLinecap="round" />
                {r.earrings === "studs" && <circle cx={2} cy={17} r={3.8} fill="#f2c14e" />}
                {r.earrings === "hoops" && <circle cx={2} cy={25} r={8} fill="none" stroke="#f2c14e" strokeWidth={2.8} />}
              </>
            )}
          </Pair>
        )}

        <path d={d} fill={`url(#${id}-skin)`} stroke={outline(skin)} strokeWidth={2.5} />
        <g clipPath={`url(#${id}-head)`}>
          <ellipse cx={184} cy={126} rx={40} ry={20} fill="#fff" opacity={0.14} />
        </g>

        <Marks kind={r.marks} skin={skin} />
        <FacialHair kind={r.facialHair} color={hairColor} head={head} id={`${id}-beard`} />
        <Nose kind={r.nose} skin={skin} />
        <Mouth kind={r.mouth} skin={skin} id={`${id}-mouth`} />
        <g className={live ? "av-blink" : undefined}>
          <Eyes r={r} skin={skin} id={id} />
        </g>
        <Brows r={r} color={browColor} />

        {hair.front && (
          <g transform={stretch} clipPath={hatted ? `url(#${id}-hat)` : undefined}>
            {hair.front}
          </g>
        )}
        {hatted && (
          <g transform={stretch}>
            <Hat kind={r.hat} color={accent} />
          </g>
        )}
        <Glasses kind={r.glasses} />
      </g>
    </svg>
  );
}

function Glasses({ kind }: { kind: AvatarRecipe["glasses"] }) {
  if (kind === "none") return null;
  const frame = "#1f2233";
  const lens = kind === "shades" ? "#1b1d2a" : "#ffffff";
  const lensOpacity = kind === "shades" ? 0.92 : 0.12;
  const shape: Record<Exclude<AvatarRecipe["glasses"], "none">, string> = {
    round: "M -20 0 A 20 20 0 1 0 20 0 A 20 20 0 1 0 -20 0 Z",
    square: "M -21 -14 Q -21 -17 -17 -17 L 17 -17 Q 21 -17 21 -13 L 20 11 Q 20 16 15 16 L -15 16 Q -20 16 -20 11 Z",
    cateye: "M -21 -8 Q -20 -17 -8 -15 L 16 -17 Q 24 -19 24 -10 Q 22 12 6 14 L -10 14 Q -21 12 -21 -8 Z",
    shades: "M -22 -12 Q -22 -16 -18 -16 L 18 -16 Q 22 -16 22 -12 Q 20 14 2 15 Q -20 15 -22 -12 Z",
  };
  return (
    <g>
      <Pair x={EYE_DX} y={EYE_Y}>
        {() => (
          <>
            <path d={shape[kind]} fill={lens} opacity={lensOpacity} />
            {kind === "shades" && <path d="M -14 -10 L -4 -10 L -12 6 Z" fill="#fff" opacity={0.18} />}
            <path d={shape[kind]} fill="none" stroke={frame} strokeWidth={4} strokeLinejoin="round" />
            <path d="M 21 -4 L 44 -8" stroke={frame} strokeWidth={3.5} strokeLinecap="round" />
          </>
        )}
      </Pair>
      <path d={`M ${CX - 14} ${EYE_Y - 4} Q ${CX} ${EYE_Y - 12} ${CX + 14} ${EYE_Y - 4}`} fill="none" stroke={frame} strokeWidth={3.5} strokeLinecap="round" />
    </g>
  );
}

import { useId, type ReactNode } from "react";

import { BACKGROUNDS, CLOTHES, EYE_COLORS, HAIR_COLORS, SKINS, type AvatarRecipe } from "./recipe";

/*
 * Holoraa's own avatar art: flat shapes with soft shading, drawn in a 400 by 400
 * box. The face is centred at x = 200; the skull top is at y = 88. Hair is drawn
 * for a head 84 wide at the cheeks and stretched to the chosen face.
 *
 * The full figure keeps that drawing as its top and carries on downwards: hips at
 * y = 520, ankles at 750, floor at 790.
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
export const lighter = (c: string, t: number) => mix(c, "#ffffff", t);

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

function hairArt(kind: AvatarRecipe["hair"], c: string, accent: string, figure: boolean): HairArt {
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
          <path
            fill={darker(accent, 0.12)}
            d={
              figure
                ? "M 200 52 C 298 52 330 140 322 226 C 318 290 326 360 292 396 Q 200 430 108 396 C 74 360 82 290 78 226 C 70 140 102 52 200 52 Z"
                : "M 200 52 C 298 52 330 140 322 226 C 318 270 330 300 352 332 C 362 360 366 400 366 400 L 34 400 C 34 400 38 360 48 332 C 70 300 82 270 78 226 C 70 140 102 52 200 52 Z"
            }
          />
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

/** Half widths at shoulder, waist and hip; thickness of arm and thigh. */
type Build = { sh: number; wa: number; hp: number; arm: number; leg: number };
const BUILDS: Record<AvatarRecipe["body"], Build> = {
  slim: { sh: 88, wa: 60, hp: 70, arm: 29, leg: 44 },
  regular: { sh: 98, wa: 72, hp: 82, arm: 34, leg: 52 },
  curvy: { sh: 94, wa: 61, hp: 100, arm: 34, leg: 60 },
  broad: { sh: 120, wa: 84, hp: 84, arm: 42, leg: 56 },
  plus: { sh: 116, wa: 108, hp: 114, arm: 46, leg: 70 },
};
const SIDES = [-1, 1] as const;

/** One leg from hip to ankle: its centre's distance from the middle, and its width, at height y. */
function legAt(b: Build, y: number): { x: number; w: number } {
  const t = (y - 520) / 232;
  return { x: b.hp * 0.48 + (b.hp * 0.02 + 4) * t, w: b.leg * (1 - 0.42 * t) };
}

function Legs({ b, skin }: { b: Build; skin: string }) {
  // Starts below the waist: every bottom covers down to here.
  const top = legAt(b, 560);
  const end = legAt(b, 752);
  return (
    <g fill={skin} stroke={outline(skin)} strokeWidth={2.5} strokeLinejoin="round">
      {SIDES.map((s) => (
        <path
          key={s}
          d={`M ${CX + s * (top.x - top.w / 2)} 560 L ${CX + s * (top.x + top.w / 2)} 560 L ${CX + s * (end.x + end.w / 2)} 764 L ${CX + s * (end.x - end.w / 2)} 764 Z`}
        />
      ))}
    </g>
  );
}

function Bottom({ kind, color, b }: { kind: AvatarRecipe["bottom"]; color: string; b: Build }) {
  const shade = darker(color, 0.22);
  const edge = { fill: color, stroke: outline(color), strokeWidth: 2.5, strokeLinejoin: "round" as const };
  const crease = { fill: "none", stroke: shade, strokeWidth: 2.5, strokeLinecap: "round" as const };
  const R = (x: number) => CX + x;
  const L = (x: number) => CX - x;
  const waist = Math.min(b.hp - 5, b.wa + 4);

  if (kind === "skirt" || kind === "longskirt") {
    const long = kind === "longskirt";
    const end = long ? 722 : 638;
    const flare = b.hp + (long ? 28 : 20);
    return (
      <>
        <path {...edge} d={`M ${L(waist)} 505 L ${R(waist)} 505 C ${R(waist + 5)} 535 ${R(flare - 6)} ${end - 50} ${R(flare)} ${end} Q ${CX} ${end + 22} ${L(flare)} ${end} C ${L(flare - 6)} ${end - 50} ${L(waist + 5)} 535 ${L(waist)} 505 Z`} />
        {[-0.55, 0, 0.55].map((k) => (
          <path key={k} {...crease} opacity={0.55} d={`M ${R(k * b.hp * 0.7)} 545 L ${R(k * flare)} ${end - (k ? 6 : 2)}`} />
        ))}
      </>
    );
  }

  const short = kind === "shorts";
  const end = short ? 628 : 754;
  const at = legAt(b, end);
  const extra = { jeans: 12, trousers: 16, joggers: 16, shorts: 14 }[kind];
  const out = at.x + (at.w + extra) / 2;
  const inn = Math.max(4, at.x - (at.w + extra) / 2);
  return (
    <>
      <path
        {...edge}
        d={`M ${L(waist)} 505 L ${R(waist)} 505 C ${R(waist + 5)} 530 ${R(b.hp + 6)} 545 ${R(out)} ${end} L ${R(inn)} ${end} L ${CX} 578 L ${L(inn)} ${end} L ${L(out)} ${end} C ${L(b.hp + 6)} 545 ${L(waist + 5)} 530 ${L(waist)} 505 Z`}
      />
      <path {...crease} d={`M ${CX} 530 L ${CX} 578`} />
      {SIDES.map((s) => (
        <g key={s}>
          {kind === "jeans" && (
            <>
              <path {...crease} d={`M ${CX + s * (b.hp - 6)} 538 Q ${CX + s * (b.hp - 14)} 562 ${CX + s * (b.hp - 36)} 560`} />
              <path d={`M ${CX + s * (inn + 2)} 742 L ${CX + s * (out - 2)} 742`} stroke={lighter(color, 0.45)} strokeWidth={2.5} strokeDasharray="4 4" />
            </>
          )}
          {kind === "trousers" && <path {...crease} opacity={0.7} d={`M ${CX + s * b.hp * 0.46} 560 L ${CX + s * at.x} ${end - 6}`} />}
          {kind === "shorts" && <path {...crease} d={`M ${CX + s * (inn + 1)} ${end - 12} L ${CX + s * (out - 1)} ${end - 12}`} />}
          {kind === "joggers" && (
            <>
              <path d={`M ${CX + s * (b.hp - 2)} 545 Q ${CX + s * (out + 2)} 660 ${CX + s * (out - 5)} 734`} fill="none" stroke={lighter(color, 0.6)} strokeWidth={4} strokeLinecap="round" />
              <rect x={CX + s * at.x - at.w / 2 - 5} y={736} width={at.w + 10} height={22} rx={8} {...edge} fill={shade} />
            </>
          )}
        </g>
      ))}
    </>
  );
}

function Shoes({ kind, color, b, skin }: { kind: AvatarRecipe["shoes"]; color: string; b: Build; skin: string }) {
  const end = legAt(b, 752);
  const w = end.w / 2 + 11;
  const edge = { stroke: outline(color), strokeWidth: 2.5, strokeLinejoin: "round" as const };
  const pale = color === CLOTHES[7] ? "#cfc9bd" : "#f7f5f0";
  const foot = <path d={`M ${-w + 7} 752 C ${-w - 2} 764 ${-w - 4} 786 ${-w + 10} 788 L ${w - 2} 788 C ${w + 12} 786 ${w + 6} 764 ${w - 9} 752 Z`} fill={skin} stroke={outline(skin)} strokeWidth={2.5} />;
  return (
    <>
      {SIDES.map((s) => (
        // Drawn once for the right foot, mirrored for the left, toes a little outwards.
        <g key={s} transform={`translate(${CX + s * end.x} 0) scale(${s} 1)`}>
          {kind === "sneakers" && (
            <>
              <path d={`M ${-w + 5} 750 Q 0 742 ${w - 7} 750 C ${w + 8} 764 ${w + 13} 772 ${w + 11} 780 L ${-w - 2} 780 C ${-w - 2} 768 ${-w} 758 ${-w + 5} 750 Z`} fill={color} {...edge} />
              <rect x={-w - 4} y={776} width={w * 2 + 18} height={14} rx={7} fill={pale} {...edge} />
              <path d="M -7 756 L 9 760 M -7 765 L 9 769" stroke={pale} strokeWidth={3} strokeLinecap="round" />
            </>
          )}
          {kind === "boots" && (
            <>
              <path d={`M ${-w + 5} 694 L ${w - 5} 694 L ${w - 6} 752 C ${w + 14} 760 ${w + 14} 774 ${w + 12} 782 L ${-w - 1} 782 L ${-w + 5} 752 Z`} fill={color} {...edge} />
              <rect x={-w + 3} y={690} width={w * 2 - 6} height={12} rx={5} fill={darker(color, 0.18)} {...edge} />
              <rect x={-w - 3} y={777} width={w * 2 + 18} height={13} rx={5} fill={darker(color, 0.55)} />
            </>
          )}
          {kind === "sandals" && (
            <>
              {foot}
              <rect x={-w - 3} y={783} width={w * 2 + 14} height={8} rx={4} fill={darker(color, 0.35)} />
              <path d={`M ${-w + 2} 764 Q 2 776 ${w + 1} 764 L ${w + 3} 772 Q 2 786 ${-w} 772 Z`} fill={color} {...edge} />
              <path d={`M ${-w + 8} 752 Q 1 760 ${w - 10} 752`} fill="none" stroke={color} strokeWidth={6} strokeLinecap="round" />
            </>
          )}
          {kind === "loafers" && (
            <>
              <path d={`M ${-w + 6} 756 Q 1 768 ${w - 6} 756 C ${w + 10} 764 ${w + 15} 776 ${w + 11} 786 Q ${w + 8} 790 ${w} 790 L ${-w + 4} 790 Q ${-w - 5} 788 ${-w - 2} 776 Q ${-w} 762 ${-w + 6} 756 Z`} fill={color} {...edge} />
              <path d={`M ${-w + 4} 772 Q 3 778 ${w + 4} 771`} fill="none" stroke={darker(color, 0.3)} strokeWidth={6} strokeLinecap="round" />
            </>
          )}
          {kind === "heels" && (
            <>
              <rect x={w - 6} y={768} width={7} height={23} rx={3} fill={darker(color, 0.3)} />
              {foot}
              <path d={`M ${-w + 3} 763 Q 0 786 ${w - 3} 763 C ${w + 5} 775 ${w - 2} 784 7 791 Q 2 794 -3 791 C ${-w + 5} 784 ${-w - 3} 775 ${-w + 3} 763 Z`} fill={color} {...edge} />
              <path d={`M ${-w + 8} 755 Q 0 762 ${w - 10} 755`} fill="none" stroke={color} strokeWidth={4.5} strokeLinecap="round" />
            </>
          )}
        </g>
      ))}
    </>
  );
}

const SLEEVES: Record<AvatarRecipe["outfit"], number> = { tee: 46, blouse: 38, tank: 0, hoodie: 93, shirt: 93, sweater: 93, jacket: 93, kurta: 93, turtleneck: 93 };

/** Relaxed arms, drawn behind the torso so the shoulders stay one clean line. */
function Arms({ kind, color, b, skin }: { kind: AvatarRecipe["outfit"]; color: string; b: Build; skin: string }) {
  const len = SLEEVES[kind];
  const t = b.arm;
  const puff = kind === "blouse" ? 10 : 3;
  return (
    <>
      {SIDES.map((s) => {
        const x = CX + s * (b.sh - t * 0.5);
        const hx = CX + s * (Math.max(b.sh, b.hp) + t * 0.38);
        const d = `M ${x} 374 Q ${x + s * t * 0.75} 440 ${hx} 548`;
        const stroke = (color_: string, width: number, upTo?: number) => (
          <path d={d} fill="none" stroke={color_} strokeWidth={width} strokeLinecap={upTo === undefined ? "round" : "butt"} pathLength={100} strokeDasharray={upTo === undefined ? undefined : `${upTo} 200`} />
        );
        return (
          <g key={s}>
            {stroke(outline(skin), t * 0.86 + 5)}
            {stroke(skin, t * 0.86)}
            <ellipse cx={hx + s * 2} cy={560} rx={t * 0.48} ry={t * 0.6} fill={skin} stroke={outline(skin)} strokeWidth={2.5} />
            {len > 0 && (
              <>
                {stroke(outline(color), t + puff + 4, len + 1.2)}
                {stroke(color, t + puff - 1, len)}
              </>
            )}
            {len > 90 && <path d={d} fill="none" stroke={darker(color, 0.22)} strokeWidth={t + puff - 1} pathLength={100} strokeDasharray={`0 ${len - 7} 7 200`} />}
          </g>
        );
      })}
    </>
  );
}

/** Half width of a top at its hem: close to the waist, so the hips belong to the bottom. A kurta falls over them. */
const hemHalf = ({ wa, hp }: Build, hem: number) => (hem > 560 ? hp + 6 : Math.min(hp + 3, wa + 13));

function torsoPath(b: Build, hem: number): string {
  const { sh, wa } = b;
  const R = (x: number) => CX + x;
  const L = (x: number) => CX - x;
  const w = hemHalf(b, hem);
  return [
    `M 150 310 L 250 310`,
    `C ${R(sh * 0.75)} 316 ${R(sh)} 332 ${R(sh)} 374`,
    `C ${R(sh)} 405 ${R(wa)} 420 ${R(wa)} 462`,
    `C ${R(wa)} 492 ${R(w)} 500 ${R(w)} ${hem}`,
    `Q ${CX} ${hem + 14} ${L(w)} ${hem}`,
    `C ${L(w)} 500 ${L(wa)} 492 ${L(wa)} 462`,
    `C ${L(wa)} 420 ${L(sh)} 405 ${L(sh)} 374`,
    `C ${L(sh)} 332 ${L(sh * 0.75)} 316 150 310 Z`,
  ].join(" ");
}

/**
 * The top. `base` sits behind the neck and `front` over it. With no `b` it is the
 * bust of the portrait; with one, the whole torso of the figure.
 */
function Top({ kind, color, skin, b, id }: { kind: AvatarRecipe["outfit"]; color: string; skin: string; b: Build | null; id: string }): { base: ReactNode; front: ReactNode } {
  const shade = darker(color, 0.22);
  const light = lighter(color, 0.16);
  const hem = kind === "kurta" ? 632 : 532;
  const body = b ? torsoPath(b, hem) : "M 44 400 C 48 350 90 320 150 310 L 250 310 C 310 320 352 350 356 400 Z";
  const fill = kind === "tank" ? skin : color;
  const clip = b ? `url(#${id}-torso)` : undefined;
  const base = (
    <>
      <path d={body} fill={fill} stroke={outline(fill)} strokeWidth={2.5} />
      {b ? (
        <>
          <clipPath id={`${id}-torso`}>
            <path d={body} />
          </clipPath>
          <g clipPath={clip}>
            <ellipse cx={CX - b.sh - 6} cy={480} rx={30} ry={150} fill={darker(fill, 0.22)} opacity={0.5} />
            <ellipse cx={CX + b.sh + 6} cy={430} rx={28} ry={120} fill={lighter(fill, 0.16)} opacity={0.35} />
          </g>
        </>
      ) : (
        <>
          <path d="M 44 400 C 48 350 90 320 150 310 L 160 310 C 112 330 88 360 84 400 Z" fill={darker(fill, 0.22)} opacity={0.55} />
          <path d="M 356 400 C 352 350 310 320 250 310 L 260 310 C 300 330 320 360 322 400 Z" fill={lighter(fill, 0.16)} opacity={0.35} />
        </>
      )}
    </>
  );
  const neckline = (d: string, width = 8) => <path d={d} fill="none" stroke={shade} strokeWidth={width} strokeLinecap="round" />;
  const band = b && (
    <g clipPath={clip}>
      <rect x={0} y={hem - 14} width={400} height={40} fill={shade} opacity={0.6} />
    </g>
  );
  switch (kind) {
    case "tee":
      return { base, front: neckline("M 168 314 Q 200 342 232 314") };
    case "tank": {
      const ch = b ? b.sh - 20 : 90;
      const down = b
        ? `C ${CX + ch} 420 ${CX + b.wa} 425 ${CX + b.wa} 462 C ${CX + b.wa} 492 ${CX + hemHalf(b, hem)} 500 ${CX + hemHalf(b, hem)} ${hem} Q ${CX} ${hem + 14} ${CX - hemHalf(b, hem)} ${hem} C ${CX - hemHalf(b, hem)} 500 ${CX - b.wa} 492 ${CX - b.wa} 462 C ${CX - b.wa} 425 ${CX - ch} 420`
        : `L ${CX + ch} 400 L ${CX - ch} 400 L`;
      return {
        base,
        front: (
          <path
            d={`M 155 312 L 170 313 Q 174 360 200 361 Q 226 360 230 313 L 245 312 C 245 348 ${CX + ch - 14} 368 ${CX + ch} 376 ${down} ${CX - ch} 376 C ${CX - ch + 14} 368 155 348 155 312 Z`}
            fill={color}
            stroke={outline(color)}
            strokeWidth={2.5}
            strokeLinejoin="round"
          />
        ),
      };
    }
    case "blouse":
      return {
        base,
        front: (
          <>
            <path d="M 162 311 C 164 372 236 372 238 311 Z" fill={skin} />
            <path d="M 162 311 C 164 372 236 372 238 311" fill="none" stroke={light} strokeWidth={9} strokeLinecap="round" strokeDasharray="1 11" />
            {neckline("M 162 311 C 164 372 236 372 238 311", 3)}
            <path d="M 200 358 l -14 -8 v 16 Z M 200 358 l 14 -8 v 16 Z" fill={light} stroke={shade} strokeWidth={2} strokeLinejoin="round" />
            {b && <path d={`M ${CX - b.wa} 466 Q ${CX} 482 ${CX + b.wa} 466`} fill="none" stroke={shade} strokeWidth={7} clipPath={clip} />}
          </>
        ),
      };
    case "hoodie":
      return {
        base: (
          <>
            {base}
            {band}
            <path d="M 126 322 C 134 288 166 282 200 290 C 234 282 266 288 274 322 C 250 312 226 320 200 336 C 174 320 150 312 126 322 Z" fill={shade} />
          </>
        ),
        front: (
          <>
            {neckline("M 166 316 Q 200 348 234 316", 10)}
            <path d="M 186 336 L 182 376 M 214 336 L 218 376" stroke={lighter(color, 0.7)} strokeWidth={3.5} strokeLinecap="round" />
            <circle cx={182} cy={378} r={3.5} fill={lighter(color, 0.7)} />
            <circle cx={218} cy={378} r={3.5} fill={lighter(color, 0.7)} />
            {b && <path d="M 166 452 L 234 452 L 254 500 L 146 500 Z" fill="none" stroke={shade} strokeWidth={4} strokeLinejoin="round" />}
          </>
        ),
      };
    case "shirt":
      return {
        base,
        front: (
          <>
            <path d={`M 200 344 L 200 ${b ? hem + 6 : 400}`} stroke={shade} strokeWidth={3} />
            {(b ? [358, 390, 422, 454, 486] : [358, 380]).map((y) => (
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
            {band}
            <path
              d="M 70 372 L 86 360 L 102 372 L 118 360 L 134 372 L 150 360 L 166 372 L 182 360 L 198 372 L 214 360 L 230 372 L 246 360 L 262 372 L 278 360 L 294 372 L 310 360 L 326 372"
              fill="none"
              stroke={light}
              strokeWidth={5}
              strokeLinejoin="round"
              opacity={0.8}
              clipPath={clip}
            />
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
            {b && <path d={`M 200 398 L 200 ${hem + 6} M 140 478 l 24 10 M 260 478 l -24 10`} stroke={darker(color, 0.4)} strokeWidth={4} strokeLinecap="round" />}
            {band}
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
            {b && <path d={`M ${CX - b.hp} ${hem - 8} Q ${CX} ${hem + 5} ${CX + b.hp} ${hem - 8}`} fill="none" stroke="#f2c14e" strokeWidth={4} strokeDasharray="3 6" />}
          </>
        ),
      };
    case "turtleneck":
      return {
        base: (
          <>
            {base}
            {band}
          </>
        ),
        front: (
          <>
            <path d={`M 172 284 Q 200 292 228 284 L 234 326 Q 200 ${b ? 356 : 338} 166 326 Z`} fill={color} />
            <path d="M 180 292 L 178 326 M 192 294 L 191 330 M 204 294 L 204 331 M 216 293 L 218 330" stroke={shade} strokeWidth={2.4} opacity={0.55} />
            <path d="M 166 326 Q 200 338 234 326" fill="none" stroke={shade} strokeWidth={4} />
          </>
        ),
      };
  }
}

// ---------------------------------------------------------------- whole

export type Crop = "full" | "head" | "face" | "body" | "figure" | "torso" | "legs" | "feet";
const VIEWS: Record<Crop, string> = {
  full: "36 30 328 328",
  head: "76 36 248 248",
  face: "112 136 176 176",
  body: "20 190 360 210",
  figure: "20 20 360 800",
  torso: "50 270 300 300",
  legs: "40 480 320 320",
  feet: "105 630 190 190",
};
const FIGURE: ReadonlySet<Crop> = new Set<Crop>(["figure", "torso", "legs", "feet"]);
/** The plain grey a mannequin is made of, to show clothes on. */
const GREY = "#d9dbe3";

/** The avatar as an SVG. `live` adds blinking and breathing for the builder; `mannequin` is faceless and grey. */
export function AvatarArt({ recipe: r, crop = "full", live = false, mannequin = false, className, title }: { recipe: AvatarRecipe; crop?: Crop; live?: boolean; mannequin?: boolean; className?: string; title?: string }) {
  const id = `av${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const skin = mannequin ? GREY : SKINS[r.skin]!;
  const hairColor = mannequin ? GREY : HAIR_COLORS[r.hairColor]!;
  const accent = CLOTHES[r.accentColor]!;
  const head = HEADS[r.face];
  const d = headPath(head);
  const [bgLight, bgDeep] = BACKGROUNDS[r.bg]!;
  const figure = FIGURE.has(crop);
  const build = figure ? BUILDS[r.body] : null;
  const hair = hairArt(r.hair, hairColor, accent, figure);
  const streak = !mannequin && r.highlight >= 0 && r.hair !== "bald" && r.hair !== "hijab" && r.hair !== "turban";
  const sx = head.w / 84;
  const stretch = `translate(${CX} 0) scale(${sx} 1) translate(${-CX} 0)`;
  const covered = r.hair === "hijab";
  const topColor = CLOTHES[r.outfitColor]!;
  const outfit = Top({ kind: r.outfit, color: topColor, skin, b: build, id });
  const hatted = r.hat !== "none" && r.hair !== "hijab" && r.hair !== "turban";
  const skinShade = darker(skin, 0.18);
  const browColor = r.hair === "bald" || r.hair === "hijab" || r.hair === "turban" ? darker(hairColor, 0.15) : darker(hairColor, 0.2);
  const hairBack = hair.back && (
    <g transform={stretch} clipPath={hatted ? `url(#${id}-hat)` : undefined}>
      {hair.back}
    </g>
  );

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
      <rect x={figure ? -200 : -50} y={-50} width={figure ? 800 : 500} height={figure ? 900 : 500} fill={`url(#${id}-bg)`} />
      <circle cx={200} cy={170} r={150} fill="#fff" opacity={0.12} />

      {figure && <ellipse cx={CX} cy={791} rx={120} ry={11} fill="#000" opacity={0.16} />}

      <g className={live ? "av-live" : undefined}>
        {build ? (
          <>
            {hairBack}
            <Legs b={build} skin={skin} />
            <Bottom kind={r.bottom} color={CLOTHES[r.bottomColor]!} b={build} />
            <Shoes kind={r.shoes} color={CLOTHES[r.shoesColor]!} b={build} skin={skin} />
            <Arms kind={r.outfit} color={topColor} b={build} skin={skin} />
            {outfit.base}
          </>
        ) : (
          <>
            {outfit.base}
            {hairBack}
          </>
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
                {!mannequin && r.earrings === "studs" && <circle cx={2} cy={17} r={3.8} fill="#f2c14e" />}
                {!mannequin && r.earrings === "hoops" && <circle cx={2} cy={25} r={8} fill="none" stroke="#f2c14e" strokeWidth={2.8} />}
              </>
            )}
          </Pair>
        )}

        <path d={d} fill={`url(#${id}-skin)`} stroke={outline(skin)} strokeWidth={2.5} />
        <g clipPath={`url(#${id}-head)`}>
          <ellipse cx={184} cy={126} rx={40} ry={20} fill="#fff" opacity={0.14} />
        </g>

        {!mannequin && (
          <>
            <Marks kind={r.marks} skin={skin} />
            <FacialHair kind={r.facialHair} color={hairColor} head={head} id={`${id}-beard`} />
            <Nose kind={r.nose} skin={skin} />
            <Mouth kind={r.mouth} skin={skin} id={`${id}-mouth`} />
            <g className={live ? "av-blink" : undefined}>
              <Eyes r={r} skin={skin} id={id} />
            </g>
            <Brows r={r} color={browColor} />
          </>
        )}

        {hair.front && (
          <g transform={stretch} clipPath={hatted ? `url(#${id}-hat)` : undefined}>
            {hair.front}
            {streak && (
              <>
                <clipPath id={`${id}-streak`}>
                  <path d="M 220 20 Q 268 90 262 420 L 284 420 Q 296 90 248 20 Z" />
                </clipPath>
                <g clipPath={`url(#${id}-streak)`}>{hairArt(r.hair, mix(HAIR_COLORS[r.highlight]!, "#ffffff", 0.12), accent, figure).front}</g>
              </>
            )}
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

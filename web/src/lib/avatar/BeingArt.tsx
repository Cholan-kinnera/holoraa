import { useId, type ReactNode } from "react";

import { lighter, mix, type Crop } from "./Art";
import { GLOWS, SKIES, type BeingRecipe } from "./recipe";

/*
 * Holo beings: Holoraa's own little creatures of glass and light, drawn in the
 * same 400 by 400 box as the people. Glows are stacked see-through strokes and
 * gradients, never filters, so they look the same on screen and in the saved JPEG.
 */

const CX = 200;
const EYE_Y = 190;
const EYE_DX = 37;

/** Most heads share one round chin and differ in what rises from it. */
const onChin = (top: string) => `M 102 184 ${top} C 298 238 256 274 200 274 C 144 274 102 238 102 184 Z`;

/** A closed shape that rounds off every corner it is given. */
function soft(points: [number, number][]): string {
  const mid = (i: number) => {
    const [a, b] = [points[i % points.length]!, points[(i + 1) % points.length]!];
    return `${((a[0] + b[0]) / 2).toFixed(1)} ${((a[1] + b[1]) / 2).toFixed(1)}`;
  };
  return `M ${mid(points.length - 1)} ${points.map((p, i) => `Q ${p[0].toFixed(1)} ${p[1].toFixed(1)} ${mid(i)}`).join(" ")} Z`;
}
const star = (cx: number, cy: number, outer: number, inner: number, tips = 5) =>
  Array.from({ length: tips * 2 }, (_, i): [number, number] => {
    const a = (i * Math.PI) / tips - Math.PI / 2;
    const r = i % 2 ? inner : outer;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
/** A four-pointed glint. */
const glint = (x: number, y: number, r: number) => `M ${x} ${y - r} Q ${x} ${y} ${x + r} ${y} Q ${x} ${y} ${x} ${y + r} Q ${x} ${y} ${x - r} ${y} Q ${x} ${y} ${x} ${y - r} Z`;

/** Each head, where a topper sits on it (x, y and tilt), and the lit insides of its ears. */
const HEADS: Record<BeingRecipe["shape"], { d: string; top: [number, number, number]; ears?: string }> = {
  drop: { d: onChin("C 102 138 134 120 162 100 C 184 84 192 62 214 46 C 230 35 247 47 242 66 C 237 88 250 104 268 122 C 288 142 298 160 298 184"), top: [146, 112, -32] },
  round: { d: onChin("C 102 130 142 92 200 92 C 258 92 298 130 298 184"), top: [200, 94, 0] },
  cat: {
    d: onChin("C 102 162 103 146 107 130 C 103 104 106 76 116 55 C 121 46 130 46 137 52 C 152 65 164 80 174 97 C 191 93 209 93 226 97 C 236 80 248 65 263 52 C 270 46 279 46 284 55 C 294 76 297 104 293 130 C 297 146 298 162 298 184"),
    top: [200, 96, 0],
    ears: "M 117 112 C 116 94 119 78 126 67 C 138 78 147 90 154 102 C 140 104 127 107 117 112 Z M 283 112 C 284 94 281 78 274 67 C 262 78 253 90 246 102 C 260 104 273 107 283 112 Z",
  },
  bunny: {
    d: onChin("C 102 150 116 127 138 113 C 125 90 118 62 124 44 C 130 29 152 29 160 45 C 169 62 174 80 177 98 C 192 95 208 95 222 98 C 224 76 236 58 254 50 C 274 41 297 48 302 64 C 306 78 294 84 280 85 C 266 88 261 99 263 113 C 285 127 298 150 298 184"),
    top: [200, 97, 0],
    ears: "M 151 104 C 138 84 131 62 135 49 C 140 41 148 43 151 52 C 158 68 162 84 164 99 Z M 237 99 C 238 82 246 68 260 62 C 272 57 284 59 289 66 C 288 73 278 73 268 76 C 254 80 249 90 250 104 Z",
  },
  flame: {
    d: onChin("C 102 152 113 134 115 108 C 117 95 128 91 137 99 C 145 106 152 105 158 95 C 167 78 170 57 191 41 C 204 32 216 41 213 55 C 210 75 222 86 236 92 C 246 96 252 92 256 83 C 262 71 276 72 280 84 C 286 112 298 142 298 184"),
    top: [200, 108, 0],
  },
  cloud: { d: "M 152 262 A 45 45 0 0 1 102 206 A 46 46 0 0 1 122 131 A 50 50 0 0 1 200 97 A 50 50 0 0 1 278 131 A 46 46 0 0 1 298 206 A 45 45 0 0 1 248 262 A 74 74 0 0 1 152 262 Z", top: [200, 97, 0] },
  star: { d: soft(star(CX, 190, 176, 92)), top: [200, 90, 0] },
};
/** A small body that trails off into a wisp. */
const BODY = "M 158 258 C 142 280 138 306 156 324 C 170 338 190 338 204 352 C 214 362 229 360 228 348 C 227 340 237 334 245 323 C 261 303 258 280 242 258 Z";
const ARMS = "M 150 280 C 134 282 120 292 118 304 C 117 314 128 317 136 311 C 143 306 150 302 156 298 Z M 250 280 C 266 282 280 292 282 304 C 283 314 272 317 264 311 C 257 306 250 302 244 298 Z";

/** Light spilling out around a shape: `n` see-through strokes, each `by` wider. */
function Glow({ d, color, by = 3.5, n = 8, opacity = 0.05 }: { d: string; color: string; by?: number; n?: number; opacity?: number }) {
  return Array.from({ length: n }, (_, i) => <path key={i} d={d} fill="none" stroke={color} strokeWidth={by * (i + 1)} strokeLinejoin="round" strokeLinecap="round" opacity={opacity} />);
}

/** A glass shape: dark and see-through in the middle, lit from its own edge inwards. */
function Glass({ d, color, id, fill, children }: { d: string; color: string; id: string; fill: string; children?: ReactNode }) {
  return (
    <>
      <Glow d={d} color={color} by={4} n={9} opacity={0.045} />
      <clipPath id={id}>
        <path d={d} />
      </clipPath>
      <path d={d} fill={fill} />
      <g clipPath={`url(#${id})`}>
        <Glow d={d} color={color} by={4.5} n={16} opacity={0.07} />
        {children}
      </g>
      <path d={d} fill="none" stroke={lighter(color, 0.5)} strokeWidth={3} strokeLinejoin="round" />
    </>
  );
}

// ---------------------------------------------------------------- face

function Eye({ mood, side, fill, halo }: { mood: BeingRecipe["mood"]; side: 1 | -1; fill: string; halo: string }) {
  const line = (d: string) => (
    <>
      <Glow d={d} color={halo} by={3} n={6} opacity={0.11} />
      <path d={d} fill="none" stroke="#fff" strokeWidth={6.5} strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
  const solid = (d: string) => (
    <g className="av-eye">
      <Glow d={d} color={halo} by={3} n={6} opacity={0.11} />
      <path d={d} fill={fill} />
    </g>
  );
  const oval = (rx: number, ry: number) => `M 0 ${-ry} A ${rx} ${ry} 0 1 1 0 ${ry} A ${rx} ${ry} 0 1 1 0 ${-ry} Z`;
  switch (mood) {
    case "bright":
      return solid(oval(12, 18));
    case "happy":
      return line("M -14 7 Q 0 -17 14 7");
    case "wink":
      return side === 1 ? line("M 13 -8 L -9 1 L 13 9") : solid(oval(12, 18));
    case "sleepy":
      return line("M -14 0 Q 0 13 14 0");
    case "curious":
      return solid(side === 1 ? oval(16, 19) : oval(11, 13));
    case "starry":
      return solid(soft(star(0, 0, 27, 10.5)));
    case "love":
      return solid("M 0 16 C -24 0 -19 -17 -8 -17 C -3 -17 0 -13 0 -9 C 0 -13 3 -17 8 -17 C 19 -17 24 0 0 16 Z");
    case "sly":
      return solid("M -14 -9 L 14 -1 C 14 11 6 15 0 15 C -9 15 -15 5 -14 -9 Z");
  }
}

function Mouth({ kind, fill, halo }: { kind: BeingRecipe["smile"]; fill: string; halo: string }) {
  if (kind === "none") return null;
  const d = {
    smile: "M -11 -2 Q 0 9 11 -2",
    open: "M -13 -4 Q 0 -1 13 -4 Q 12 15 0 15 Q -12 15 -13 -4 Z",
    kitty: "M -14 -2 Q -12 7 -6 7 Q 0 7 0 -1 Q 0 7 6 7 Q 12 7 14 -2",
    oh: "M 0 -5 A 6.5 8 0 1 1 0 11 A 6.5 8 0 1 1 0 -5 Z",
    fang: "M -13 -2 Q 0 8 13 -2",
  }[kind];
  const filled = kind === "open" || kind === "oh";
  return (
    <g transform={`translate(${CX} 226)`}>
      <Glow d={d} color={halo} by={3} n={4} opacity={0.11} />
      <path d={d} fill={filled ? fill : "none"} stroke={filled ? "none" : "#fff"} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" />
      {kind === "fang" && <path d="M 1 4 L 10 1 L 7 12 Z" fill="#fff" stroke="#fff" strokeWidth={1.5} strokeLinejoin="round" />}
    </g>
  );
}

// ---------------------------------------------------------------- light

/** What orbits the body, in two halves: one passes behind the being, one in front. */
function Ribbon({ kind, color, front, live, id }: { kind: BeingRecipe["ribbon"]; color: string; front: boolean; live: boolean; id: string }) {
  if (kind === "none") return null;
  const pale = lighter(color, 0.6);
  /** Half of an ellipse, thickest in the middle and nothing at its ends, like a band seen at a slant. */
  const half = (rx: number, ry: number, thick: number) => {
    const sweep = front ? 0 : 1;
    return `M ${-rx} 0 A ${rx} ${ry} 0 0 ${sweep} ${rx} 0 A ${rx} ${ry - thick} 0 0 ${1 - sweep} ${-rx} 0 Z`;
  };
  const arc = (rx: number, ry: number) => `M ${-rx} 0 A ${rx} ${ry} 0 0 ${front ? 0 : 1} ${rx} 0`;
  const band = (rx: number, ry: number, thick: number) => (
    <>
      <Glow d={half(rx, ry, thick)} color={color} by={4} opacity={0.065} />
      <path d={half(rx, ry, thick)} fill={front ? pale : color} stroke={front ? pale : color} strokeWidth={1.5} strokeLinejoin="round" opacity={front ? 1 : 0.75} />
    </>
  );
  const thread = (rx: number, ry: number, tilt: number, opacity = 0.8) => <path d={arc(rx, ry)} transform={`rotate(${tilt})`} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" opacity={front ? opacity : opacity * 0.6} />;
  const bead = (x: number, y: number, r: number) => (
    <>
      <circle cx={x} cy={y} r={r * 2.4} fill={color} opacity={0.16} />
      <circle cx={x} cy={y} r={r * 1.6} fill={color} opacity={0.3} />
      <circle cx={x} cy={y} r={r} fill={pale} />
      <circle cx={x - r * 0.3} cy={y - r * 0.35} r={r * 0.35} fill="#fff" />
    </>
  );
  return (
    <g transform={`translate(${CX} 284) rotate(-11)`}>
      {kind === "ribbon" && (
        <>
          {band(148, front ? 38 : 34, front ? 10 : 6)}
          {thread(158, 30, 5)}
          {thread(136, 50, -3, 0.6)}
        </>
      )}
      {kind === "ring" && (
        <>
          {band(156, 40, front ? 15 : 10)}
          {front && <path d={arc(154, 32)} fill="none" stroke={mix(color, "#101433", 0.45)} strokeWidth={1.6} opacity={0.7} />}
        </>
      )}
      {kind === "orbit" && (
        <>
          {thread(150, 36, 9, 1)}
          {thread(150, 36, -9, 1)}
          {front ? bead(-88, 42, 9) : bead(112, -42, 6)}
          {front && bead(118, 4, 5)}
        </>
      )}
      {kind === "comet" &&
        (front ? (
          <>
            <Glow d="M -152 -2 C -120 44 40 54 124 20 C 44 40 -100 30 -152 -2 Z" color={color} by={4} opacity={0.065} />
            <path d="M -152 -2 C -120 44 40 54 124 20 L 120 6 C 44 36 -100 28 -152 -2 Z" fill={`url(#${id}-tail)`} />
            {bead(122, 13, 11)}
          </>
        ) : (
          <path d="M -152 -2 C -150 -24 -90 -36 -20 -36" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" opacity={0.5} />
        ))}
      {kind === "stardust" &&
        Array.from({ length: 11 }, (_, i) => {
          const a = ((i + 0.5) / 11) * Math.PI * (front ? 1 : -1);
          const [x, y] = [148 * Math.cos(a), 38 * Math.sin(a) + ((i * 5) % 7) - 3];
          const r = front ? [11, 4, 7][i % 3]! : [5, 3, 4][i % 3]!;
          return i % 3 === 1 ? <circle key={i} cx={x} cy={y} r={r * 0.7} fill={pale} /> : <g key={i}><circle cx={x} cy={y} r={r} fill={color} opacity={0.22} /><path d={glint(x, y, r)} fill={front ? "#fff" : color} /></g>;
        })}
      {live && kind !== "stardust" && kind !== "comet" && (
        // A spark that runs round the whole orbit; the other half of its path is a gap in this layer.
        <path className="av-orbit" d={`M -150 0 A 150 36 0 0 0 150 0 A 150 36 0 0 0 -150 0`} pathLength={100} fill="none" stroke="#fff" strokeWidth={4} strokeLinecap="round" strokeDasharray="5 95" clipPath={`url(#${id}-${front ? "near" : "far"})`} />
      )}
    </g>
  );
}

function Topper({ kind, color, light, at: [x, y, tilt] }: { kind: BeingRecipe["topper"]; color: string; light: string; at: [number, number, number] }) {
  const pale = lighter(light, 0.55);
  const edge = { stroke: pale, strokeWidth: 2.5, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };
  const lit = (d: string, fill: string, fillOpacity = 1) => (
    <>
      <Glow d={d} color={light} by={3} n={6} opacity={0.07} />
      <path d={d} fill={fill} fillOpacity={fillOpacity} {...edge} />
    </>
  );
  const deep = mix(light, "#161a44", 0.45);
  if (kind === "headphones")
    return (
      <>
        {lit("M 97 176 C 92 92 142 70 200 70 C 258 70 308 92 303 176 L 294 176 C 296 104 250 82 200 82 C 150 82 104 104 106 176 Z", deep)}
        {[1, -1].map((s) => (
          <g key={s} transform={`translate(${CX + s * 101} 194) scale(${s} 1)`}>
            {lit("M -12 -26 Q -12 -32 -4 -32 C 14 -32 20 -16 20 0 C 20 16 14 32 -4 32 Q -12 32 -12 26 Z", deep)}
            <path d="M 9 -15 Q 14 0 9 15" fill="none" {...edge} stroke="#fff" />
          </g>
        ))}
      </>
    );
  return (
    <g transform={`translate(${x} ${y}) rotate(${tilt})`}>
      {kind === "sprout" && (
        <>
          <path d="M 0 4 Q -3 -14 1 -26" fill="none" {...edge} strokeWidth={5} />
          {lit("M 1 -24 C -4 -46 -28 -52 -44 -44 C -40 -26 -20 -14 1 -24 Z", deep)}
          {lit("M 1 -24 C 2 -44 22 -58 42 -54 C 42 -34 24 -16 1 -24 Z", light)}
          <path d="M -6 -28 Q -20 -32 -32 -40 M 8 -29 Q 20 -36 32 -46" fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round" opacity={0.7} />
        </>
      )}
      {kind === "antennae" &&
        [1, -1].map((s) => (
          <g key={s} transform={`scale(${s} 1)`}>
            <path d="M 18 6 Q 20 -24 42 -34" fill="none" {...edge} strokeWidth={4.5} />
            <circle cx={44} cy={-37} r={21} fill={light} opacity={0.14} />
            <circle cx={44} cy={-37} r={15} fill={light} opacity={0.25} />
            <circle cx={44} cy={-37} r={9.5} fill={light} {...edge} />
            <circle cx={41} cy={-40} r={3} fill="#fff" />
          </g>
        ))}
      {kind === "crown" && (
        <>
          {lit("M -38 6 L -44 -32 Q -44 -37 -39 -34 L -20 -18 L -4 -44 Q 0 -49 4 -44 L 20 -18 L 39 -34 Q 44 -37 44 -32 L 38 6 Q 0 17 -38 6 Z", light)}
          <path d="M -37 -3 Q 0 8 37 -3" fill="none" stroke={deep} strokeWidth={3} opacity={0.6} />
          <path d={glint(0, -16, 9)} fill="#fff" />
        </>
      )}
      {kind === "halo" && (
        <>
          <ellipse cy={-22} rx={50} ry={13} fill="none" stroke={light} strokeWidth={22} opacity={0.12} />
          <ellipse cy={-22} rx={50} ry={13} fill="none" stroke={light} strokeWidth={14} opacity={0.3} />
          <ellipse cy={-22} rx={50} ry={13} fill="none" stroke={pale} strokeWidth={6} />
        </>
      )}
      {kind === "flower" && (
        <g transform="translate(44 12) rotate(14)">
          {[0, 72, 144, 216, 288].map((a) => (
            <g key={a} transform={`rotate(${a})`}>
              {lit("M 0 0 C -18 -10 -16 -32 0 -32 C 16 -32 18 -10 0 0 Z", light)}
            </g>
          ))}
          <circle r={9} fill={mix(color, "#ffffff", 0.25)} {...edge} />
          <circle cx={-2.5} cy={-3} r={2.6} fill="#fff" />
        </g>
      )}
    </g>
  );
}

/** Specks in the sky: x, y, size. Those outside the square only show on the studio's wide stage. */
const SPECKS: [number, number, number][] = [
  [52, 96, 2.2], [78, 58, 1.5], [64, 168, 1.6], [44, 226, 2.4], [88, 348, 1.8], [330, 74, 1.8], [352, 128, 2.5], [338, 190, 1.5], [322, 352, 2.2], [306, 36, 1.5], [96, 30, 1.8], [360, 236, 1.6], [34, 300, 1.5], [284, 372, 1.4], [140, 370, 1.6],
  [-60, 90, 2.2], [-20, 180, 1.5], [-110, 240, 2], [-40, 330, 1.8], [-150, 130, 1.6], [430, 60, 1.7], [470, 170, 2.3], [425, 280, 1.6], [520, 110, 1.8], [505, 320, 2], [-90, 30, 1.5], [560, 230, 1.6],
]; // prettier-ignore
const GLINTS: [number, number, number][] = [[62, 126, 10], [342, 96, 13], [324, 318, 8], [72, 322, 7], [-72, 160, 11], [482, 236, 12], [440, 110, 7]]; // prettier-ignore

const VIEWS: Partial<Record<Crop, string>> = { head: "66 14 268 268", face: "110 108 180 180" };

/** A Holo being as an SVG. `live` makes it float, blink and orbit in the studio. */
export function BeingArt({ recipe: r, crop = "full", live = false, title }: { recipe: BeingRecipe; crop?: Crop; live?: boolean; title?: string }) {
  const id = `av${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [glow, light] = GLOWS[r.glow]!;
  const [skyLight, skyDeep] = SKIES[r.sky]!;
  const { d, top, ears } = HEADS[r.shape];
  const glass = `url(#${id}-glass)`;
  const eye = `url(#${id}-eye)`;
  const halo = lighter(glow, 0.45);
  const anim = (name: string) => (live ? name : undefined);
  return (
    <svg viewBox={VIEWS[crop] ?? "18 20 364 364"} xmlns="http://www.w3.org/2000/svg" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <defs>
        <radialGradient id={`${id}-sky`} gradientUnits="userSpaceOnUse" cx={CX} cy={170} r={330}>
          <stop offset="0%" stopColor={skyLight} />
          <stop offset="100%" stopColor={skyDeep} />
        </radialGradient>
        <radialGradient id={`${id}-aura`}>
          <stop offset="35%" stopColor={glow} stopOpacity={0.55} />
          <stop offset="70%" stopColor={glow} stopOpacity={0.16} />
          <stop offset="100%" stopColor={glow} stopOpacity={0} />
        </radialGradient>
        <radialGradient id={`${id}-glass`} cx="50%" cy="56%" r="62%">
          <stop offset="0%" stopColor={mix(glow, "#080a20", 0.86)} stopOpacity={0.94} />
          <stop offset="55%" stopColor={mix(glow, "#0a0c28", 0.72)} stopOpacity={0.9} />
          <stop offset="100%" stopColor={mix(glow, "#101440", 0.25)} stopOpacity={0.82} />
        </radialGradient>
        <linearGradient id={`${id}-eye`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="45%" stopColor="#fff" />
          <stop offset="100%" stopColor={lighter(light, 0.25)} />
        </linearGradient>
        <linearGradient id={`${id}-pool`} x1="0.4" y1="0" x2="0.6" y2="1">
          <stop offset="72%" stopColor={light} stopOpacity={0} />
          <stop offset="100%" stopColor={light} stopOpacity={0.6} />
        </linearGradient>
        <linearGradient id={`${id}-tail`}>
          <stop offset="0%" stopColor={light} stopOpacity={0} />
          <stop offset="100%" stopColor={lighter(light, 0.6)} />
        </linearGradient>
        <clipPath id={`${id}-near`}>
          <rect x={-200} y={0} width={400} height={80} />
        </clipPath>
        <clipPath id={`${id}-far`}>
          <rect x={-200} y={-80} width={400} height={80} />
        </clipPath>
      </defs>
      <rect x={-1200} y={-600} width={2800} height={1600} fill={`url(#${id}-sky)`} />
      <g fill={lighter(light, 0.4)}>
        {SPECKS.map(([x, y, s]) => (
          <circle key={`${x} ${y}`} cx={x} cy={y} r={s} opacity={0.75} />
        ))}
        <g className={anim("av-twinkle")}>
          {GLINTS.map(([x, y, s]) => (
            <path key={`${x} ${y}`} d={glint(x, y, s)} />
          ))}
        </g>
      </g>
      <circle cx={CX} cy={190} r={190} fill={`url(#${id}-aura)`} />
      <ellipse cx={CX + 10} cy={374} rx={64} ry={7} fill={glow} opacity={0.3} />
      <ellipse cx={CX + 10} cy={374} rx={36} ry={4} fill={halo} opacity={0.45} />

      <g className={anim("av-float")}>
        <Ribbon kind={r.ribbon} color={light} front={false} live={live} id={id} />
        <Glass d={ARMS} color={glow} id={`${id}-arms`} fill={glass} />
        <Glass d={BODY} color={glow} id={`${id}-body`} fill={glass}>
          {/* a heart of light */}
          <circle cx={CX} cy={300} r={24} fill={light} opacity={0.14} />
          <circle cx={CX} cy={300} r={14} fill={light} opacity={0.3} />
          <circle cx={CX} cy={300} r={6} fill={lighter(light, 0.75)} />
          <path d="M 158 272 Q 149 286 150 302" fill="none" stroke="#fff" strokeWidth={5} strokeLinecap="round" opacity={0.55} />
        </Glass>
        <Glass d={d} color={glow} id={`${id}-head`} fill={glass}>
          {/* the ribbon's light caught in the bottom of the glass */}
          <path d={d} fill={`url(#${id}-pool)`} />
          {ears && <path d={ears} fill={light} opacity={0.4} />}
          <path d="M 276 148 Q 292 176 280 208 Q 284 176 268 154 Z" fill="#fff" opacity={0.75} />
        </Glass>
        {/* window light on the glass */}
        <path d="M 124 150 Q 132 130 150 120 Q 156 117 158 123 L 160 132 Q 161 137 156 140 Q 144 147 138 158 Q 135 163 130 161 L 125 158 Q 122 156 124 150 Z" fill="#fff" opacity={0.5} />
        <circle cx={123} cy={174} r={4} fill="#fff" opacity={0.5} />

        {[-1, 1].map((s) => (
          <ellipse key={s} cx={CX + s * 60} cy={220} rx={13} ry={7} fill={light} opacity={0.35} />
        ))}
        <g className={anim("av-blink")}>
          {([-1, 1] as const).map((s) => (
            <g key={s} transform={`translate(${CX + s * EYE_DX} ${EYE_Y})`}>
              <Eye mood={r.mood} side={s} fill={eye} halo={halo} />
            </g>
          ))}
        </g>
        <Mouth kind={r.smile} fill={eye} halo={halo} />
        <Topper kind={r.topper} color={glow} light={light} at={top} />
        <Ribbon kind={r.ribbon} color={light} front live={live} id={id} />
      </g>
    </svg>
  );
}

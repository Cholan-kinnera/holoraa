import { parseAvatar, type AvatarRecipe } from "./recipe";

const KEY = "holoraa-avatar";

/** The last avatar saved on this device, so the builder reopens where you left it. */
export function savedAvatar(): AvatarRecipe | null {
  try {
    return parseAvatar(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return null;
  }
}

export function keepAvatar(r: AvatarRecipe): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(r));
  } catch {
    // Private mode or full storage: the builder just starts fresh next time.
  }
}

/** Draws an on-screen avatar SVG into a square JPEG, the size the profile picture route accepts. */
export async function svgToJpeg(svg: SVGSVGElement, side: number): Promise<Blob> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("width", String(side));
  copy.setAttribute("height", String(side));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = side;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(img, 0, 0, side, side);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", 0.92));
  } finally {
    URL.revokeObjectURL(url);
  }
}

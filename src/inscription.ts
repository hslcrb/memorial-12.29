import * as T from "three";
import { CAPACITY, key, type Address } from "./slots.ts";
import { drawInk } from "./hand.ts";

// A physical crossing has a stable key. Its row in the three nearby fence
// sections is recycled, so the row alone cannot identify cached writing.
// Each layer holds twelve adjacent slots. One R8 layer is 184,320 bytes.
// Even the minimum WebGL2 device supports more than these 48 layers.
export const inkPageSize = 12;
const columns = inkPageSize;
const count = CAPACITY * 3;
const layers = Math.ceil(count / columns);
const w = 48,
  h = 320;
const width = columns * w;

function paper() {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext("2d", { willReadFrequently: true });
}

type Writing = { message: string; ink?: string; hidden?: boolean };
function stamp(ctx: CanvasRenderingContext2D, { message, ink }: Writing) {
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  // Blender reserves UV y <= .10 for the shorter tail and knot. Begin a
  // little below the knot on the long tail and leave the split end clear.
  ctx.translate(w / 2, 46);
  ctx.rotate(Math.PI / 2);
  if (ink) {
    ctx.scale(1.4, 1);
    drawInk(ctx, ink, 0, -21, 168, 42, "#fff");
  } else {
    const chars = [...message];
    const lines = Math.ceil(chars.length / 31);
    const length = Math.ceil(chars.length / lines);
    const text = Array.from({ length: lines }, (_, i) =>
      chars.slice(i * length, (i + 1) * length).join(""),
    );
    ctx.textBaseline = "middle";
    ctx.font = '146px "Pen", "Noto Serif CJK KR", serif';
    const widest = Math.max(...text.map((line) => ctx.measureText(line).width));
    const scale = Math.min(0.24 / lines, 250 / widest);
    ctx.scale(scale, scale);
    text.forEach((line, i) =>
      ctx.fillText(line, 0, (i - (lines - 1) / 2) * 140),
    );
  }
  ctx.restore();
  const pixels = ctx.getImageData(0, 0, w, h).data;
  // The scratch canvas must not retain the last visitor's writing.
  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  return pixels;
}

function mask(width: number, height: number, depth: number) {
  const map = new T.DataArrayTexture(
    new Uint8Array(width * height * depth),
    width,
    height,
    depth,
  ) as T.DataArrayTexture & { image: { data: Uint8Array } };
  map.format = T.RedFormat;
  map.minFilter = map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function makeAtlas() {
  const texture = { value: mask(1, 1, 1) };
  const occupant = new Array<string | undefined>(count);
  let ctx: CanvasRenderingContext2D | null = null;
  // A hidden address is still occupied. Unlike an empty tile it must never
  // sample ink, even when a delayed fetch arrives while the camera is away.
  // Retire the GPU copy immediately (there may be no draw while a dialog is
  // open), and upload only layers with surviving ink on the next draw.
  function retain(entries: ReadonlyMap<string, Writing>) {
    if (!ctx) return;
    let erased = false,
      kept = false;
    const map = texture.value;
    for (let row = 0; row < count; row++) {
      const id = occupant[row];
      if (!id) continue;
      const entry = entries.get(id);
      if (entry && !entry.hidden) {
        kept = true;
        continue;
      }
      erased = true;
      occupant[row] = undefined;
      const start = (row % columns) * w + Math.floor(row / columns) * h * width;
      for (let y = 0; y < h; y++) {
        const i = start + y * width;
        map.image.data.fill(0, i, i + w);
      }
    }
    if (!erased) return;
    map.dispose();
    if (!kept) {
      ctx = null;
      texture.value = mask(1, 1, 1);
      return;
    }
    map.clearLayerUpdates();
    for (let row = 0; row < count; row++)
      if (occupant[row]) map.addLayerUpdate(Math.floor(row / columns));
    map.needsUpdate = true;
  }
  function inscribe({ a, row }: { a: Address; row: number }, entry: Writing) {
    const id = key(a);
    if (entry.hidden || occupant[row] === id) return false;
    if (!ctx) {
      ctx = paper();
      if (!ctx) throw Error("Ink canvas unavailable");
      texture.value.dispose();
      texture.value = mask(width, h, layers);
    }
    const rgba = stamp(ctx, entry);
    const pixels = texture.value.image.data;
    const layer = Math.floor(row / columns);
    const start = (row % columns) * w + layer * h * width;
    for (let y = 0, alpha = 3; y < h; y++) {
      const offset = start + y * width;
      for (let x = 0; x < w; x++, alpha += 4) pixels[offset + x] = rgba[alpha];
    }
    occupant[row] = id;
    // Three groups repeated writes to this layer, then uses texSubImage3D.
    // A full new span changes 16 layers, leaving the two neighbours intact.
    texture.value.addLayerUpdate(layer);
    texture.value.needsUpdate = true;
    return true;
  }
  return { texture, inscribe, retain };
}

export const inkHeader = `
varying vec2 weave;
flat varying float writtenRow;
uniform highp sampler2DArray writing;
`;

// Sample only between the first and last pixel centre of the current tile.
// No mip chain can mix neighbouring inscriptions. The dye stays per-instance.
export const inkFragment = `
if (writtenRow >= 0.0 && weave.y > 0.10) {
  vec2 tile = vec2(mod(writtenRow, ${columns}.0), 0.);
  float layer=floor(writtenRow / ${columns}.0);
  vec2 size = vec2(${w}.0, ${h}.0);
  vec2 point = tile * size + 0.5 + clamp(weave, 0.0, 1.0) * (size - 1.0);
  float coverage = texture(writing,vec3(point / vec2(${width}.0, ${h}.0),layer)).r;
  float luma = dot(diffuseColor.rgb, vec3(0.21, 0.72, 0.07));
  vec3 lettering = luma > 0.21 ? vec3(0.00913, 0.02732, 0.05613) : vec3(1.0, 0.95597, 0.88792);
  diffuseColor.rgb = mix(diffuseColor.rgb, lettering, coverage);
}
`;

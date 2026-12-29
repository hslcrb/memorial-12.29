import * as T from "three";

// A small seamless strip of plain weave. Keep the irregular tension of each
// thread fixed in cloth coordinates, even while its projection gets smaller.
export function weaveMap() {
  const width = 128,
    height = 256;
  const pixels = new Uint8Array(width * height);
  let state = 1229;
  function noise() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296 - 0.5;
  }
  const warp = Float32Array.from({ length: width / 4 }, noise);
  const weft = Float32Array.from({ length: height / 4 }, noise);
  for (let y = 0; y < height; y++) {
    const j = y >> 2;
    const cross = Math.sin(((y + 0.5) * Math.PI) / 4) ** 2;
    for (let x = 0; x < width; x++) {
      const i = x >> 2;
      const along = Math.sin(((x + 0.5) * Math.PI) / 4) ** 2;
      const crown = (i + j) % 2 ? along + 0.25 * cross : cross + 0.25 * along;
      const fibre =
        0.5 +
        0.23 * (crown - 0.625) +
        0.11 * warp[i] +
        0.08 * weft[j] +
        0.12 * noise();
      pixels[y * width + x] = Math.round(255 * fibre);
    }
  }
  const map = new T.DataTexture(pixels, width, height, T.RedFormat);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

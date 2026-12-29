import * as T from "three";

// Three r188 generates a 256px PMREM even from a small panorama. The lowest
// possible roughness on this coast is (199/255)*.27 on rain-soaked sand.
// 5*r*(2-r) >= 1.88, so no surface ever samples the sharp base level.
// Keep its dimensions for the original LOD mapping. The five sampled levels
// are the actual linear RGB16F values from the six faces, delta coded.
export function restoreLight(words: Uint16Array) {
  if (words.length !== 392832) throw Error("Incomplete shore lighting");
  for (let k = 3; k < words.length; k++) words[k] += words[k - 3];
  const base = {
    width: 256,
    height: 256,
    data: new Uint16Array(256 * 256 * 4),
  };
  let pos = 0;
  const faces = Array.from({ length: 6 }, () => {
    const mipmaps = [base];
    for (let size = 128; size >= 8; size /= 2) {
      const data = new Uint16Array(size * size * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = words[pos++];
        data[i + 1] = words[pos++];
        data[i + 2] = words[pos++];
        data[i + 3] = 0x3c00;
      }
      mipmaps.push({ width: size, height: size, data });
    }
    return { width: 256, height: 256, mipmaps };
  });
  // Three's explicit multi-level cube container also supports ordinary
  // RGBA uploads when the optional compressed format is omitted.
  const tex = new T.CompressedCubeTexture(faces, undefined, T.HalfFloatType);
  tex.isPMREMTexture = true;
  tex.colorSpace = T.LinearSRGBColorSpace;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.name = "Compact shore PMREM";
  tex.needsUpdate = true;
  return tex;
}
// Even if an edge accepts a request but stalls mid-body, the scene
// must still be able to generate the original environment on its own.
export async function bakedLight(request = fetch, timeout = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await request("/shore-light.bin", {
      signal: controller.signal,
    });
    if (!response.ok || !response.body) return;
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    return restoreLight(
      new Uint16Array(await new Response(stream).arrayBuffer()),
    );
  } catch {
    // Cached clients and unsupported decoders can still generate the map.
    return;
  } finally {
    clearTimeout(timer);
  }
}

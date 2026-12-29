import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { HalfFloatType, RGBAFormat, type CompressedTextureMipmap } from "three";
import { bakedLight, restoreLight } from "../src/shore-light.ts";

test("compact PMREM preserves half values, all six directions and roughness to mip mapping", () => {
  const data = gunzipSync(readFileSync("public/shore-light.bin"));
  const input = new Uint16Array(
    data.buffer,
    data.byteOffset,
    data.byteLength / 2,
  );
  const tex = restoreLight(input.slice());
  assert.ok(tex.isPMREMTexture);
  assert.equal(tex.type, HalfFloatType);
  assert.equal(tex.format, RGBAFormat);
  assert.equal(tex.generateMipmaps, false);
  assert.equal(tex.image.length, 6);
  let offset = 0;
  const rgb = [0, 0, 0];
  for (const face of tex.image) {
    assert.ok("mipmaps" in face);
    const levels = face.mipmaps as CompressedTextureMipmap[];
    assert.deepEqual(
      levels.map((n) => n.width),
      [256, 128, 64, 32, 16, 8],
    );
    for (const { width, height, data } of levels.slice(1)) {
      assert.equal(width, height);
      assert.equal(data.length, width * height * 4);
      for (let j = 0; j < data.length; j += 4) {
        for (let c = 0; c < 3; c++) {
          rgb[c] = (rgb[c] + input[offset++]) & 65535;
          assert.equal(data[j + c], rgb[c]);
          assert.ok(rgb[c] > 0 && rgb[c] < 0x7c00);
        }
        assert.equal(data[j + 3], 0x3c00);
      }
    }
  }
  assert.equal(offset, input.length);
  const roughness = (199 / 255) * (1 - 0.21 - 0.52);
  assert.ok(5 * roughness * (2 - roughness) > 1);
  assert.throws(() => restoreLight(input.subarray(1)), /Incomplete/);
  tex.dispose();
});

test("a slow, missing or invalid optional lighting file releases the startup path", async () => {
  let aborted = false;
  const pending: typeof fetch = async (_url, init) =>
    new Response(
      new ReadableStream({
        start(c) {
          init!.signal!.addEventListener("abort", () => {
            aborted = true;
            c.error(new Error("aborted"));
          });
        },
      }),
    );
  assert.equal(await bakedLight(pending, 10), undefined);
  assert.equal(aborted, true);
  assert.equal(
    await bakedLight(async () => new Response(null, { status: 404 })),
    undefined,
  );
  assert.equal(
    await bakedLight(async () => new Response("corrupt")),
    undefined,
  );
  const light = await bakedLight(
    async () =>
      new Response(new Uint8Array(readFileSync("public/shore-light.bin"))),
  );
  assert.ok(light?.isPMREMTexture);
  light.dispose();
});

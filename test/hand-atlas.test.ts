import assert from "node:assert/strict";
import test from "node:test";
import { RedFormat, LinearFilter } from "three";
import { makeAtlas } from "../src/inscription.ts";
import { CAPACITY } from "../src/slots.ts";

test("fence segments reuse an alpha tile without re-stamping unchanged neighbours", (t) => {
  // A known alpha pattern distinguishes the first and last texels and catches
  // any strides that write into an adjacent crossing.
  let alpha = 37,
    reads = 0;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  });
  const noop = () => {};
  const fakeDocument = {
    createElement() {
      return {
        getContext() {
          return {
            clearRect: noop,
            beginPath: noop,
            save: noop,
            restore: noop,
            translate: noop,
            rotate: noop,
            scale: noop,
            measureText: () => ({ width: 100 }),
            fillText: noop,
            getImageData(x: number, y: number, w: number, h: number) {
              reads++;
              const data = new Uint8ClampedArray(w * h * 4);
              data[3] = alpha;
              data[data.length - 1] = alpha + 1;
              return { data };
            },
          };
        },
      };
    },
  };
  Object.defineProperty(globalThis, "document", {
    value: fakeDocument,
    configurable: true,
  });
  const { texture, inscribe, retain } = makeAtlas();
  const placeholder = texture.value;
  assert.equal(placeholder.image.data.length, 1);
  assert.equal(reads, 0);
  const first = { row: 0, a: { segment: 0, slot: 0 } };
  const last = { row: CAPACITY * 3 - 1, a: { segment: 2, slot: CAPACITY - 1 } };
  const entry = { message: "글" };
  assert.ok(inscribe(first, entry));
  const map = texture.value;
  assert.notEqual(map, placeholder);
  assert.equal(map.format, RedFormat);
  assert.equal(map.image.depth, 48);
  assert.equal(map.image.height * map.image.width, 184320);
  assert.deepEqual([...map.layerUpdates], [0]);
  map.clearLayerUpdates();
  assert.equal(map.magFilter, LinearFilter);
  assert.equal(map.generateMipmaps, false);
  assert.equal(map.image.data.length, 48 * 320 * CAPACITY * 3);
  assert.equal(map.image.data[0], 37);
  assert.equal(map.image.data[319 * map.image.width + 47], 38);
  assert.equal(map.image.data[319 * map.image.width + 48], 0);
  const version = map.version;
  assert.equal(inscribe(first, entry), false);
  assert.equal(map.version, version);
  assert.equal(map.layerUpdates.size, 0);
  assert.equal(reads, 1);
  assert.ok(inscribe(last, entry));
  assert.equal(map.image.data.at(-1), 38);
  alpha = 80;
  assert.ok(inscribe({ row: 0, a: { segment: -3, slot: 0 } }, entry));
  assert.equal(map.image.data[0], 80);
  assert.equal(map.image.data.at(-1), 38);
  assert.equal(reads, 3);
  assert.deepEqual([...map.layerUpdates], [47, 0]);
  // A notice must erase the exact tile on both sides of a recycled row.
  let disposed = 0;
  map.addEventListener("dispose", () => disposed++);
  const hidden = { message: "비공개", hidden: true };
  const latest = { row: 0, a: { segment: -3, slot: 0 } };
  retain(
    new Map([
      ["-3:0", hidden],
      ["2:191", entry],
    ]),
  );
  assert.equal(disposed, 1);
  assert.equal(map.image.data[0], 0);
  assert.equal(map.image.data[319 * map.image.width + 47], 0);
  assert.equal(map.image.data.at(-1), 38);
  assert.deepEqual([...map.layerUpdates], [47]);
  assert.equal(inscribe(latest, hidden), false);
  assert.equal(reads, 3);
  assert.equal(inscribe(latest, entry), true);
  assert.equal(map.image.data[0], 80);
  assert.equal(reads, 4);
  retain(new Map());
  assert.equal(disposed, 2);
  assert.equal(map.image.data.some(Boolean), false);
  assert.equal(texture.value.image.data.length, 1);
  assert.equal(inscribe(last, entry), true);
  assert.notEqual(texture.value, map);
});

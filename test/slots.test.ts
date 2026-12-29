import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { anchors, closestFree, key, segmentAt } from "../src/slots.ts";

test("the same place has the same name from both directions", () => {
  assert.deepEqual([-3.1, -3, 2.999, 3].map(segmentAt), [-1, 0, 0, 1]);
  assert.deepEqual(anchors(-1), anchors(-1));
  assert.notDeepEqual(
    anchors(0).map((a) => a.y),
    anchors(1).map((a) => a.y),
  );
});
test("192 distinct wire crossings per section, 176 with cloth and 16 spare", () => {
  for (let s = -10; s <= 10; s++) {
    const list = anchors(s);
    assert.equal(new Set(list.map(key)).size, 192);
    assert.equal(new Set(list.map((a) => a.x + " " + a.y)).size, 192);
    assert.equal(list.filter((a) => a.tied).length, 176);
    for (const a of list) {
      assert.equal(segmentAt(a.x), s);
      const j = Math.round((a.y - 0.09) / 0.08);
      assert.ok(
        Math.abs(
          ((a.x - 6 * s) * 46) / 3 -
            (j % 2) -
            2 * Math.round((((a.x - 6 * s) * 46) / 3 - (j % 2)) / 2),
        ) < 1e-6,
      );
      assert.ok(a.y <= 1.38 && a.y >= 0.48);
    }
  }
});
test("selecting bare fence skips tied ribbons, including new ones", () => {
  const a = anchors(0);
  const taken = new Map();
  for (let i = 0; i < 16; i++) {
    const p = closestFree(a, taken, 0, 1);
    assert.ok(p && !p.tied && !taken.has(key(p)));
    taken.set(key(p), true);
  }
  assert.equal(closestFree(a, taken, 0, 1), undefined);
});

test("first release address fixture keeps all 96 positions in each sample", () => {
  const baseline = [-101, -2, 0, 3, 99].flatMap((segment) =>
    anchors(segment)
      .slice(0, 96)
      .map((a) => [a.slot, a.x, a.y, a.tied]),
  );
  assert.equal(
    createHash("sha256").update(JSON.stringify(baseline)).digest("hex"),
    "2bcc4233fdd7ec58707298ea321b1eafa16db5368249efde5abe570ce0ae43fe",
  );
});

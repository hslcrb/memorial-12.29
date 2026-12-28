export const SKY = "#83cdf2";
export const segmentAt = (x) => Math.floor((x + 3) / 6);
export const key = (a) => a.segment + ":" + a.slot;

// The stored (segment,slot) always maps to the same wire crossing.
// Never include camera position, weather or occupancy in this sequence.
export function anchors(segment) {
  let seed = Math.imul(segment + 57, 2654435761);
  const random = () =>
    ((seed = Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const points = [];
  const occupied = new Set();
  for (let slot = 0; slot < 96; slot++) {
    let col, row, point;
    do {
      row =
        slot >= 48
          ? 5 + Math.floor(random() * 12)
          : slot < 32
            ? slot % 2
              ? 9 + Math.floor(random() * 6)
              : 13 + Math.floor(random() * 4)
            : 8 + Math.floor(random() * 9);
      const x =
        slot >= 48
          ? ((slot - 48 + random() * 1.8) * 92) / 48 - 46
          : (((slot < 32 ? slot : 2 * (slot - 32) + 0.5) +
              0.5 +
              (random() - 0.5) * 1.45) *
              92) /
              32 -
            46;
      col = 2 * Math.round((x - (row % 2)) / 2) + (row % 2);
      point = col + "," + row;
    } while (Math.abs(col) >= 46 || !col || occupied.has(point));
    occupied.add(point);
    points.push({
      segment,
      slot,
      tied: slot < 32 || slot >= 48,
      x: segment * 6 + (col * 3) / 46,
      y: 0.09 + row * 0.08,
      length: Math.min(0.33 + 0.08 * row, 0.56 + random() * 0.48),
      twist: random() - 0.5,
      seed: random(),
    });
  }
  return points;
}
export function closestFree(list, messages, x, y) {
  const d = (a) => Math.hypot(a.x - x, a.y - y);
  return list
    .filter((a) => !a.tied && !messages.has(key(a)))
    .sort((a, b) => d(a) - d(b))[0];
}

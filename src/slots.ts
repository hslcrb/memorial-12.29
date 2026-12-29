export type Address = { segment: number; slot: number };
export type Anchor = Address & {
  tied: boolean;
  x: number;
  y: number;
  length: number;
  twist: number;
  seed: number;
};

export const CAPACITY = 192;
export const SKY = "#83cdf2";
export const segmentAt = (x: number) => Math.floor((x + 3) / 6);
export const key = (a: Address) => a.segment + ":" + a.slot;

// The stored (segment,slot) always maps to the same wire crossing.
// Never include camera position, weather or occupancy in this sequence.
export function anchors(segment: number): Anchor[] {
  let seed = Math.imul(segment + 57, 2654435761);
  const random = () =>
    ((seed = Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const points: Anchor[] = [];
  const occupied = new Set<string>();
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
  // Preserve the first 96 draws, including retries. Rank the remaining real
  // crossings without replacement, favouring small groups at shoulder level.
  const pockets = Array.from({ length: 9 }, () => ({
    x: random() * 90 - 45,
    y: 8 + random() * 8,
    spread: 2 + random() * 4,
  }));
  const pool = [];
  for (let row = 5; row <= 16; row++) {
    for (let col = -46 + (row % 2); col < 46; col += 2) {
      if (!col || col === -46 || occupied.has(col + "," + row)) continue;
      let weight = 0.05 + 0.47 * ((row - 5) / 11) ** 2;
      for (const p of pockets) {
        const r = ((col - p.x) / p.spread) ** 2 + ((row - p.y) / 1.65) ** 2;
        weight += 3.2 / (1 + r * r);
      }
      pool.push({ col, row, rank: -Math.log(1 - random()) / weight });
    }
  }
  pool.sort((a, b) => a.rank - b.rank);
  for (const { col, row } of pool.slice(0, CAPACITY - points.length)) {
    points.push({
      segment,
      slot: points.length,
      tied: true,
      x: segment * 6 + (col * 3) / 46,
      y: 0.09 + row * 0.08,
      length: 0.56 + random() * 0.48,
      twist: random() - 0.5,
      seed: random(),
    });
  }
  return points;
}
export function closestFree(
  list: Anchor[],
  messages: ReadonlyMap<string, unknown>,
  x: number,
  y: number,
): Anchor | undefined {
  const d = (a: Anchor) => Math.hypot(a.x - x, a.y - y);
  return list
    .filter((a) => !a.tied && !messages.has(key(a)))
    .sort((a, b) => d(a) - d(b))[0];
}

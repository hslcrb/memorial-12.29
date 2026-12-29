import type { Vector4 } from "three";

type Noise = { data: ArrayLike<number>; width: number; height: number };

// The two decks have different heights and winds. Repeat each phase only
// on a full texture period, so hanging around never runs out of precision.
export function cloudDrift(time: number, target: Vector4) {
  return target.set(
    (0.5169 - time * 0.0016) % 1,
    (0.4031 - time * 0.00037) % 1,
    (0.878 - time * 0.0038) % 1,
    (0.1121 + time * 0.00055) % 1,
  );
}

// Bilinear LOD 0, just like the sky shader. The half-texel offset matters at
// the sun: the same shadow should reach the water and the ribbons together.
function sample({ data, width, height }: Noise, u: number, v: number) {
  const tx = u * width - 0.5,
    ty = v * height - 0.5;
  const i = Math.floor(tx),
    j = Math.floor(ty),
    fx = tx - i,
    fy = ty - j;
  const at = (x: number, y: number) =>
    data[
      4 * (((y + 2 * height) % height) * width + ((x + 2 * width) % width)) + 2
    ];
  const row = (y: number) => at(i, y) * (1 - fx) + at(i + 1, y) * fx;
  return (row(j) * (1 - fy) + row(j + 1) * fy) / 255;
}

export function transmissionAt(
  noise: Noise,
  drift: Vector4,
  sun: number,
  day = false,
) {
  const elevation = day ? 0.74 / Math.hypot(0.42, 0.63) : 0.1;
  const azimuth = day ? Math.atan2(0.42, 0.63) : sun;
  const d = 1 / (0.21 * Math.hypot(1, elevation) + elevation);
  const x = Math.sin(azimuth) * d,
    z = -Math.cos(azimuth) * d;
  const high = sample(noise, x * 0.074 + drift.x, z * 0.094 + drift.y);
  const low = sample(noise, x * 0.135 + drift.z, z * 0.19 + drift.w);
  const f = Math.max(0, Math.min(1, (0.68 * high + 0.32 * low - 0.38) / 0.35));
  return 1 - 0.43 * f * f * (3 - 2 * f);
}

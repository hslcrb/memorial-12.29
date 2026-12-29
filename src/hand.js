const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const maxPoints = 1500;
const maxStrokes = 128;

// A chord is safe to use if the point deviates by less than the tolerance.
// Skip adjacent removals within a pass. Endpoints and one-point dots survive.
function reduceTrace(points, epsilon) {
  if (points.length < 3) return points;
  const result = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i - 1],
      [u, v] = points[i],
      [a, b] = points[i + 1];
    const dx = a - x,
      dy = b - y;
    const t = Math.max(
      0,
      Math.min(1, ((u - x) * dx + (v - y) * dy) / (dx * dx + dy * dy || 1)),
    );
    if ((u - x - t * dx) ** 2 + (v - y - t * dy) ** 2 <= epsilon ** 2) {
      if (++i < points.length - 1) result.push(points[i]);
    } else result.push(points[i]);
  }
  result.push(points.at(-1));
  return result;
}

export function encodeInk(paths, neat) {
  if (
    !paths.length ||
    paths.length > maxStrokes ||
    paths.some((path) => !path.length)
  )
    return "";
  let epsilon = 0.5;
  while (paths.reduce((sum, stroke) => sum + stroke.length, 0) > maxPoints) {
    paths = paths.map((path) => reduceTrace(path, epsilon));
    epsilon *= 1.6;
  }
  const point = ([x, y]) => {
    const n = (x << 8) | y;
    return alphabet[n >> 12] + alphabet[(n >> 6) & 63] + alphabet[n & 63];
  };
  return (neat ? "1" : "0") + paths.map((s) => s.map(point).join("")).join(".");
}

export function decodeInk(ink) {
  if (typeof ink !== "string" || !/^[01][A-Za-z0-9._-]{3,4627}$/.test(ink))
    return [];
  const lines = ink.slice(1).split(".");
  if (
    lines.length > maxStrokes ||
    ink.length - lines.length > 3 * maxPoints ||
    lines.some((line) => !line.length || line.length % 3)
  )
    return [];
  return lines.map((line) => {
    const points = [];
    for (let i = 0; i < line.length; i += 3) {
      const p =
        (alphabet.indexOf(line[i]) << 12) |
        (alphabet.indexOf(line[i + 1]) << 6) |
        alphabet.indexOf(line[i + 2]);
      points.push([p >> 8, p & 255]);
    }
    return points;
  });
}

// Smooth a small hand tremor but keep deliberate corners in ㄱ, ㄴ and ㅁ.
// Limit both the local average and each quadratic join by distance in ink space.
function trace(ctx, path, neat) {
  ctx.beginPath();
  if (path.length === 1) {
    ctx.arc(...path[0], 4.5, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.moveTo(...path[0]);
  if (!neat) {
    for (let i = 1; i < path.length; i++) ctx.lineTo(...path[i]);
  } else {
    for (let i = 1; i < path.length - 1; i++) {
      const [a, b] = path[i - 1],
        [x, y] = path[i],
        [u, v] = path[i + 1];
      const dx = u + a - 2 * x,
        dy = v + b - 2 * y;
      const weight = Math.min(0.24, 2.6 / (Math.hypot(dx, dy) || 1));
      const cx = x + dx * weight,
        cy = y + dy * weight;
      const before = Math.min(0.46, 8 / (Math.hypot(a - x, b - y) || 1));
      const after = Math.min(0.46, 8 / (Math.hypot(u - x, v - y) || 1));
      ctx.lineTo(cx + (a - cx) * before, cy + (b - cy) * before);
      ctx.quadraticCurveTo(
        cx,
        cy,
        cx + (u - cx) * after,
        cy + (v - cy) * after,
      );
    }
    ctx.lineTo(...path.at(-1));
  }
  ctx.stroke();
}

function render(ctx, paths, neat, x, y, width, height, color) {
  if (!paths.length) return;
  const scale = Math.min(width / 1024, height / 256);
  ctx.save();
  ctx.translate(x + (width - 1024 * scale) / 2, y + (height - 256 * scale) / 2);
  ctx.scale(scale, scale);
  ctx.lineJoin = ctx.lineCap = "round";
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = 7;
  for (const path of paths) trace(ctx, path, neat);
  ctx.restore();
}

// One renderer for the editable paper, public preview and the folded 3D cloth.
export function drawInk(ctx, ink, x, y, width, height, color) {
  render(ctx, decodeInk(ink), ink?.[0] === "1", x, y, width, height, color);
}

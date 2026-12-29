import { $ as el, listeners } from "./dom.ts";

type Point = [number, number];
export type Stroke = Point[];
export type InkContext = Pick<
  CanvasRenderingContext2D,
  | "save"
  | "restore"
  | "translate"
  | "scale"
  | "beginPath"
  | "arc"
  | "moveTo"
  | "lineTo"
  | "quadraticCurveTo"
  | "stroke"
  | "fill"
  | "lineJoin"
  | "lineCap"
  | "strokeStyle"
  | "fillStyle"
  | "lineWidth"
>;

const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const maxPoints = 1500;
const maxStrokes = 128;

// A chord is safe to use if the point deviates by less than the tolerance.
// Skip adjacent removals within a pass. Endpoints and one-point dots survive.
function reduceTrace(points: Stroke, epsilon: number) {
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
  result.push(points[points.length - 1]);
  return result;
}

export function encodeInk(paths: Stroke[], neat: boolean) {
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
  const point = ([x, y]: Point) => {
    const n = (x << 8) | y;
    return alphabet[n >> 12] + alphabet[(n >> 6) & 63] + alphabet[n & 63];
  };
  return (neat ? "1" : "0") + paths.map((s) => s.map(point).join("")).join(".");
}

export function decodeInk(ink: unknown): Stroke[] {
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
    const points: Stroke = [];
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

// A slightly shaky single stroke like ㅣ can keep the writer’s own angle.
// Reject loops and reversals, short ticks, and anything beyond a narrow band.
function nearlyStraight(path: Stroke) {
  if (path.length < 3) return false;
  const [x, y] = path[0],
    [endX, endY] = path[path.length - 1];
  const dx = endX - x,
    dy = endY - y;
  const length = Math.hypot(dx, dy);
  if (length < 30) return false;
  const band = length * Math.min(6, length * 0.08);
  let reached = 0;
  for (const [u, v] of path) {
    const along = (u - x) * dx + (v - y) * dy;
    const across = (u - x) * dy - (v - y) * dx;
    if (Math.abs(across) > band || reached - along > length * 4) return false;
    reached = Math.max(reached, along);
  }
  return true;
}

// Smooth a small hand tremor but keep deliberate corners in ㄱ, ㄴ and ㅁ.
// Limit both the local average and each quadratic join by distance in ink space.
function trace(ctx: InkContext, path: Stroke, neat: boolean) {
  ctx.beginPath();
  if (path.length === 1) {
    ctx.arc(...path[0], 4.5, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.moveTo(...path[0]);
  if (!neat) {
    for (let i = 1; i < path.length; i++) ctx.lineTo(...path[i]);
  } else if (nearlyStraight(path)) {
    ctx.lineTo(...path[path.length - 1]);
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
    ctx.lineTo(...path[path.length - 1]);
  }
  ctx.stroke();
}

function render(
  ctx: InkContext,
  paths: Stroke[],
  neat: boolean,
  x: number,
  y: number,
  width: number,
  height: number,
  color: string,
) {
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
export function drawInk(
  ctx: InkContext,
  ink: string | null,
  x: number,
  y: number,
  width: number,
  height: number,
  color: string,
) {
  render(ctx, decodeInk(ink), ink?.[0] === "1", x, y, width, height, color);
}

// Only paper coordinates leave this control. The browser retains drafts until
// the sheet closes. Pointer IDs, timing, tilt and pressure are never serialized.
export function makePad(
  report: (message: string) => void,
  signal?: AbortSignal,
) {
  const on = listeners(signal);
  const paper = el("paper"),
    pad = el("pen-pad"),
    neat = el("neat");
  // A visitor may spend the entire walk looking at the sky. Allocate the
  // 1536 × 384 drawing surface only after their first stroke.
  let ctx: CanvasRenderingContext2D | null = null;
  let lines: Stroke[] = [],
    past: Stroke[][] = [],
    future: Stroke[][] = [],
    pointer: number | null = null,
    frame = 0;
  const dark = "#183448";
  function controls() {
    el("undo").disabled = !past.length || pointer !== null;
    el("redo").disabled = !future.length || pointer !== null;
    el("restart").disabled = !lines.length || pointer !== null;
    el("paper-hint").hidden = !!lines.length;
    el("pen-count").textContent =
      lines.length >= 96 ? lines.length + " / 128획" : "";
  }
  function draw() {
    frame = 0;
    if (signal?.aborted || (!ctx && !lines.length)) return;
    ctx ??= paper.getContext("2d");
    if (!ctx) {
      report("손글씨를 그릴 수 없습니다. 글자 입력을 이용해 주세요.");
      return;
    }
    ctx.clearRect(0, 0, paper.width, paper.height);
    render(ctx, lines, neat.checked, 0, 0, paper.width, paper.height, dark);
  }
  function update() {
    if (!frame && (ctx || lines.length)) frame = requestAnimationFrame(draw);
  }
  function history(from: Stroke[][], to: Stroke[][]) {
    if (pointer !== null) return;
    const previous = from.pop();
    if (!previous) return;
    to.push(lines);
    lines = previous;
    report("");
    controls();
    update();
  }
  function remember() {
    past.push(lines);
    if (past.length > maxStrokes) past.shift();
    future = [];
  }
  on(el("undo"), "click", () => history(past, future));
  on(el("redo"), "click", () => history(future, past));
  on(el("restart"), "click", () => {
    if (pointer !== null) return;
    remember();
    lines = [];
    report("");
    controls();
    update();
  });
  on(pad, "keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      el(e.shiftKey ? "redo" : "undo").click();
    }
  });
  on(neat, "change", update);

  // A two-part enlarged view uses the same full-width drawing surface. Scale
  // its client rectangle instead of changing any saved coordinates.
  function view(side: "all" | "left" | "right") {
    if (pointer !== null) return;
    pad.dataset.view = side;
    el("pan").hidden = side === "all";
    el("zoom-label").textContent = side === "all" ? "크게 쓰기" : "전체 보기";
    for (const id of ["left", "right"] as const)
      el(id).setAttribute("aria-pressed", String(id === side));
  }
  on(el("zoom"), "click", () =>
    view(pad.dataset.view === "all" ? "left" : "all"),
  );
  for (const id of ["left", "right"] as const)
    on(el(id), "click", () => view(id));

  function add(e: PointerEvent, rect: DOMRect) {
    const clamp = (p: number, max: number) =>
      Math.min(max - 5, Math.max(5, Math.round(p * max)));
    let dx = (e.clientX - rect.left) / rect.width;
    // Captured movements past a zoomed edge stay on the visible half.
    if (pad.dataset.view === "left") dx = Math.min(dx, 0.495);
    if (pad.dataset.view === "right") dx = Math.max(dx, 0.505);
    const x = clamp(dx, 1023);
    const y = clamp((e.clientY - rect.top) / rect.height, 255);
    const line = lines[lines.length - 1],
      prev = line.at(-1);
    if (prev && x === prev[0] && y === prev[1]) return;
    line.push([x, y]);
    // Bound memory even for continuous scribbling with no pointerup.
    if (line.length > 3000) {
      let limited = line;
      for (let tolerance = 1; limited.length > 1800; tolerance *= 2) {
        limited = reduceTrace(limited, tolerance);
      }
      lines[lines.length - 1] = limited;
    }
  }
  on(paper, "pointerdown", (e) => {
    if (pointer !== null || !e.isPrimary || e.button !== 0) return;
    if (lines.length >= maxStrokes) {
      report(
        "한 리본에는 128획까지 쓸 수 있습니다. 획을 되돌리거나 다시 써 주세요.",
      );
      return;
    }
    e.preventDefault();
    paper.focus({ preventScroll: true });
    paper.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    remember();
    lines = [...lines, []];
    report("");
    add(e, paper.getBoundingClientRect());
    controls();
    update();
  });
  on(paper, "pointermove", (e) => {
    if (e.pointerId !== pointer) return;
    const rect = paper.getBoundingClientRect();
    for (const p of e.getCoalescedEvents?.() || []) add(p, rect);
    add(e, rect);
    update();
  });
  function finish(e: PointerEvent) {
    if (e.pointerId !== pointer) return;
    if (e.type === "pointerup") add(e, paper.getBoundingClientRect());
    pointer = null;
    // Quantize the actual paths before preview, so re-opening cannot change
    // the mark that was confirmed. A checkbox change never redraws the source.
    if (lines.reduce((n, s) => n + s.length, 0) > maxPoints)
      lines = decodeInk(encodeInk(lines, neat.checked));
    controls();
    update();
  }
  for (const event of [
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const)
    on(paper, event, finish);
  on(paper, "contextmenu", (e) => e.preventDefault());
  signal?.addEventListener(
    "abort",
    () => {
      if (frame) cancelAnimationFrame(frame);
      if (pointer !== null && paper.hasPointerCapture(pointer))
        paper.releasePointerCapture(pointer);
      ctx?.clearRect(0, 0, paper.width, paper.height);
    },
    { once: true },
  );
  function reset() {
    pointer = null;
    lines = [];
    future = [];
    past = [];
    neat.checked = true;
    view("all");
    controls();
    update();
  }
  reset();
  return {
    reset,
    ink: () => (pointer === null ? encodeInk(lines, neat.checked) : ""),
  };
}

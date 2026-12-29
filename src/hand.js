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

// A slightly shaky single stroke like ㅣ can keep the writer’s own angle.
// Reject loops and reversals, short ticks, and anything beyond a narrow band.
function nearlyStraight(path) {
  if (path.length < 3) return false;
  const [x, y] = path[0],
    [endX, endY] = path.at(-1);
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
  } else if (nearlyStraight(path)) {
    ctx.lineTo(...path.at(-1));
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

// Only paper coordinates leave this control. The browser retains drafts until
// the sheet closes. Pointer IDs, timing, tilt and pressure are never serialized.
export function makePad(report) {
  const el = (id) => document.getElementById(id);
  const paper = el("paper"),
    pad = el("pen-pad"),
    neat = el("neat");
  const ctx = paper.getContext("2d");
  let lines = [],
    past = [],
    future = [],
    pointer = null,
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
    ctx.clearRect(0, 0, paper.width, paper.height);
    render(ctx, lines, neat.checked, 0, 0, paper.width, paper.height, dark);
  }
  function update() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function history(from, to) {
    if (!from.length || pointer !== null) return;
    to.push(lines);
    lines = from.pop();
    report("");
    controls();
    update();
  }
  function remember() {
    past.push(lines);
    if (past.length > maxStrokes) past.shift();
    future = [];
  }
  el("undo").onclick = () => history(past, future);
  el("redo").onclick = () => history(future, past);
  el("restart").onclick = () => {
    if (pointer !== null) return;
    remember();
    lines = [];
    report("");
    controls();
    update();
  };
  pad.onkeydown = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
      e.preventDefault();
      el(e.shiftKey ? "redo" : "undo").click();
    }
  };
  neat.onchange = update;

  // A two-part enlarged view uses the same full-width drawing surface. Scale
  // its client rectangle instead of changing any saved coordinates.
  function view(side) {
    if (pointer !== null) return;
    pad.dataset.view = side;
    el("pan").hidden = side === "all";
    el("zoom-label").textContent = side === "all" ? "크게 쓰기" : "전체 보기";
    for (const id of ["left", "right"])
      el(id).setAttribute("aria-pressed", String(id === side));
  }
  el("zoom").onclick = () => view(pad.dataset.view === "all" ? "left" : "all");
  for (const id of ["left", "right"]) el(id).onclick = () => view(id);

  function add(e, rect) {
    const clamp = (p, max) =>
      Math.min(max - 5, Math.max(5, Math.round(p * max)));
    let dx = (e.clientX - rect.left) / rect.width;
    // Captured movements past a zoomed edge stay on the visible half.
    if (pad.dataset.view === "left") dx = Math.min(dx, 0.495);
    if (pad.dataset.view === "right") dx = Math.max(dx, 0.505);
    const x = clamp(dx, 1023);
    const y = clamp((e.clientY - rect.top) / rect.height, 255);
    const line = lines.at(-1),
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
  paper.onpointerdown = (e) => {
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
  };
  paper.onpointermove = (e) => {
    if (e.pointerId !== pointer) return;
    const rect = paper.getBoundingClientRect();
    for (const p of e.getCoalescedEvents?.() || []) add(p, rect);
    add(e, rect);
    update();
  };
  function finish(e) {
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
  paper.onpointerup =
    paper.onpointercancel =
    paper.onlostpointercapture =
      finish;
  paper.oncontextmenu = (e) => e.preventDefault();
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

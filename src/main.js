import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { makeWeather } from "./weather.js";
import { makeShore } from "./shore.js";
import { makeSheet } from "./sheet.js";
import { closestFree, segmentAt, key } from "./slots.js";

const $ = (id) => document.getElementById(id);
const canvas = $("place"),
  hint = $("pointer"),
  messages = new Map();
const clamp = T.MathUtils.clamp;
let timeout;
function notify(text, ms = 3200) {
  clearTimeout(timeout);
  $("status").textContent = text;
  timeout = setTimeout(() => ($("status").textContent = ""), ms);
}

async function start() {
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(60, 1, 0.035, 750);
  camera.position.set(0.34, 1.63, 1.32);
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  function size() {
    renderer.setPixelRatio(
      Math.min(
        1.7,
        devicePixelRatio,
        Math.sqrt(2400000 / (innerWidth * innerHeight)),
      ),
    );
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.fov = clamp(83 - 16 * camera.aspect, 53, 79);
    camera.updateProjectionMatrix();
  }
  size();
  addEventListener("resize", size);
  const loader = new GLTFLoader();
  async function model(name) {
    const path = "/" + name + ".glb";
    if (import.meta.env.DEV) return (await loader.loadAsync(path)).scene;
    const response = await fetch(path + ".bin");
    if (!response.ok) throw new Error(path);
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    return (
      await loader.parseAsync(await new Response(stream).arrayBuffer(), "/")
    ).scene;
  }
  const [coast, air] = await Promise.all(["coast", "air"].map(model));
  const pen = new FontFace("Pen", "url(/pen.woff2)");
  try {
    document.fonts.add(await pen.load());
  } catch {
    console.warn("손글씨 글꼴이 없어 기본 글꼴을 씁니다.");
  }
  const weather = await makeWeather(scene, air, camera);
  const shore = makeShore(scene, coast, air, weather.u, messages);
  const raycast = new T.Raycaster();
  const keys = new Set();
  let yaw = camera.aspect < 0.9 ? 0.79 : 0.98,
    pitch = -0.145,
    walk = 0,
    destination = null,
    previous = 0,
    time = 0,
    season = 0;
  let lastSection,
    dirty = true;
  const loaded = new Set();
  async function reload() {
    const s = segmentAt(camera.position.x);
    const r = await fetch("/api/ribbons?from=" + (s - 8) + "&to=" + (s + 8), {
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error();
    let changed = false;
    for (const entry of (await r.json()).ribbons) {
      if (!messages.has(key(entry))) changed = true;
      messages.set(key(entry), entry);
    }
    for (let i = s - 8; i <= s + 8; i++) loaded.add(i);
    for (const i of loaded)
      if (Math.abs(i - segmentAt(camera.position.x)) > 14) loaded.delete(i);
    if (changed) {
      shore.refresh();
      dirty = true;
    }
    for (const [id, m] of messages)
      if (Math.abs(m.segment - segmentAt(camera.position.x)) > 14)
        messages.delete(id);
  }
  function sync() {
    reload().catch(() =>
      notify("리본을 불러오지 못했습니다. 잠시 후 다시 연결합니다.", 4800),
    );
  }
  function nearest(add, relative) {
    const x =
      relative?.x ?? camera.position.x + Math.sin(yaw) * camera.position.z;
    if (add) return closestFree(shore.spots(), messages, x, 1.22);
    const d = (a) => Math.hypot(a.x - x, a.y - 1.19);
    return shore
      .spots()
      .filter((a) => a.tied || messages.has(key(a)))
      .sort((a, b) => d(a) - d(b))[0];
  }
  let selected;
  function stepAlongFence(direction) {
    const list = shore
      .spots()
      .filter((a) => a.tied || messages.has(key(a)))
      .sort((a, b) => a.x - b.x || a.y - b.y);
    const index = list.findIndex((a) => selected && key(a) === key(selected));
    selected = (index >= 0 && list[index + direction]) || nearest(false);
    const point = selected;
    camera.position.x = point.x;
    camera.position.z = 1.25;
    focus(point);
    destination = null;
    notify(
      messages.get(key(point))?.message || "빈 하늘색 리본 · Enter로 글 남기기",
    );
  }
  function focus(a) {
    yaw = Math.atan2(a.x - camera.position.x, camera.position.z);
    pitch = -Math.atan2(
      1.83 - a.y,
      Math.hypot(a.x - camera.position.x, camera.position.z),
    );
  }
  const sheet = makeSheet({
    messages,
    nearest,
    onChange: (a) => {
      dirty = true;
      selected = a;
      if (Math.abs(a.x - camera.position.x) > 2.7) {
        camera.position.x = a.x;
        camera.position.z = 1.32;
      }
      shore.refresh();
      focus(a);
    },
    reload,
    loaded,
    notify,
  });
  $("sheet").addEventListener("close", () => {
    keys.clear();
    destination = null;
  });
  const still = $("still");
  still.checked = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const weatherMode = $("weather");
  const weatherTimes = [0, 0, 191, 276, 416, 508];
  function ray(x, y) {
    raycast.setFromCamera(
      { x: (2 * x) / innerWidth - 1, y: 1 - (2 * y) / innerHeight },
      camera,
    );
    return raycast.ray;
  }
  const ground = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const contacts = new Map();
  let hold,
    lastHover = 0,
    shown = false;
  canvas.onpointerdown = (e) => {
    selected = null;
    canvas.setPointerCapture(e.pointerId);
    contacts.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: false });
    if (contacts.size > 1) for (const p of contacts.values()) p.moved = true;
    clearTimeout(hold);
    hint.hidden = true;
    destination = null;
    if (contacts.size === 1)
      hold = setTimeout(() => {
        contacts.clear();
        sheet.help();
      }, 720);
  };
  canvas.onpointermove = (e) => {
    const { clientX: x, clientY: y } = e;
    const p = contacts.get(e.pointerId);
    if (p) {
      const dx = x - p.x,
        dy = y - p.y;
      if (!p.moved && Math.hypot(dx, dy) < 5) return;
      clearTimeout(hold);
      if (contacts.size === 1) {
        yaw -= (dx * 2.1) / innerHeight;
        pitch = clamp(pitch + (dy * 1.7) / innerHeight, -1.17, 1.12);
      } else {
        camera.position.x -= dx * 0.007;
        camera.position.z = clamp(camera.position.z - dy * 0.005, 0.62, 3.5);
      }
      Object.assign(p, { moved: true, x, y });
      return;
    }
    if (e.pointerType !== "mouse" || performance.now() - lastHover < 55) return;
    lastHover = performance.now();
    const a = shore.pick(ray(x, y));
    canvas.style.cursor = a ? "pointer" : "grab";
    hint.hidden = !a;
    if (a) {
      hint.textContent = messages.has(key(a))
        ? "글 읽기"
        : a.tied
          ? "리본에 글 남기기"
          : "새 리본 달기";
      hint.style.left = clamp(x + 13, 4, innerWidth - 129) + "px";
      hint.style.top = clamp(y + 17, 4, innerHeight - 39) + "px";
    }
  };
  canvas.onpointerleave = () => (hint.hidden = true);
  canvas.onpointercancel = (e) => {
    clearTimeout(hold);
    contacts.delete(e.pointerId);
  };
  canvas.onpointerup = (e) => {
    const p = contacts.get(e.pointerId);
    canvas.onpointercancel(e);
    if (!p || p.moved) return;
    const line = ray(e.clientX, e.clientY);
    const a = shore.pick(line, e.shiftKey);
    if (a) {
      sheet.open(a);
      return;
    }
    const hit = line.intersectPlane(ground, new T.Vector3());
    if (hit && hit.z > 0.2 && hit.z < 7) {
      destination = hit;
      destination.z = clamp(hit.z, 0.62, 3.5);
      destination.x = clamp(
        hit.x,
        camera.position.x - 12,
        camera.position.x + 12,
      );
    } else sheet.help();
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onwheel = (e) => {
    if (e.ctrlKey || e.metaKey) return;
    selected = null;
    camera.position.x += clamp((e.deltaY + e.deltaX) * 0.003, -0.6, 0.6);
    destination = null;
    e.preventDefault();
  };
  addEventListener("keydown", (e) => {
    if (
      sheet.active() ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.target === $("help")
    )
      return;
    const k = e.key.toLowerCase();
    hint.hidden = true;
    if (k === "h" || k === "?") sheet.help();
    if (k === "[" || k === "]") stepAlongFence(k === "[" ? -1 : 1);
    if (k === "enter") {
      e.preventDefault();
      sheet.open(selected || nearest(false));
    }
    if (k === "n") sheet.open(nearest(true, selected));
    if (/^[0-5]$/.test(k)) weatherMode.selectedIndex = Number(k);
    if (
      [
        "w",
        "s",
        "a",
        "d",
        "arrowup",
        "arrowdown",
        "arrowleft",
        "arrowright",
        "q",
        "e",
      ].includes(k)
    ) {
      e.preventDefault();
      selected = null;
      keys.add(k);
      destination = null;
    }
  });
  addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
  addEventListener("blur", () => keys.clear());
  let previousView;
  function frame(now) {
    const dt = Math.min(0.1, (now - previous) * 0.001);
    previous = now;
    if (!still.checked) {
      time += dt;
      season += dt;
    }
    const p = camera.position;
    if (!sheet.active()) {
      const held = (k) => (keys.has(k) ? 1 : 0);
      yaw += dt * (held("e") - held("q"));
      const forward = held("w") - held("s"),
        right = held("d") - held("a");
      const dx =
        forward * Math.sin(yaw) +
        right * Math.cos(yaw) +
        held("arrowright") -
        held("arrowleft");
      const dz =
        -forward * Math.cos(yaw) +
        right * Math.sin(yaw) +
        held("arrowdown") -
        held("arrowup");
      const speed = 1.62 * dt;
      if (destination) {
        const dir = destination.clone().sub(p);
        dir.y = 0;
        if (dir.length() <= speed) destination = null;
        else p.addScaledVector(dir.normalize(), speed);
      }
      p.x = clamp(p.x + dx * speed, -5999940, 5999940);
      p.z = clamp(p.z + dz * speed, 0.62, 3.5);
      if (!still.checked && (dx || dz || destination)) walk += speed;
      p.y = 1.63 + (still.checked ? 0 : 0.014 * Math.sin(walk * 6.7));
    }
    camera.rotation.set(pitch, -yaw, 0, "YXZ");
    const section = segmentAt(p.x);
    shore.move(section);
    if (lastSection === undefined || Math.abs(section - lastSection) > 3) {
      sync();
      lastSection = section;
    }
    // Keep the keyboard and pointer active without redrawing still frames.
    const view = [
      p.x,
      p.z,
      pitch,
      yaw,
      innerWidth,
      innerHeight,
      weatherMode.selectedIndex,
    ].join(",");
    if (still.checked && !dirty && previousView === view) {
      requestAnimationFrame(frame);
      return;
    }
    dirty = false;
    previousView = view;
    weather.update(
      time,
      weatherMode.selectedIndex
        ? weatherTimes[weatherMode.selectedIndex]
        : season,
    );
    renderer.render(scene, camera);
    if (!shown) {
      $("loading").style.opacity = "0";
      canvas.dataset.ready = "true";
      shown = true;
    }
    requestAnimationFrame(frame);
  }
  setInterval(() => {
    if (!document.hidden) sync();
  }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) sync();
  });
  requestAnimationFrame(frame);
}
start().catch((error) => {
  console.error(error);
  $("loading").hidden = true;
  notify(
    "풍경을 열 수 없습니다. WebGL 2와 네트워크를 확인한 뒤 새로고침해 주세요.",
    60000,
  );
});

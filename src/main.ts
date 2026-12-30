import * as T from "three";
import { CameraMotion } from "./camera-motion.ts";
import { displayBudget, pixelRatio } from "./display-budget.ts";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { makeWeather } from "./weather.ts";
import { makeShore } from "./shore.ts";
import { sharedRibbons } from "./shared.ts";
import { makeMarker } from "./marker.ts";
import { makeSheet } from "./sheet.ts";
import { closestFree, segmentAt, key } from "./slots.ts";

import { $ } from "./dom.ts";
import type { Anchor } from "./slots.ts";
import type { Ribbon } from "./shared.ts";

import type { TrialObserver } from "./trial.ts";
export async function start(signal: AbortSignal, observer?: TrialObserver) {
  const trial = observer
    ? (await import("./trial.ts")).createTrial(observer)
    : undefined;
  signal.throwIfAborted();
  if (trial)
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden)
          trial.fail(
            "화면이 가려져 측정을 중단했습니다. 이 창을 열어 둔 채 다시 측정해 주세요.",
          );
      },
      { signal },
    );
  const listen = <K extends keyof WindowEventMap>(
    event: K,
    handler: (e: WindowEventMap[K]) => void,
  ) => window.addEventListener(event, handler, { signal });
  const canvas = $("place"),
    hint = $("pointer"),
    messages = trial?.messages ?? new Map<string, Ribbon>();
  const clamp = T.MathUtils.clamp;
  let timeout: number;
  // Walking clears the selection before the live region's timeout expires.
  // Track the source independently so a privacy decision clears both views.
  let announced: string | undefined;
  function notify(text: string, ms = 3200, source?: string) {
    clearTimeout(timeout);
    announced = source;
    $("status").textContent = text;
    if (text) timeout = window.setTimeout(() => notify(""), ms);
  }

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(60, 1, 0.035, 750);
  camera.position.set(trial?.x ?? 0.34, 1.63, 1.44);
  const compact = navigator.maxTouchPoints > 0 || innerWidth < 700;
  const budget = displayBudget(
    compact,
    navigator.hardwareConcurrency,
    (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
  );
  let level = budget.level;
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: !compact,
    powerPreference: "high-performance",
  });
  renderer.shadowMap.enabled = true;
  // Use a single depth tap on small devices. Keep the choice stable to avoid
  // recompiling every material at an adaptive resolution transition.
  renderer.shadowMap.type = level === 2 ? T.BasicShadowMap : T.PCFShadowMap;
  function size() {
    canvas.dataset.level = String(level);
    renderer.setPixelRatio(
      pixelRatio(
        level,
        budget.pressure,
        innerWidth,
        innerHeight,
        devicePixelRatio,
      ),
    );
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.fov = clamp(83 - 16 * camera.aspect, 53, 79);
    camera.updateProjectionMatrix();
  }
  size();
  listen("resize", size);
  const loader = new GLTFLoader();
  async function model(name: string) {
    const path = "/" + name + ".glb";
    if (process.env.NODE_ENV === "development")
      return (await loader.loadAsync(path)).scene;
    const response = await fetch(path + ".bin", { signal });
    if (!response.ok || !response.body) throw new Error(path);
    const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
    return (
      await loader.parseAsync(await new Response(stream).arrayBuffer(), "/")
    ).scene;
  }
  // Use model download time for the first read. A slow shader compilation
  // should not consume the network timeout of an already completed response.
  let initialShore: ReturnType<typeof makeShore> | undefined;
  let nextFrame = 0;
  const schedule = () => {
    if (!signal.aborted) nextFrame = requestAnimationFrame(frame);
  };
  signal.addEventListener(
    "abort",
    () => {
      cancelAnimationFrame(nextFrame);
      window.clearTimeout(timeout);
      scene.traverse((mesh) => {
        if (!(mesh instanceof T.Mesh || mesh instanceof T.Points)) return;
        mesh.geometry.dispose();
        for (const material of Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material]) {
          for (const value of Object.values(material))
            if (value instanceof T.Texture) value.dispose();
          material.dispose();
        }
        mesh.customDepthMaterial?.dispose();
      });
      initialShore?.dispose();
      renderer.dispose();
      canvas.style.removeProperty("visibility");
      delete canvas.dataset.ready;
      delete canvas.dataset.marker;
    },
    { once: true },
  );
  let updateReading = () => {};
  let dirty = true,
    poseReady = false;
  const shared = trial
    ? {
        move: () => {},
        loaded: new Set<number>(),
        resume: () => {},
        register: () => false,
        reload: async () => {},
      }
    : sharedRibbons({
        signal,
        messages,
        auto: true,
        active: () => !document.hidden,
        refresh() {
          initialShore?.refresh();
          updateReading();
          dirty = true;
        },
        failed() {
          if (!$("sheet").open)
            notify(
              "리본을 불러오지 못했습니다. 잠시 후 다시 연결합니다.",
              4800,
            );
        },
      });
  // Clear stale WebGL output as well as the open reading sheet on a
  // background transition. A hidden document may not get another RAF.
  let awaitingFrame = false;
  if (!trial) {
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) {
          if (announced) notify("");
          canvas.style.visibility = "hidden";
          awaitingFrame = true;
        }
        dirty = true;
        shared.resume();
      },
      { signal },
    );
    listen("online", shared.resume);
  }
  shared.move(segmentAt(camera.position.x));
  const [coast, air] = await Promise.all(["coast", "air"].map(model));
  const pen = new FontFace("Pen", "url(/pen.woff2)");
  try {
    await pen.load();
    signal.throwIfAborted();
    document.fonts.add(pen);
    signal.addEventListener("abort", () => document.fonts.delete(pen), {
      once: true,
    });
  } catch {
    console.warn("손글씨 글꼴이 없어 기본 글꼴을 씁니다.");
  }
  signal.throwIfAborted();
  const weather = await makeWeather(scene, air, camera, compact, level);
  if (signal.aborted) {
    weather.dispose();
    return;
  }
  signal.addEventListener("abort", () => weather.dispose(), { once: true });
  const shore = (initialShore = makeShore(
    scene,
    coast,
    air,
    weather.u,
    messages,
    compact,
    () => {
      poseReady = true;
    },
    level,
  ));
  const marker = makeMarker(
    scene,
    () => {
      dirty = true;
      canvas.dataset.marker = "ready";
    },
    signal,
  );
  const cursor = new T.Vector2();
  const raycast = new T.Raycaster();
  const motion = new CameraMotion(camera.aspect < 0.9 ? 0.79 : 0.915);
  let walk = 0,
    previous = 0,
    time = 0,
    season = 0;
  function nearest(
    add: boolean,
    relative?: Anchor | null,
    writtenOnly = false,
  ) {
    const x =
      relative?.x ??
      camera.position.x + Math.sin(motion.yaw) * camera.position.z;
    if (add) return closestFree(shore.spots(), messages, x, 1.22);
    const d = (a: Anchor) => Math.hypot(a.x - x, a.y - 1.19);
    return ribbons(writtenOnly).sort((a, b) => d(a) - d(b))[0];
  }
  function ribbons(writtenOnly: boolean) {
    return shore
      .spots()
      .filter((a) => (!writtenOnly && a.tied) || messages.has(key(a)));
  }
  let selected: Anchor | null | undefined;
  function stepAlongFence(direction: number, writtenOnly = false) {
    const list = ribbons(writtenOnly).sort((a, b) => a.x - b.x || a.y - b.y);
    if (!list.length) {
      const text = shared.loaded.has(segmentAt(camera.position.x))
        ? "가까운 리본에는 아직 글이 없습니다."
        : "이곳의 글을 확인하고 있습니다. 잠시 후 다시 선택해 주세요.";
      if (sheet.active()) $("error").textContent = text;
      else notify(text);
      return;
    }
    const index = list.findIndex((a) => selected && key(a) === key(selected));
    if (index >= 0)
      selected = list[(index + direction + list.length) % list.length];
    else selected = nearest(false, null, writtenOnly);
    if (!selected) return;
    camera.position.x = selected.x;
    camera.position.z = 1.25;
    focus(selected);
    if (writtenOnly) sheet.open(selected);
    else {
      const id = key(selected);
      const entry = messages.get(id);
      if (entry?.hidden) notify("이 리본은 비공개입니다.");
      else if (entry)
        notify(
          entry.ink ? "손글씨 리본 · Enter로 읽기" : entry.message,
          3200,
          id,
        );
      else notify("빈 하늘색 리본 · Enter로 글 남기기");
    }
  }
  $("written").onclick = () => stepAlongFence(1, true);
  function focus(a: Anchor) {
    motion.stop();
    fenceView = null;
    motion.yaw = Math.atan2(a.x - camera.position.x, camera.position.z);
    motion.pitch = -Math.atan2(
      1.83 - a.y,
      Math.hypot(a.x - camera.position.x, camera.position.z),
    );
  }
  const sheet = trial
    ? { active: () => false, help: () => {}, open: () => {}, refresh: () => {} }
    : makeSheet({
        signal,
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
        reload: shared.reload,
        register: shared.register,
        loaded: shared.loaded,
        notify,
      });
  updateReading = () => {
    sheet.refresh();
    if (
      announced &&
      (!messages.has(announced) || messages.get(announced)?.hidden)
    )
      notify("");
  };
  $("sheet").addEventListener(
    "close",
    () => {
      motion.stop();
    },
    { signal },
  );
  const still = $("still");
  still.checked = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const weatherMode = $("weather");
  if (trial) {
    still.checked = false;
    weatherMode.selectedIndex = trial.mode;
  }
  function ray(x: number, y: number) {
    raycast.setFromCamera(
      cursor.set((2 * x) / innerWidth - 1, 1 - (2 * y) / innerHeight),
      camera,
    );
    return raycast.ray;
  }
  const ground = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const contacts = new Map<
    number,
    {
      x: number;
      y: number;
      moved: boolean;
      panel: boolean;
      tie?: Anchor | null;
    }
  >();
  let hold: number,
    lastHover = 0,
    shown = false;
  // The nearest edge of the stone base is at z=3.727. All walking paths
  // already stop at z=3.5, so no separate physics body is needed.
  let fenceView: { yaw: number; pitch: number; position: T.Vector3 } | null =
    null;
  function stopWalking() {
    clearTimeout(hold);
    contacts.clear();
    motion.stop();
    selected = null;
    hint.hidden = true;
    if (sheet.active()) $("sheet").close();
  }
  function faceMarker() {
    if (canvas.dataset.marker === "failed") return readMarker();
    stopWalking();
    if (!fenceView) {
      const facingFence = Math.cos(motion.yaw) > 0;
      fenceView = {
        position: camera.position.clone(),
        yaw: facingFence ? motion.yaw : 0,
        pitch: facingFence ? motion.pitch : -0.225,
      };
    }
    camera.position.set(0.1, 1.63, 2.05);
    const d = marker.target.clone().sub(camera.position);
    motion.yaw = Math.atan2(d.x, -d.z);
    motion.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
    camera.rotation.set(motion.pitch, -motion.yaw, 0, "YXZ");
    camera.updateMatrixWorld();
    notify("안내판을 누르거나 Enter로 크게 읽으세요.");
  }
  function faceFence() {
    stopWalking();
    if (fenceView) {
      camera.position.copy(fenceView.position);
      motion.yaw = fenceView.yaw;
      motion.pitch = fenceView.pitch;
      fenceView = null;
    } else {
      motion.yaw = camera.aspect < 0.9 ? 0.79 : 0.915;
      motion.pitch = -0.225;
      camera.position.z = 1.44;
    }
    camera.rotation.set(motion.pitch, -motion.yaw, 0, "YXZ");
    camera.updateMatrixWorld();
    notify("");
  }
  function readMarker() {
    stopWalking();
    notify("");
    marker.open(faceFence);
  }
  marker.ready.then((loaded) => {
    if (loaded || signal.aborted) return;
    canvas.dataset.marker = "failed";
    if (fenceView && !sheet.active() && !marker.active()) readMarker();
  });
  $("marker-find").onclick = faceMarker;
  $("marker-back").onclick = faceFence;
  canvas.onpointerdown = (e) => {
    if (trial) return;
    selected = null;
    canvas.setPointerCapture(e.pointerId);
    // Capture the actual fold under the fingertip before the next gust.
    const line = ray(e.clientX, e.clientY);
    const panel = marker.hit(line);
    contacts.set(e.pointerId, {
      x: e.clientX,
      y: e.clientY,
      moved: false,
      panel,
      tie: panel ? null : shore.pick(line, e.shiftKey),
    });
    if (contacts.size > 1) for (const p of contacts.values()) p.moved = true;
    clearTimeout(hold);
    hint.hidden = true;
    motion.destination = null;
    if (contacts.size === 1)
      hold = window.setTimeout(() => {
        contacts.clear();
        sheet.help();
      }, 720);
  };
  canvas.onpointermove = (e) => {
    if (trial) return;
    const { clientX: x, clientY: y } = e;
    const p = contacts.get(e.pointerId);
    if (p) {
      const dx = x - p.x,
        dy = y - p.y;
      if (!p.moved && Math.hypot(dx, dy) < 5) return;
      clearTimeout(hold);
      if (contacts.size === 1) {
        motion.look((-dx * 2.1) / innerHeight, (dy * 1.7) / innerHeight);
      } else {
        motion.pan(-dx * 0.007, -dy * 0.005);
      }
      Object.assign(p, { moved: true, x, y });
      return;
    }
    if (e.pointerType !== "mouse" || performance.now() - lastHover < 55) return;
    lastHover = performance.now();
    const line = ray(x, y);
    const a = marker.hit(line) ? "marker" : shore.pick(line);
    canvas.style.cursor = a ? "pointer" : "grab";
    hint.hidden = !a;
    if (a) {
      hint.textContent =
        a === "marker"
          ? "안내판 크게 읽기"
          : messages.has(key(a))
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
    canvas.onpointercancel?.(e);
    if (!p || p.moved || sheet.active() || marker.active()) return;
    if (p.panel) return readMarker();
    const line = ray(e.clientX, e.clientY);
    const a = p.tie;
    if (a) {
      sheet.open(a);
      return;
    }
    const hit = line.intersectPlane(ground, new T.Vector3());
    if (hit && hit.z > 0.2 && hit.z < 7) {
      motion.destination = hit;
      motion.destination.z = clamp(hit.z, 0.62, 3.5);
      motion.destination.x = clamp(
        hit.x,
        camera.position.x - 12,
        camera.position.x + 12,
      );
    } else sheet.help();
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onwheel = (e) => {
    if (trial) return;
    if (e.ctrlKey || e.metaKey) return;
    selected = null;
    hint.hidden = true;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
    const dx = clamp((e.deltaY + e.deltaX) * unit * 0.003, -0.6, 0.6);
    // Preserve the direct horizontal trackpad path. A notched vertical
    // wheel otherwise jumps several ribbon widths on a single event.
    if (!e.deltaY || still.checked) camera.position.x += dx;
    else motion.pan(dx, 0);
    motion.destination = null;
    e.preventDefault();
  };
  listen("keydown", (e) => {
    if (trial) return;
    if (
      sheet.active() ||
      marker.active() ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      (e.target instanceof Element && e.target.closest("[data-mesh-account]")) ||
      e.target === $("help")
    )
      return;
    const k = e.key.toLowerCase();
    hint.hidden = true;
    if (k === "m" || e.code === "KeyM") {
      e.preventDefault();
      if (!e.repeat) {
        if (
          Math.cos(motion.yaw) < 0 &&
          (fenceView || marker.hit(ray(innerWidth / 2, innerHeight / 2)))
        )
          faceFence();
        else faceMarker();
      }
      return;
    }
    if (k === "h" || k === "?") sheet.help();
    if (k === "[" || k === "]" || k === "{" || k === "}") {
      e.preventDefault();
      if (!e.repeat || !e.shiftKey)
        stepAlongFence(
          k === "[" || k === "{" ? -1 : 1,
          e.shiftKey || k === "{" || k === "}",
        );
    }
    if (k === "enter") {
      e.preventDefault();
      if (
        marker.hit(ray(innerWidth / 2, innerHeight / 2)) ||
        (Math.cos(motion.yaw) < 0 && fenceView && !canvas.dataset.marker)
      )
        return readMarker();
      sheet.open(selected || nearest(false));
    }
    if (k === "n") sheet.open(nearest(true, selected));
    if (/^[0-7]$/.test(k)) weatherMode.selectedIndex = Number(k);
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
      motion.keys.add(k);
      motion.destination = null;
    }
  });
  listen("keyup", (e) => motion.keys.delete(e.key.toLowerCase()));
  listen("blur", () => {
    clearTimeout(hold);
    contacts.clear();
    hint.hidden = true;
    motion.stop();
  });
  let previousView: string | undefined;
  function balance(dt: number) {
    if (!compact || still.checked || !shown || !budget.update(dt)) return;
    if (level !== budget.level) {
      level = budget.level;
      weather.setBudget(level);
      shore.setBudget(level);
    }
    size();
    dirty = true;
  }
  function frame(now: number) {
    if (signal.aborted) return;
    const dt = previous ? Math.min(0.1, (now - previous) * 0.001) : 0;
    previous = now;
    // Invalidate the frame behind an open sheet on a moderation decision.
    // Do not advance the visitor or the simulation during this one redraw.
    const modal = shown && (marker.active() || sheet.active());
    if (document.hidden || (modal && !dirty)) {
      schedule();
      return;
    }
    if (!modal) balance(dt);
    if (!modal && !still.checked) {
      time += dt;
      season += dt;
    }
    const p = camera.position;
    if (trial) {
      walk += Math.abs(p.x - trial.x);
      p.x = trial.x;
      p.y = 1.63 + 0.014 * Math.sin(walk * 6.7);
    } else if (!sheet.active() && !marker.active()) {
      motion.advance(p, dt, still.checked);
    }
    camera.rotation.set(motion.pitch, -motion.yaw, 0, "YXZ");
    const section = segmentAt(p.x);
    if (shore.move(section)) dirty = true;
    shared.move(section);
    // Keep the keyboard and pointer active without redrawing still frames.
    const view = still.checked
      ? [
          p.x,
          p.z,
          motion.pitch,
          motion.yaw,
          innerWidth,
          innerHeight,
          weatherMode.selectedIndex,
        ].join(",")
      : undefined;
    if (still.checked && !poseReady && !dirty && previousView === view) {
      schedule();
      return;
    }
    if (dirty || (still.checked && (poseReady || view !== previousView)))
      weather.invalidate();
    dirty = poseReady = false;
    previousView = view;
    if (trial) weatherMode.selectedIndex = trial.mode;
    weather.update(
      time,
      season,
      trial?.gust ?? 0,
      weatherMode.selectedIndex,
      still.checked,
    );
    if (!shore.animate(p.x, camera)) {
      schedule();
      return;
    }
    renderer.render(scene, camera);
    if (awaitingFrame) {
      canvas.style.removeProperty("visibility");
      awaitingFrame = false;
    }
    trial?.rendered(
      now,
      weather.u.wind.value,
      level,
      budget.pressure,
      canvas.width,
      canvas.height,
      shore.occupied(),
      weather.u.night.value,
      weather.u.snow.value,
      weather.u.rain.value,
    );
    if (!shown) {
      $("loading").style.opacity = "0";
      canvas.dataset.ready = "true";
      shown = true;
    }
    schedule();
  }
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(hold);
      canvas.onpointerdown =
        canvas.onpointermove =
        canvas.onpointerup =
        canvas.onpointercancel =
        canvas.onpointerleave =
          null;
      canvas.oncontextmenu = canvas.onwheel = null;
      $("marker-find").onclick =
        $("marker-back").onclick =
        $("written").onclick =
          null;
    },
    { once: true },
  );
  schedule();
}

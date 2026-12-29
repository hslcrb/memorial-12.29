// Runs only on the in-memory test server used by sky-cycle.ts.

import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { makeWeather } from "../src/weather.ts";
import { cycle } from "../src/season.ts";
const scene = new T.Scene();
const camera = new T.PerspectiveCamera(
  58,
  innerWidth / innerHeight,
  0.035,
  750,
);
camera.position.set(0, 1.63, 1.44);
const renderer = new T.WebGLRenderer({ antialias: false });
renderer.setSize(innerWidth, innerHeight);
document.body.append(renderer.domElement);
const response = await fetch("/air.glb.bin");
const bytes = await new Response(
  response.body!.pipeThrough(new DecompressionStream("gzip")),
).arrayBuffer();
const air = (await new GLTFLoader().parseAsync(bytes, "/")).scene;
const weather = await makeWeather(scene, air, camera, true, 2);
const { u } = weather;
let frame = -1,
  min = 2,
  max = 0,
  peak = 0,
  bursts = 0,
  active = false;
const trails = scene.getObjectByName("Meteors")!;
const marks = scene.getObjectByName("Winter sky")!;
function sample(t: number, tilt: number) {
  while (frame < Math.round(t * 36)) {
    const second = ++frame / 36;
    weather.update(second, second);
    if (trails.visible && !active) bursts++;
    active = trails.visible;
    if (frame < 84 * 36) {
      min = Math.min(u.swell.value, min);
      max = Math.max(u.swell.value, max);
      peak = Math.max(u.wind.value, peak);
    }
  }
  camera.rotation.set(tilt, -0.72, 0, "YXZ");
  renderer.render(scene, camera);
  return {
    t: frame / 36,
    night: u.night.value,
    snow: u.snow.value,
    dawn: u.dawn.value,
    wind: u.wind.value,
    swell: u.swell.value,
    meteors: active,
    bursts,
    stars: marks.visible,
    min,
    max,
    peak,
    cycle,
    draws: renderer.info.render.calls,
    points: renderer.info.render.points,
    error: renderer.getContext().getError(),
  };
}

declare global {
  interface Window {
    sample: typeof sample;
  }
}
window.sample = sample;

import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { makeWeather } from "../src/weather.ts";
import { makeShore } from "../src/shore.ts";
import { trialFixture } from "../src/trial.ts";
import { segmentAt } from "../src/slots.ts";
const loader = new GLTFLoader();
async function model(name: string) {
  const response = await fetch("/" + name + ".glb.bin");
  const stream = response.body!.pipeThrough(new DecompressionStream("gzip"));
  return (
    await loader.parseAsync(await new Response(stream).arrayBuffer(), "/")
  ).scene;
}
export async function setup() {
  const [air, coast] = await Promise.all([model("air"), model("coast")]);
  const pen = await new FontFace("Pen", "url(/pen.woff2)").load();
  document.fonts.add(pen);
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(
      83 - (16 * 390) / 844,
      390 / 844,
      0.035,
      750,
    );
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: "high-performance",
  });
  renderer.setSize(304, 658, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.BasicShadowMap;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const weather = await makeWeather(scene, air, camera, true, 2);
  // Three also consumes Math.random for object IDs. Set the actual seeds
  // after allocation, for both the old instances and the indexed quads.
  for (const m of scene.children) {
    if (!(m instanceof T.Mesh)) continue;
    const attrs = m.geometry.attributes;
    const seeds = m.name === "precip" ? attrs.position : attrs.seed;
    if (!seeds || (seeds.count !== 7200 && seeds.count !== 28800)) continue;
    let state = 1229;
    const stride = seeds.count / 7200;
    for (let i = 0; i < 7200; i++) {
      for (let c = 0; c < 3; c++) {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0;
        for (let j = 0; j < stride; j++)
          seeds.array[(i * stride + j) * 3 + c] = state / 4294967296;
      }
    }
    seeds.needsUpdate = true;
  }
  console.log("Lighting", scene.environment?.name);
  const { center, messages, count } = trialFixture();
  // Run the identical solver inline to freeze the input for the GPU breakdown.
  const worker = window.Worker;
  Object.defineProperty(window, "Worker", {
    value: undefined,
    configurable: true,
  });
  const shore = makeShore(
    scene,
    coast,
    air,
    weather.u,
    messages,
    true,
    () => {},
    2,
  );
  Object.defineProperty(window, "Worker", {
    value: worker,
    configurable: true,
  });
  const sun = scene.children.find(
    (m) => m instanceof T.DirectionalLight,
  ) as T.DirectionalLight;
  const nodes: { o: T.Mesh | T.Points; group: string; visible: boolean }[] = [];
  const pixels = new Uint8Array(304 * 658 * 4);
  let t = 0;
  function pose(mode: number, offset = 0, pitch = -0.225, yaw = -0.79) {
    camera.position.set(center + offset, 1.63, 1.44);
    camera.rotation.set(pitch, yaw, 0, "YXZ");
    shore.move(segmentAt(camera.position.x));
    const at = performance.now();
    for (let i = 0; i < 12; i++) {
      t += 1 / 18;
      weather.update(t, t, mode === 5 ? 0.35 : 0, mode, true);
      shore.animate(camera.position.x, camera);
    }
    nodes.length = 0;
    scene.traverseVisible((o) => {
      if (!(o instanceof T.Mesh || o instanceof T.Points)) return;
      const group =
        o.name ||
        (o instanceof T.InstancedMesh
          ? "far"
          : o.geometry.attributes.peg
            ? "ribbons"
            : o instanceof T.Points
              ? "stars"
              : o.geometry.attributes.seed
                ? "precip"
                : "other");
      nodes.push({ o, group, visible: o.visible });
    });
    return {
      center,
      count,
      renderer: gl.getParameter(
        gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ??
          gl.RENDERER,
      ),
      cpuMs: (performance.now() - at) / 12,
      groups: [...new Set(nodes.map((r) => r.group))],
    };
  }
  function draw(pass: string, save = false) {
    for (const n of nodes)
      n.o.visible =
        n.visible &&
        (pass === "scissor" ||
        pass === "all" ||
        pass === "shadow" ||
        pass === "none"
          ? pass !== "none"
          : pass.startsWith("-")
            ? !pass.slice(1).split(",").includes(n.group)
            : pass.split(",").includes(n.group));
    sun.shadow.needsUpdate = pass === "shadow";
    renderer.setScissor(0, 0, 1, 1);
    renderer.setScissorTest(pass === "scissor");
    const start = performance.now();
    renderer.render(scene, camera);
    const queued = performance.now();
    gl.readPixels(0, 0, 304, 658, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const stop = performance.now();
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost())
      throw Error("WebGL readback failed");
    for (const n of nodes) n.o.visible = n.visible;
    let image = "";
    if (save) image = canvas.toDataURL("image/png");
    return {
      pass,
      ms: stop - start,
      submit: queued - start,
      calls: renderer.info.render.calls,
      tris: renderer.info.render.triangles,
      image,
    };
  }
  return { pose, draw };
}

import * as T from "three";
import { anchors, closestFree, key, SKY } from "./slots.js";

const windCode = `
uniform float clockTime,wind;
float gust(float x){return sin(clockTime*2.75-x*2.1)+.47*sin(clockTime*4.7+x*4.1);}
`;

function flutter(material, u, cloth) {
  material.customProgramCacheKey = () => (cloth ? "satin" : "reeds");
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader =
      windCode +
      (cloth ? "varying vec2 weave;\n" : "attribute float _bend;\n") +
      shader.vertexShader;
    const offset = cloth
      ? `
      weave=uv;
      float w=max(0.,-position.y-.055);
      float phase=baseX-1.32*w;
      transformed.x+=wind*w*(.23+.127*gust(phase));
      transformed.z+=wind*w*(.145+.092*sin(3.4*clockTime-baseX*2.45-w*8.));
      transformed.y+=w*w*wind*(.141+.045*gust(phase));`
      : `
      transformed.x+=wind*_bend*_bend*(.092+.05*gust(baseX));
      transformed.z+=wind*.035*_bend*sin(2.3*clockTime+position.z*3.-baseX);`;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `
      #include <begin_vertex>
      float baseX=modelMatrix[3].x;
      #ifdef USE_INSTANCING
        baseX+=instanceMatrix[3].x;
      #endif
      ` +
        (cloth ? "" : "baseX+=position.x;") +
        offset,
    );
    if (cloth) {
      shader.fragmentShader = "varying vec2 weave;\n" + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
        float grazing=pow(1.-abs(dot(normal,normalize(vViewPosition))),2.);
        outgoingLight+=diffuseColor.rgb*(.18+.31*grazing)+.11*grazing*vec3(1.,.86,.64);
        #include <opaque_fragment>
      `,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <color_fragment>",
        `
        #include <color_fragment>
        float edge=min(weave.x,1.-weave.x);
        float hem=1.-smoothstep(.01,.039,edge);
        float grain=.009*sin(weave.x*540.)+.011*sin(weave.y*3750.);
        diffuseColor.rgb*=1.05+grain+.24*hem+.07*sin(weave.x*6.28);
        if(weave.y>.09) diffuseColor.rgb*=.72+.28*smoothstep(.09,.22,weave.y);
      `,
      );
    }
  };
  return material;
}

function inscription({ color, message }) {
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 768;
  const ctx = canvas.getContext("2d");
  ctx.scale(0.5, 0.5);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 192, 1536);
  const c = new T.Color(color);
  ctx.fillStyle =
    c.r * 0.21 + c.g * 0.72 + c.b * 0.07 > 0.21 ? "#182e43" : "#fffaf2";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const chars = [...message];
  const columns = Math.ceil(chars.length / 29);
  const rows = Math.ceil(chars.length / columns);
  const size = Math.min(
    115,
    Math.floor(153 / columns),
    Math.floor(1190 / rows),
  );
  ctx.font = "600 " + size + 'px "Noto Serif CJK KR",serif';
  chars.forEach((ch, i) =>
    ctx.fillText(
      ch,
      96 + (columns - 1 - 2 * Math.floor(i / rows)) * 0.57 * size,
      257 + (i % rows) * size * 1.03,
    ),
  );
  const map = new T.CanvasTexture(canvas);
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
function setPose(obj, a) {
  obj.position.set(a.x, a.y, 0.009);
  obj.rotation.set(a.seed * 0.14, a.twist * 0.89, a.twist * 0.48);
  obj.scale.set(0.86 + a.seed * 0.29, a.length, 0.94);
  obj.updateMatrix();
}

export function makeShore(scene, coast, air, u, messages) {
  // Models are centred at zero, so translating the parent cannot accumulate drift.
  const tiles = new Map();
  // Below the full-resolution strip, carry the sand and the fence to the haze.
  const base = new T.Mesh(
    new T.BoxGeometry(430, 0.2, 155),
    new T.MeshBasicMaterial({ color: 0xb69973 }),
  );
  base.position.set(0, -0.32, 76);
  const far = new T.Mesh(
    new T.BoxGeometry(154, 1.31, 0.045),
    new T.MeshBasicMaterial({ color: 0x89aabb }),
  );
  const other = far.clone();
  scene.add(base, far, other);
  // Use a folded strip for each far-away ribbon, keeping its anchor and motion.
  const distant = new T.PlaneGeometry(0.14, 0.81, 1, 5);
  distant.translate(0.055, -0.41, 0.08);
  const prototype = air.getObjectByName("Ribbon");
  const satin = new T.MeshStandardMaterial({
    roughness: 0.48,
    metalness: 0.03,
    side: T.DoubleSide,
  });
  const skyCloth = flutter(satin.clone(), u, true);

  const depth = flutter(
    new T.MeshDepthMaterial({
      depthPacking: T.RGBADepthPacking,
      side: T.DoubleSide,
    }),
    u,
    true,
  );
  const grassDepth = flutter(
    new T.MeshDepthMaterial({
      depthPacking: T.RGBADepthPacking,
      side: T.DoubleSide,
    }),
    u,
    false,
  );
  coast.children.forEach((m) => {
    if (m.name === "Reeds" || m.name === "Grass") flutter(m.material, u, false);
  });
  const dummy = new T.Object3D();
  let list = [],
    center;
  const local = new T.Matrix4();
  const writing = new Map();
  function refresh() {
    for (const [segment, group] of tiles) {
      const batch = group.getObjectByName("Blank");
      batch.count = 0;
      for (const a of group.userData.anchors) {
        const id = key(a),
          entry = messages.get(id);
        if (!entry && !a.tied) continue;
        setPose(dummy, a);
        if (entry && Math.abs(a.segment - center) <= 1) {
          if (writing.has(id)) continue;
          const mat = flutter(satin.clone(), u, true);
          mat.map = inscription(entry);
          const m = new T.Mesh(prototype.geometry, mat);
          setPose(m, a);
          m.castShadow = m.receiveShadow = true;
          m.customDepthMaterial = depth;
          scene.add(m);
          writing.set(id, m);
        } else {
          local.copy(dummy.matrix);
          local.elements[12] -= segment * 6;
          batch.setMatrixAt(batch.count, local);
          batch.setColorAt(
            batch.count++,
            new T.Color(entry ? entry.color : SKY),
          );
        }
      }
      batch.instanceMatrix.needsUpdate = batch.instanceColor.needsUpdate = true;
      batch.computeBoundingSphere();
    }
    for (const [id, m] of writing) {
      if (Math.abs(Number(id.split(":")[0]) - center) > 1) {
        m.material.map.dispose();
        m.material.dispose();
        scene.remove(m);
        writing.delete(id);
      }
    }
  }

  function move(segment) {
    if (center === segment) return false;
    center = segment;
    base.position.x = 6 * center;
    far.position.set(6 * center + 128, 0.72, -0.025);
    other.position.set(6 * center - 128, 0.72, -0.025);
    for (const [i, g] of tiles)
      if (Math.abs(i - center) > 8) {
        g.getObjectByName("Blank").dispose();
        scene.remove(g);
        tiles.delete(i);
      }
    for (let i = center - 8; i <= center + 8; i++) {
      const near = Math.abs(i - center) <= 2;
      if (!tiles.has(i)) {
        const g = coast.clone();
        g.userData.anchors = anchors(i);
        g.position.x = 6 * i;
        const batch = new T.InstancedMesh(prototype.geometry, skyCloth, 48);
        batch.name = "Blank";
        batch.customDepthMaterial = depth;
        g.add(batch);
        for (const m of g.children) {
          if (["Grass", "Reeds"].includes(m.name))
            m.customDepthMaterial = grassDepth;
        }
        scene.add(g);
        tiles.set(i, g);
      }
      for (const m of tiles.get(i).children) {
        if (m.name === "Blank")
          m.geometry = near ? prototype.geometry : distant;
        m.castShadow = Math.abs(i - center) <= 1 && m.name !== "Ground";
        m.receiveShadow = near;
        if (m.name === "Wire" || m.name === "Grass")
          m.visible = Math.abs(i - center) <= 4;
      }
    }
    list = Array.from(tiles.values())
      .flatMap((g) => g.userData.anchors)
      .filter((a) => Math.abs(a.segment - center) < 3);
    refresh();
    return true;
  }

  // Sample both fluttering tails, matching the surface deformation on the GPU.
  const v = new T.Vector3(),
    w = new T.Vector3(),
    target = new T.Vector3();
  const plane = new T.Plane(new T.Vector3(0, 0, 1), 0);
  function pick(ray, onlyNew = false) {
    let best,
      dist = Infinity;
    const { sin, cos } = Math;
    const time = u.clockTime.value,
      wind = u.wind.value;
    for (const a of list) {
      if (
        onlyNew ||
        (!a.tied && !messages.has(key(a))) ||
        Math.abs(a.x - ray.origin.x) > 7
      )
        continue;
      setPose(dummy, a);
      // The loop lies above the first sample on either moving tail.
      v.set(0, -0.01, 0.024).applyMatrix4(dummy.matrix);
      ray.closestPointToPoint(v, w);
      const along = ray.origin.distanceTo(w);
      const away = v.distanceTo(w);
      if (
        along > 0 &&
        away < 0.054 + along * 0.006 &&
        along + away * 2 < dist
      ) {
        best = a;
        dist = along + away * 2;
      }
      for (const side of [-1, 1])
        for (let j = 0; j <= 15; j++) {
          const t = j / 15;
          const y = t * (side < 0 ? 0.78 : 0.93);
          v.set(
            side * (0.012 + 0.092 * sin(t * 2.3)) + 0.036 * t,
            -0.054 - y,
            0.051 +
              0.045 * sin(t * Math.PI) +
              0.027 * sin(10 * t - 1) * t +
              0.19 * t * t +
              side * 0.019,
          );
          const phase = a.x - 1.32 * y;
          const gust =
            sin(time * 2.75 - phase * 2.1) +
            0.47 * sin(time * 4.7 + phase * 4.1);
          v.x += wind * y * (0.23 + 0.127 * gust);
          v.z +=
            wind * y * (0.145 + 0.092 * sin(3.4 * time - a.x * 2.45 - y * 8));
          v.y += wind * y * y * (0.141 + 0.045 * gust);
          v.applyMatrix4(dummy.matrix);
          ray.closestPointToPoint(v, w);
          const d = ray.origin.distanceTo(w);
          const delta = v.distanceTo(w);
          if (delta < 0.055 + d * 0.005 && d > 0 && d + delta * 2 < dist) {
            best = a;
            dist = d + delta * 2;
          }
        }
    }
    if (best) return best;
    if (
      !ray.intersectPlane(plane, target) ||
      target.distanceTo(ray.origin) > 8 ||
      target.y < 0.02 ||
      target.y > 1.55
    )
      return;
    const free = closestFree(list, messages, target.x, target.y);
    if (free && Math.abs(free.x - target.x) < 2) return free;
  }
  return { refresh, move, pick, spots: () => list };
}

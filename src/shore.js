import * as T from "three";
import { anchors, closestFree, key, SKY } from "./slots.js";

const windCode = `
uniform float clockTime,wind;
float gust(float x){return sin(clockTime*2.75-x*2.1)+.47*sin(clockTime*4.7+x*4.1);}
`;

const variant = (a) => Math.min(3, Math.floor(a.seed * 4));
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
      float w=max(0.,-position.y-.026);
      float phase=baseX-1.62*w;
      transformed.x+=wind*w*(.34+.158*gust(phase));
      transformed.z+=wind*w*(.19+.147*sin(3.4*clockTime-baseX*2.45-w*8.));
      transformed.y+=w*w*wind*(.20+.098*gust(phase));`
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
        float grazing=pow(max(0.,1.-abs(dot(normal,normalize(vViewPosition)))),2.);
        vec3 silkLight=normalize(mat3(viewMatrix)*vec3(.51,.32,-.8));
        vec3 eye=normalize(vViewPosition);
        float sheen=pow(abs(dot(normal,normalize(silkLight+eye))),22.);
        float fringe=abs(dot(normal,eye));
        sheen+=.21*pow(max(0.,sin(fringe*14.+weave.x*4.2)),6.);
        float wrap=pow(max(0.,dot(normal,-silkLight)),3.);
        float occlusion=weave.y>.085?smoothstep(.09,.23,weave.y):.38;
        float thread=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
        outgoingLight*=vec3(.43,.60,.77)*(.55+.45*occlusion);
        outgoingLight+=diffuseColor.rgb*(.52*wrap+.032);
        outgoingLight+=vec3(.95,.95,1.)*(.35*sheen+.065*grazing)*(.78+.44*thread);
        outgoingLight*=.95+.10*thread;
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
        diffuseColor.rgb*=.95+grain+.27*hem+.074*sin(weave.x*6.28);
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
  ctx.save();
  ctx.translate(96, 223);
  ctx.rotate(Math.PI / 2);
  ctx.textBaseline = "middle";
  const chars = [...message];
  const rows = Math.ceil(chars.length / 31);
  const cols = Math.ceil(chars.length / rows);
  ctx.font = '146px "Pen", "Noto Serif CJK KR",serif';
  const widest = Math.max(
    ...Array.from(
      { length: rows },
      (_, i) =>
        ctx.measureText(chars.slice(i * cols, i * cols + cols).join("")).width,
    ),
  );
  const scale = Math.min(1.15 / rows, 1200 / widest);
  ctx.scale(scale, scale);
  for (let i = 0; i < rows; i++)
    ctx.fillText(
      chars.slice(i * cols, i * cols + cols).join(""),
      0,
      (i - (rows - 1) / 2) * 140,
    );
  ctx.restore();
  const map = new T.CanvasTexture(canvas);
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}
function setPose(obj, a) {
  obj.position.set(a.x, a.y, 0.009);
  obj.rotation.set(-0.09 * a.seed, a.twist * 1.45, a.twist * 0.67);
  obj.scale.set(0.93 + a.seed * 0.21, a.length, 0.94);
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
  const distant = new T.PlaneGeometry(0.064, 0.49, 1, 5);
  distant.translate(0.03, -0.25, 0.04);
  const shapes = ["Ribbon", "Ribbon1", "Ribbon2", "Ribbon3"].map(
    (n) => air.getObjectByName(n).geometry,
  );
  const samples = shapes.map((g) => {
    const verts = g.attributes.position,
      uv = g.attributes.uv;
    const list = [];
    for (let i = 0; i < verts.count; i++) {
      const point = new T.Vector3().fromBufferAttribute(verts, i);
      if (point.y < -0.025 && Math.abs(uv.getX(i) - 0.5) < 0.025)
        list.push(point);
    }
    return list;
  });
  const satin = new T.MeshStandardMaterial({
    roughness: 0.39,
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
    for (const map of [
      m.material.map,
      m.material.normalMap,
      m.material.roughnessMap,
    ])
      if (map) map.anisotropy = 8;
    if (m.name === "Reeds" || m.name === "Grass") flutter(m.material, u, false);
  });
  const dummy = new T.Object3D();
  let list = [],
    center;
  const local = new T.Matrix4();
  const writing = new Map();
  function refresh() {
    for (const [segment, group] of tiles) {
      const batches = group.userData.batches;
      for (const batch of batches) batch.count = 0;
      for (const a of group.userData.anchors) {
        const id = key(a),
          entry = messages.get(id);
        if (!entry && !a.tied) continue;
        const batch = batches[variant(a)];
        setPose(dummy, a);
        if (entry && Math.abs(a.segment - center) <= 1) {
          if (writing.has(id)) continue;
          const mat = flutter(satin.clone(), u, true);
          mat.map = inscription(entry);
          const m = new T.Mesh(shapes[variant(a)], mat);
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
      for (const batch of batches) {
        batch.visible = batch.count > 0;
        if (!batch.visible) continue;
        batch.instanceMatrix.needsUpdate =
          batch.instanceColor.needsUpdate = true;
        batch.computeBoundingSphere();
        batch.boundingSphere.radius += 0.4;
      }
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
        g.userData.batches.forEach((b) => b.dispose());
        scene.remove(g);
        tiles.delete(i);
      }
    for (let i = center - 8; i <= center + 8; i++) {
      const near = Math.abs(i - center) <= 2;
      if (!tiles.has(i)) {
        const g = coast.clone();
        g.userData.anchors = anchors(i);
        g.position.x = 6 * i;
        g.userData.batches = shapes.map((geometry, index) => {
          const batch = new T.InstancedMesh(geometry, skyCloth, 96);
          batch.name = "Blank";
          batch.userData.index = index;
          batch.customDepthMaterial = depth;
          g.add(batch);
          return batch;
        });
        for (const m of g.children) {
          if (["Grass", "Reeds"].includes(m.name))
            m.customDepthMaterial = grassDepth;
        }
        scene.add(g);
        tiles.set(i, g);
      }
      for (const m of tiles.get(i).children) {
        if (m.name === "Blank")
          m.geometry =
            Math.abs(i - center) <= 1 ? shapes[m.userData.index] : distant;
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
        Math.abs(a.x - ray.origin.x) > 7 ||
        ray.distanceToPoint(v.set(a.x, a.y, 0.02)) > 0.94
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
        away < 0.025 + along * 0.006 &&
        along + away * 2 < dist
      ) {
        best = a;
        dist = along + away * 2;
      }
      for (const point of samples[variant(a)]) {
        v.copy(point);
        const y = Math.max(0, -v.y - 0.026);
        const phase = a.x - 1.62 * y;
        const gust =
          sin(time * 2.75 - phase * 2.1) + 0.47 * sin(time * 4.7 + phase * 4.1);
        v.x += wind * y * (0.34 + 0.158 * gust);
        v.z += wind * y * (0.19 + 0.147 * sin(3.4 * time - a.x * 2.45 - y * 8));
        v.y += wind * y * y * (0.2 + 0.098 * gust);
        v.applyMatrix4(dummy.matrix);
        ray.closestPointToPoint(v, w);
        const d = ray.origin.distanceTo(w);
        const delta = v.distanceTo(w);
        if (delta < 0.024 + d * 0.005 && d > 0 && d + delta * 2 < dist) {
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

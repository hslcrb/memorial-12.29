import * as T from "three";

// Times in seconds, directions and arc lengths in radians. A brief group
// leaves most of the night uninterrupted, even when the visitor stays still.
const period = 173;
const trails = [
  // start, azimuth, altitude, arc, duration, brightness
  [2, 0.55, 0.45, 0.45, 0.79, 1],
  [2.55, 0.22, 0.51, 0.26, 0.52, 0.69],
  [3.8, 0.73, 0.66, 0.34, 0.59, 0.77],
  [42.7, -0.73, 0.63, 0.4, 0.57, 0.89],
  [81.4, 0.1, 0.53, 0.33, 0.62, 0.84],
  [82.6, 0.39, 0.47, 0.43, 0.73, 0.98],
  [82.85, -0.49, 0.56, 0.4, 0.67, 0.8],
  [84.2, 1.06, 0.35, 0.27, 0.46, 0.75],
  [126.8, -1.1, 0.41, 0.28, 0.53, 0.78],
  [127.6, -0.15, 0.54, 0.38, 0.51, 0.92],
] as const;
const afterglow = 0.42;

function direction(az: number, alt: number) {
  return new T.Vector3(
    Math.sin(az) * Math.cos(alt),
    Math.sin(alt),
    -Math.cos(az) * Math.cos(alt),
  );
}

function paths() {
  // Project each short track away from one radiant on a great circle.
  // Each strip spans the whole trajectory. The moving head is shaded
  // by time, so a dropped frame never leaves a gap in the dying train.
  const radiant = direction(-0.24, 0.73);
  const positions: number[] = [];
  const tracks: number[] = [];
  const indices: number[] = [];
  for (const [start, az, alt, arc, duration, brightness] of trails) {
    const first = direction(az, alt);
    const side = new T.Vector3().crossVectors(radiant, first).normalize();
    const last = first.clone().applyAxisAngle(side, arc);
    const n = positions.length / 3;
    for (const along of [0, 1]) {
      for (const across of [-0.02, 0.02]) {
        const p = along ? last : first;
        p.clone()
          .addScaledVector(side, across)
          .toArray(positions, positions.length);
        tracks.push(start + along * duration, across, along, brightness);
      }
    }
    indices.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
  geo.setAttribute("track", new T.Float32BufferAttribute(tracks, 4));
  geo.setIndex(indices);
  return geo;
}

export function makeMeteors<U extends { night: T.IUniform<number> }>(
  u: U,
  occlusion: string,
) {
  const current = { value: 0 };
  const geometry = paths();
  const material = new T.ShaderMaterial({
    uniforms: { ...u, meteorTime: current },
    transparent: true,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    forceSinglePass: true,
    depthWrite: false,
    vertexShader: `
      attribute vec4 track;
      varying vec4 path;
      varying vec3 direction;
      void main(){
        path=track;
        direction=position;
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position.z=gl_Position.w;
      }`,
    fragmentShader: `
      uniform float meteorTime,night;
      varying vec4 path;
      varying vec3 direction;
      ${occlusion}
      void main(){
        float age=meteorTime-path.x;
        // Filter the fine trail in drawing-buffer pixels on compact screens.
        float px=max(.00087,length(vec2(dFdx(path.y),dFdy(path.y))));
        float across=path.y/px;
        float leading=max(-age,0.)/max(.002,1.5*fwidth(path.x));
        float r=across*across+leading*leading;
        float core=exp(-2.8*r);
        float head=exp(-.43*r-abs(age)*37.);
        float tail=exp(-max(age,0.)*10.)*(1.-smoothstep(.26,.42,age));
        float light=(.84*core+.09*exp(-.4*r)+.43*head)*tail;
        float burn=smoothstep(0.,.23,path.z)*(1.-smoothstep(.71,1.,path.z));
        vec3 tint=mix(vec3(.7,.87,1.),vec3(1.,.68,.46),smoothstep(.03,.3,age));
        float clear=starVisibility(normalize(direction));
        gl_FragColor=vec4(tint,clamp(night*clear*burn*path.w*light,0.,1.));
      }`,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.name = "Meteors";
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  mesh.visible = false;
  function update(elapsedNightSeconds: number) {
    mesh.visible = false;
    if (u.night.value <= 0 || elapsedNightSeconds <= 0) return;
    const t = elapsedNightSeconds % period;
    let first = 0;
    for (let i = 0; i < trails.length; i++) {
      const [start, , , , duration] = trails[i];
      if (t < start) break;
      if (t >= start + duration + afterglow) continue;
      if (!mesh.visible) first = i;
      mesh.visible = true;
      geometry.setDrawRange(6 * first, 6 * (i - first + 1));
    }
    current.value = t;
  }
  return { mesh, update };
}

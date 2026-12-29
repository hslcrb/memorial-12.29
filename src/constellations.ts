import * as T from "three";

const rad = Math.PI / 180;
const north = 35 * rad;

// Right ascension in hours, declination in degrees. +Z is the celestial
// pole. Use this basis for the stars, the Milky Way and shower radiants.
export function equatorial(hours: number, degrees: number) {
  const a = hours * 15 * rad,
    b = degrees * rad;
  return new T.Vector3(
    Math.cos(b) * Math.cos(a),
    Math.cos(b) * Math.sin(a),
    Math.sin(b),
  );
}

// J2000 pole and l=0°, b=0°. Remove the rounding error in the second axis.
export const galacticNorth = equatorial(192.85948 / 15, 27.12825);
export const galacticCenter = equatorial(266.40499 / 15, -28.93617)
  .projectOnPlane(galacticNorth)
  .normalize();
const alongGalaxy = new T.Vector3().crossVectors(galacticNorth, galacticCenter);

// West, up, north. One sidereal hour per ten minutes of animation, starting
// at LST 04:45 on a winter night. Reuse the matrix shared with the sky dome.
export function skyRotation(timeSeconds: number, out = new T.Matrix3()) {
  const lst = (4.75 + (timeSeconds % 14400) / 600) * 15 * rad;
  const s = Math.sin(lst),
    c = Math.cos(lst);
  const n = Math.sin(north),
    u = Math.cos(north);
  return out.set(s, -c, 0, u * c, u * s, n, -n * c, -n * s, u);
}

// Hand-entered, rounded J2000 landmarks. Visual magnitudes of variables
// represent a single typical night. Tints are artistic spectral groups.
const tints = {
  B: [0.7, 0.83, 1],
  A: [0.85, 0.92, 1],
  F: [1, 0.99, 0.94],
  G: [1, 0.9, 0.71],
  K: [1, 0.77, 0.54],
  M: [1, 0.63, 0.43],
} as const;
type Star = readonly [number, number, number, keyof typeof tints];
export const landmarks = {
  // Orion, from the shoulders through the belt and sword to the feet.
  Betelgeuse: [5.9195, 7.407, 0.5, "M"],
  Bellatrix: [5.4189, 6.35, 1.64, "B"],
  Meissa: [5.5856, 9.934, 3.39, "B"],
  Mintaka: [5.5334, -0.299, 2.23, "B"],
  Alnilam: [5.6035, -1.202, 1.69, "B"],
  Alnitak: [5.6793, -1.943, 1.74, "B"],
  ThetaOri: [5.588, -5.39, 4, "A"],
  IotaOri: [5.5905, -5.91, 2.77, "B"],
  Saiph: [5.7959, -9.67, 2.07, "B"],
  Rigel: [5.242, -8.202, 0.13, "B"],
  // Canis Major, Canis Minor, Lepus and the low southern sky.
  Sirius: [6.7525, -16.716, -1.46, "A"],
  Mirzam: [6.3783, -17.956, 1.98, "B"],
  Adhara: [6.9771, -28.972, 1.5, "B"],
  Wezen: [7.1399, -26.393, 1.83, "F"],
  Aludra: [7.4016, -29.3, 2.45, "B"],
  Furud: [6.3386, -30.064, 3.02, "B"],
  Procyon: [7.655, 5.225, 0.34, "F"],
  Gomeisa: [7.4525, 8.289, 2.89, "B"],
  Arneb: [5.5455, -17.823, 2.58, "F"],
  Nihal: [5.4708, -20.759, 2.84, "G"],
  Phact: [5.6608, -34.074, 2.65, "B"],
  Wazn: [5.8493, -35.77, 3.12, "K"],
  Canopus: [6.3992, -52.696, -0.74, "F"],
  Naos: [8.0597, -40.004, 2.25, "B"],
  // The Hyades and Pleiades share a line of sight with Taurus.
  Aldebaran: [4.5987, 16.509, 0.86, "K"],
  Elnath: [5.4382, 28.608, 1.65, "B"],
  Tianguan: [5.6274, 21.142, 3.0, "B"],
  Ain: [4.4769, 19.18, 3.53, "K"],
  PrimaHyadum: [4.3299, 15.627, 3.65, "K"],
  SecundaHyadum: [4.3823, 17.543, 3.76, "G"],
  ThetaTau: [4.4777, 15.871, 3.4, "A"],
  Alcyone: [3.7914, 24.105, 2.87, "B"],
  Atlas: [3.8194, 24.053, 3.62, "B"],
  Electra: [3.7479, 24.113, 3.7, "B"],
  Maia: [3.7638, 24.368, 3.87, "B"],
  Merope: [3.7721, 23.948, 4.18, "B"],
  Taygeta: [3.7535, 24.467, 4.3, "B"],
  Pleione: [3.8198, 24.136, 5.05, "B"],
  // Gemini, Auriga and Perseus.
  Castor: [7.5767, 31.888, 1.58, "A"],
  Pollux: [7.7553, 28.026, 1.14, "K"],
  Alhena: [6.6285, 16.399, 1.93, "A"],
  Mebsuta: [6.7322, 25.131, 2.98, "G"],
  Wasat: [7.3354, 21.982, 3.53, "F"],
  Tejat: [6.3827, 22.514, 2.87, "M"],
  Propus: [6.2479, 22.506, 3.31, "M"],
  Capella: [5.2782, 45.998, 0.08, "G"],
  Menkalinan: [5.9921, 44.947, 1.9, "A"],
  Mahasim: [5.9954, 37.213, 2.62, "A"],
  Hassaleh: [4.9499, 33.166, 2.69, "K"],
  Almaaz: [5.0328, 43.823, 3.03, "F"],
  Mirfak: [3.4054, 49.861, 1.79, "F"],
  Algol: [3.1361, 40.956, 2.12, "B"],
  Atik: [3.9022, 31.884, 2.85, "B"],
  // Western horizon, from the Square of Pegasus to Eridanus.
  Markab: [23.0793, 15.205, 2.49, "B"],
  Scheat: [23.0629, 28.083, 2.42, "M"],
  Algenib: [0.2206, 15.184, 2.84, "B"],
  Alpheratz: [0.1398, 29.091, 2.06, "B"],
  Mirach: [1.1622, 35.621, 2.05, "M"],
  Almach: [2.065, 42.33, 2.1, "K"],
  Hamal: [2.1196, 23.462, 2.0, "K"],
  Sheratan: [1.9107, 20.808, 2.64, "A"],
  Diphda: [0.7265, -17.987, 2.04, "K"],
  Menkar: [3.0379, 4.09, 2.53, "M"],
  Mira: [2.3224, -2.978, 3.5, "M"],
  BatenKaitos: [1.8577, -10.335, 3.73, "K"],
  Cursa: [5.1308, -5.086, 2.79, "A"],
  Zaurak: [3.9672, -13.508, 2.95, "M"],
  Rana: [3.7208, -9.763, 3.54, "K"],
  Azha: [2.9405, -8.898, 3.89, "K"],
  Acamar: [2.971, -40.305, 2.88, "A"],
  // Cassiopeia's W and the seven stars of the Big Dipper.
  Caph: [0.1529, 59.15, 2.28, "F"],
  Schedar: [0.6751, 56.537, 2.23, "K"],
  GammaCas: [0.9451, 60.717, 2.15, "B"],
  Ruchbah: [1.4303, 60.235, 2.68, "A"],
  Segin: [1.9066, 63.67, 3.35, "B"],
  Polaris: [2.5303, 89.264, 1.98, "F"],
  Kochab: [14.8451, 74.156, 2.08, "K"],
  Pherkad: [15.3455, 71.834, 3.0, "A"],
  Dubhe: [11.0621, 61.751, 1.79, "K"],
  Merak: [11.0307, 56.382, 2.37, "A"],
  Phecda: [11.8972, 53.695, 2.44, "A"],
  Megrez: [12.257, 57.033, 3.31, "A"],
  Alioth: [12.9005, 55.96, 1.76, "A"],
  Mizar: [13.3987, 54.925, 2.23, "A"],
  Alkaid: [13.7923, 49.313, 1.86, "B"],
  // Bright stars that rise later during a long walk.
  Regulus: [10.1395, 11.967, 1.36, "B"],
  Algieba: [10.3329, 19.842, 2.08, "K"],
  Denebola: [11.8177, 14.572, 2.14, "A"],
  Alphard: [9.4598, -8.659, 1.98, "K"],
  Arcturus: [14.261, 19.182, -0.05, "K"],
  Spica: [13.4199, -11.161, 0.98, "B"],
  Antares: [16.4901, -26.432, 1.06, "M"],
  Vega: [18.6156, 38.784, 0.03, "A"],
  Deneb: [20.6905, 45.28, 1.25, "A"],
  Altair: [19.8464, 8.868, 0.77, "A"],
  Fomalhaut: [22.9608, -29.622, 1.16, "A"],
} as const satisfies Record<string, Star>;

function starField(compact: boolean) {
  const catalog = Object.values(landmarks);
  const count = compact ? 4096 : 8192;
  const positions = new Float32Array(3 * count);
  const colors = new Uint8ClampedArray(4 * count);
  let index = 0;
  function add(direction: T.Vector3, mag: number, tint: keyof typeof tints) {
    direction.toArray(positions, 3 * index);
    const [r, g, b] = tints[tint];
    const k = 4 * index++;
    colors[k] = r * 255;
    colors[k + 1] = g * 255;
    colors[k + 2] = b * 255;
    colors[k + 3] = (255 * (6.8 - mag)) / 8.3;
  }
  for (const [a, b, mag, tint] of catalog) add(equatorial(a, b), mag, tint);

  // Only the fainter background is synthetic. Every phone gets the same
  // first 4,096 points. Sample solid angle uniformly away from the band.
  let seed = 122912;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const v = new T.Vector3();
  const palette = ["B", "A", "A", "A", "F", "F", "G", "K"] as const;
  while (index < count) {
    const lon = random() * 2 * Math.PI;
    if (random() < 0.36) {
      const lat = (random() + random() + random() - 1.5) * 0.26;
      v.copy(galacticCenter)
        .multiplyScalar(Math.cos(lon) * Math.cos(lat))
        .addScaledVector(alongGalaxy, Math.sin(lon) * Math.cos(lat))
        .addScaledVector(galacticNorth, Math.sin(lat));
    } else {
      const z = 2 * random() - 1,
        r = Math.sqrt(1 - z * z);
      v.set(r * Math.cos(lon), r * Math.sin(lon), z);
    }
    const mag = 3.8 + 2.9 * Math.sqrt(random());
    add(v, mag, palette[Math.floor(random() * palette.length)]);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.BufferAttribute(positions, 3));
  geometry.setAttribute(
    "spark",
    new T.BufferAttribute(new Uint8Array(colors.buffer), 4, true),
  );
  return geometry;
}

type Sky = {
  skyRotation: T.IUniform<T.Matrix3>;
  clockTime: T.IUniform<number>;
  night: T.IUniform<number>;
};

export function makeStars(
  u: Sky,
  compact = false,
  occlusion = "float starVisibility(vec3 ray){return 1.;}",
) {
  const pointScale = { value: 1 };
  const material = new T.ShaderMaterial({
    uniforms: { ...u, pointScale },
    transparent: true,
    blending: T.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    vertexShader: `
      attribute vec4 spark;
      uniform mat3 skyRotation;
      uniform float night,clockTime,pointScale;
      varying vec3 tint;
      varying float widthInRadii, halo;
      ${occlusion}
      void main() {
        vec3 ray=skyRotation*position;
        vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*ray,1.);
        // Only sample clouds for visible directions. Put the points on the
        // far plane, so nearer terrain, ribbon edges and the sea mask them.
        if (ray.y<.002 || clip.w<=0. || max(abs(clip.x),abs(clip.y))>1.10*clip.w) {
          gl_Position=vec4(2.,2.,2.,1.);
          gl_PointSize=1.;
          return;
        }
        gl_Position=clip.xyww;
        float bright=spark.w;
        float radius=(.58+.68*bright)*pointScale;
        halo=.16*smoothstep(.27,.86,bright);
        gl_PointSize=ceil((4.+34.*halo)*radius);
        widthInRadii=gl_PointSize/radius;
        float phase=dot(position,vec3(125.,312.,233.));
        float low=1.-smoothstep(.02,.45,ray.y);
        float scintillation=1.+(.046+.07*low)*sin(clockTime*4.1+phase)
                              *sin(clockTime*7.7+.53*phase);
        float transmission=night*starVisibility(ray)*smoothstep(.002,.12,ray.y);
        tint=spark.rgb*(.19+bright)*scintillation*transmission;
      }
    `,
    fragmentShader: `
      varying vec3 tint;
      varying float widthInRadii, halo;
      void main() {
        vec2 offset=(gl_PointCoord-.5)*widthInRadii;
        float r2=dot(offset,offset);
        gl_FragColor=vec4(tint*(exp(-r2)+halo*exp(-.17*r2)),1.);
      }
    `,
  });
  const stars = new T.Points(starField(compact), material);
  stars.name = "Winter sky";
  stars.frustumCulled = false;
  stars.renderOrder = -2; // after opaque dome, before transparent snow
  stars.onBeforeRender = (renderer) => {
    pointScale.value = Math.max(0.94, renderer.getPixelRatio());
  };
  return stars;
}

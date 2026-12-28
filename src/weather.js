import * as T from "three";

const durations = [190, 85, 140, 92, 73];
export function climateAt(time) {
  time %= durations.reduce((a, b) => a + b);
  let start = 0;
  while (time >= durations[start]) time -= durations[start++];
  const a = Math.max(0, 1 - (durations[start] - time) / 15);
  return { start, end: (start + 1) % 5, mix: a * a * (3 - 2 * a) };
}

// Damped spring under wind load. Substep long frames to keep the update stable.
export function spring({ bend, speed }, load, dt) {
  const steps = Math.max(1, Math.ceil(dt * 120));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    speed += h * (44 * (load - bend) - 8.7 * speed);
    bend += speed * h;
  }
  return { bend, speed };
}

// We develop the sky plates in Blender. Composite in display space, then
// use linear light in the standard materials on the beach.
const skyCode = `
uniform sampler2D evening, blue, cloud;
uniform vec3 mist;
uniform float clearDay,dawn,rain,snow,clockTime,sun;
const float PI=3.14159265;
vec3 atmosphere(vec3 ray) {
  float az=atan(ray.x,-ray.z)-sun;
  float alt=asin(clamp(ray.y,-1.,1.));
  vec2 st=vec2(.602+az/(2.*PI),.5+(alt-.065)/PI);
  vec3 c=texture2D(evening,st).rgb;
  float glow=pow(max(0.,cos(az)),12.)*exp(-abs(alt-.095)*4.);
  c=mix(c*c*1.03,c,vec3(.76,.75,.9));
  c*=mix(vec3(1.02,1.,1.02),vec3(1.29,.95,.79),glow+.45*exp(-abs(alt)*5.));
  c+=glow*vec3(.12,.064,.031);
  c=mix(c,c*vec3(.8,.85,1.04)+vec3(.155,.075,.075)*exp(-abs(alt-.1)*3.),dawn);
  st.y+=.016;
  st.x+=sin(clockTime*.006)*.032;
  if (clearDay>.001) c=mix(c,texture2D(blue,st).rgb*vec3(.74,.97,1.23),clearDay);
  if (rain+snow>.001){
    vec3 grey=texture2D(cloud,st).rgb;
    c=mix(c,grey*vec3(.89,.98,1.06)+snow*.18-rain*.18,rain+snow);
  }
  float inland=smoothstep(-.25,-.018,ray.z);
  float horizon=1.-smoothstep(.009,.13,abs(ray.y));
  return mix(c,mist,inland*horizon);
}
`;
const oceanCode = `
varying vec3 point;
uniform sampler2D noiseField;
float field(vec2 uv) {return texture2D(noiseField,uv).r-.5;}
float ripples(vec2 p){
  vec2 phase=vec2(.011,.037)*clockTime;
  float n=field(p*.059+phase)*.58;
  n+=field(p*.13-phase.yx)*.31;
  n+=field(p*.34+phase*1.73)*.18;
  n+=field(p*.93-phase*.5)*.09;
  return n;
}
void main(){
  vec3 ray=normalize(point-cameraPosition);
  float d=length(point-cameraPosition);
  vec2 p=point.xz;
  float h=ripples(p*vec2(.65,1.));
  float w=ripples(p.yx*vec2(1.4,.54)+19.);
  vec3 normal=normalize(cross(dFdx(point),dFdy(point)));
  if(normal.y<0.) normal=-normal;
  normal=normalize(mix(normal,vec3(0,1,0),smoothstep(20.,85.,d))+vec3(w,.0,h)*(.95+.55*rain));
  vec3 reflection=reflect(ray,normal);
  vec3 spec=atmosphere(normalize(vec3(reflection.x,abs(reflection.y),reflection.z)));
  vec3 body=mix(vec3(.055,.285,.396),vec3(.13,.55,.6),exp(-d*.075));
  body+=.2*h+.26*(point.y+2.7);
  body=mix(body,body*vec3(.67,.74,.83),rain);
  float glint=dot(reflection,normalize(vec3(sin(sun),.10,-cos(sun))));
  vec3 color=mix(body,spec,.18+.51*pow(1.-abs(dot(normal,ray)),5.));
  color+=vec3(1.,.78,.45)*(pow(max(glint,0.),190.)*.52+1.4*pow(max(glint,0.),1800.))*(1.-rain-snow-clearDay);
  float crest=point.y+2.7+.12*h;
  float surf=smoothstep(-10.,-2.,p.y);
  float lace=field(p*.071+clockTime*.012)+w;
  float foam=smoothstep(.19,.3,crest+.085*lace+.14*surf);
  foam+=smoothstep(-5.5,-2.7,p.y+1.7*lace+.55*sin(p.x+clockTime))*smoothstep(-.38,.33,lace);
  color=mix(color,vec3(.88,.93,.93),min(1.,foam)*.82);
  vec3 haze=atmosphere(normalize(vec3(ray.x,.008,ray.z)));
  color=mix(color,haze,.65*smoothstep(22.,182.,d)+.35*smoothstep(175.,350.,d));
  gl_FragColor=vec4(color,1.);
}`;
function makeNoise() {
  // Tileable multi-scale noise. Hardware mips suppress distant glitter.
  const size = 256,
    samples = new Float32Array(size * size);
  for (let n = 16; n <= size; n *= 2) {
    const rand = Float32Array.from(
      { length: n * n },
      () => Math.random() - 0.5,
    );
    const at = (x, y) => rand[(y % n) * n + (x % n)];
    const lerp = T.MathUtils.lerp;
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const a = (i * n) / size,
          b = (j * n) / size,
          x = Math.floor(a),
          y = Math.floor(b);
        samples[j * size + i] +=
          lerp(
            lerp(at(x, y), at(x + 1, y), a - x),
            lerp(at(x, y + 1), at(x + 1, y + 1), a - x),
            b - y,
          ) * Math.pow(16 / n, 0.66);
      }
  }
  const data = Uint8Array.from(samples, (v) =>
    Math.max(0, Math.min(255, (v + 0.5) * 255)),
  );
  const texture = new T.DataTexture(data, size, size, T.RedFormat);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}
function precipitation(scene, u) {
  const g = new T.BufferGeometry(),
    locations = [];
  for (let i = 0; i < 7200; i++)
    locations.push(Math.random(), Math.random(), Math.random());
  g.setAttribute("position", new T.Float32BufferAttribute(locations, 3));
  const drops = new T.Points(
    g,
    new T.ShaderMaterial({
      uniforms: u,
      transparent: true,
      depthWrite: false,
      vertexShader: `
      uniform float clockTime,snow,rain;
      varying float opacity;
      void main(){
        float t=clockTime;
        vec3 fall=vec3(.13*t+snow*.04*sin(t+position.z*61.),-(.12+rain*1.58)*t,.033*t);
        vec3 r=vec3(19.,10.,19.);
        vec3 p=(fract(position+fall-cameraPosition/r)-.5)*r;
        opacity=(1.-smoothstep(5.,9.,length(p)))*(.8*snow+.51*rain);
        gl_Position=projectionMatrix*viewMatrix*vec4(p+cameraPosition,1.);
        gl_PointSize=(snow*3.5+rain*21.)*clamp(5./length(p),.5,1.7);
      }`,
      fragmentShader: `
      uniform float rain;
      varying float opacity;
      void main(){
        vec2 p=gl_PointCoord-.5;
        p.x=(p.x-rain*.24*p.y)*(1.+rain*15.);
        gl_FragColor=vec4(.86,.92,1.,opacity*(1.-smoothstep(.14,.51,length(p))));
      }`,
    }),
  );
  drops.frustumCulled = false;
  scene.add(drops);
  return drops;
}
export async function makeWeather(scene, air, camera) {
  const loader = new T.TextureLoader();
  const u = {};
  for (const name of [
    "clockTime",
    "dawn",
    "clearDay",
    "snow",
    "rain",
    "sun",
    "wind",
  ])
    u[name] = { value: 0 };
  await Promise.all(
    ["evening", "blue", "cloud"].map(async (name) => {
      const tex = await loader.loadAsync("/" + name + ".jpg");
      tex.wrapS = T.RepeatWrapping;
      u[name] = { value: tex };
    }),
  );
  u.noiseField = { value: makeNoise() };
  u.mist = { value: new T.Color() };
  const sky = air.getObjectByName("Sky"),
    ocean = air.getObjectByName("Ocean");
  sky.material = new T.ShaderMaterial({
    uniforms: u,
    side: T.DoubleSide,
    depthWrite: false,
    vertexShader: `varying vec3 dir; void main(){ dir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader:
      skyCode +
      `varying vec3 dir;void main(){gl_FragColor=vec4(atmosphere(normalize(dir)),1.);}`,
  });
  sky.renderOrder = -5;
  ocean.material = new T.ShaderMaterial({
    uniforms: u,
    side: T.DoubleSide,
    vertexShader: `
      uniform float clockTime, rain;
      varying vec3 point;
      void main(){
        vec3 p=(modelMatrix*vec4(position,1.)).xyz;
        float x=p.x,z=p.z,t=clockTime;
        float swell=.12*sin(.38*x+1.21*z-1.92*t)+.064*sin(-.7*x+1.86*z-2.48*t)+.042*sin(1.32*x+2.73*z-3.1*t);
        p.y=-2.7+swell*(1.+rain*.78)*(1.-smoothstep(35.,80.,distance(cameraPosition,p)));
        point=p;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader: skyCode + oceanCode,
  });
  const drops = precipitation(scene, u);
  const sun = new T.DirectionalLight(0xffdeb3, 2.3);
  const fill = new T.HemisphereLight(0xfff6f3, 0xe2c5b2, 1.8);
  scene.add(sky, ocean, sun, sun.target, fill);
  scene.fog = new T.FogExp2(0xffdebf, 0.037);
  const haze = [0xdac9c1, 0xe9d5db, 0xc4e4f6, 0xd7e0e9, 0x81919e].map(
    (c) => new T.Color(c),
  );
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, {
    left: -8,
    right: 8,
    top: 5,
    bottom: -5,
    near: 0.1,
    far: 35,
  });
  sun.shadow.normalBias = 0.009;
  sun.shadow.bias = -0.00022;
  sun.shadow.camera.updateProjectionMatrix();
  let springState = { bend: 0.78, speed: 0 },
    lastTime = 0;
  return {
    u,
    update(time, season) {
      const { start, end, mix } = climateAt(season);
      ["dawn", "clearDay", "snow", "rain"].forEach((name, i) => {
        u[name].value = start === i + 1 ? 1 - mix : end === i + 1 ? mix : 0;
      });
      const storm = u.rain.value,
        snow = u.snow.value;
      u.sun.value = innerWidth / innerHeight < 0.9 ? 0.67 : 0.42;
      u.clockTime.value = time;
      const load =
        0.78 +
        0.18 * Math.sin(0.81 * time) +
        0.07 * Math.sin(1.8 * time) +
        storm * 0.53;
      springState = spring(springState, load, Math.min(0.1, time - lastTime));
      u.wind.value = springState.bend;
      lastTime = time;
      ocean.position.x = camera.position.x;
      sky.position.copy(camera.position);
      drops.visible = storm + snow > 0.001;
      scene.fog.color.copy(haze[start]).lerp(haze[end], mix);
      u.mist.value.copy(scene.fog.color).convertLinearToSRGB();
      scene.fog.density = 0.042 + snow * 0.029 + storm * 0.041;
      sun.position.set(camera.position.x + 6, 6.3, -10);
      sun.target.position.set(camera.position.x, 0, 0);
      sun.intensity = 2.28 + u.clearDay.value * 0.2 - 2.02 * (storm + snow);
      fill.intensity = 1.85 - 0.65 * storm + 0.33 * snow;
    },
  };
}

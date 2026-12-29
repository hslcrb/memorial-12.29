// Browser side of npm run bake:light. Never loaded in the memorial.
import * as T from "three";
import { makeWeather } from "../src/weather.ts";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
export async function bake() {
  const stream = (await fetch("/air.glb.bin")).body!.pipeThrough(
    new DecompressionStream("gzip"),
  );
  const air = (
    await new GLTFLoader().parseAsync(
      await new Response(stream).arrayBuffer(),
      "/",
    )
  ).scene;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera();
  // Tier 1 uses the same compact plate. It always generates the live environment.
  await makeWeather(scene, air, camera, true, 1);
  const renderer = new T.WebGLRenderer();
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const pm = new T.PMREMGenerator(renderer).fromEquirectangular(
    scene.environment!,
  );
  if (pm.width !== 256 || pm.texture.mipmaps?.length !== 6)
    throw Error("The Three PMREM layout changed");
  const values: number[] = [];
  // Three mirrors X for a loaded cubemap. Store that reflection here.
  for (const face of [1, 0, 2, 3, 4, 5]) {
    for (let size = 128, lod = 1; lod <= 5; lod++, size /= 2) {
      renderer.setRenderTarget(pm, face, lod);
      const out = new Float32Array(size * size * 4);
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.FLOAT, out);
      if (gl.getError() !== gl.NO_ERROR) throw Error("Failed to read cubemap");
      for (let y = 0; y < size; y++)
        for (let x = size - 1; x >= 0; x--)
          for (let c = 0; c < 3; c++) {
            values.push(T.DataUtils.toHalfFloat(out[4 * (y * size + x) + c]));
          }
    }
  }
  const m = new T.ShaderMaterial({
    uniforms: { envMap: { value: pm.texture } },
    vertexShader: "void main(){gl_Position=vec4(position.xy,0.,1.);}",
    fragmentShader: `
 uniform samplerCube envMap;
 void main(){
 float y=(gl_FragCoord.y-32.)/32.;
 float a=gl_FragCoord.x*6.2831853/64.;
 float r=sqrt(1.-y*y);
 vec3 n=vec3(r*cos(a),y,r*sin(a));
 gl_FragColor=textureLod(envMap,n,5.);
 }`,
  });
  const rt = new T.WebGLRenderTarget(64, 64, { type: T.FloatType });
  renderer.setRenderTarget(rt);
  renderer.render(new T.Mesh(new T.PlaneGeometry(2, 2), m), camera);
  const data = new Float32Array(4 * 64 * 64);
  renderer.readRenderTargetPixels(rt, 0, 0, 64, 64, data);
  if (gl.getError() !== gl.NO_ERROR)
    throw Error("Failed to read diffuse light");
  return { values, samples: Array.from(data) };
}

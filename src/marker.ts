import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { $ } from "./dom.ts";
import { SKY } from "./slots.ts";
import {
  caption,
  credit,
  dateline,
  lines,
  localizer,
  noPhoto,
  remembrance,
  title,
} from "./marker-copy.ts";

// Apply the memorial's sky blue to the original SVG alpha. Do not modify
// the source image used by the white loading mark or paint over the board.
function tintedRibbon(source: HTMLImageElement) {
  const icon = document.createElement("canvas");
  icon.width = source.naturalWidth;
  icon.height = source.naturalHeight;
  const ctx = icon.getContext("2d");
  if (!ctx) throw new Error("Missing ribbon context");
  ctx.drawImage(source, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = SKY;
  ctx.fillRect(0, 0, icon.width, icon.height);
  return icon;
}

function enamel(photo: HTMLImageElement | null, ribbon: HTMLImageElement) {
  // Only one texture in the world. Zooming uses real DOM type and the source
  // photograph, so a small screen doesn't need a supersampled reading surface.
  const canvas = document.createElement("canvas");
  canvas.width = innerWidth < 640 ? 640 : 960;
  canvas.height = canvas.width * 1.25;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Missing sign context");
  ctx.scale(canvas.width / 960, canvas.width / 960);
  const wash = ctx.createLinearGradient(110, 0, 810, 1200);
  wash.addColorStop(0, "#443d37");
  wash.addColorStop(0.56, "#342e29");
  wash.addColorStop(1, "#403931");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, 960, 1200);
  // Fine brushed enamel. One-time work, never re-rasterised on a frame.
  let seed = 1229;
  const next = () =>
    ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  ctx.fillStyle = "rgba(250,220,184,.036)";
  for (let i = 0; i < 4800; i++)
    ctx.fillRect(next() * 960, next() * 1200, 5 + next() * 110, 0.65);
  const gold = "#d6c3a2",
    warm = "#fffaf0";
  const text = (
    message: string,
    x: number,
    y: number,
    size: number,
    color = warm,
    weight = 400,
  ) => {
    ctx.fillStyle = color;
    ctx.font = weight + " " + size + 'px "Tide Marker",serif';
    ctx.fillText(message, x, y);
  };
  text(dateline, 80, 110, 30, gold);
  text(title, 76, 207, 82, warm, 700);
  const icon = tintedRibbon(ribbon);
  ctx.drawImage(icon, 801, 117, 78, (78 * icon.height) / icon.width);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 2;
  ctx.strokeRect(74, 258, 812, 432);
  if (photo) {
    // The same 800 x 420 region as the reading view. Keep the people and the
    // words on the banner outside the window. No external requests at runtime.
    ctx.drawImage(photo, 480, 295, 800, 420, 80, 264, 800, 420);
    text(caption, 80, 730, 23, gold);
    ctx.textAlign = "right";
    text(credit, 880, 730, 23, gold);
    ctx.textAlign = "left";
  } else {
    text("무안스포츠파크 합동분향소", 100, 465, 36, gold);
    text(noPhoto, 100, 531, 26, gold);
  }
  lines.forEach((line, i) => {
    const y = 820 + i * 57;
    if (!line.startsWith(localizer)) return text(line, 80, y, 40);
    text(localizer, 80, y, 40, warm, 700);
    const offset = ctx.measureText(localizer).width;
    text(line.slice(localizer.length), 80 + offset, y, 40);
  });
  ctx.fillStyle = gold;
  ctx.fillRect(80, 1046, 800, 1.5);
  text(remembrance, 80, 1128, 39, warm, 700);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = 2;
  return map;
}

export function makeMarker(
  scene: T.Scene,
  invalidate: () => void,
  signal?: AbortSignal,
) {
  const dialog = $("memorial-marker");
  let back: (() => void) | undefined;
  const options = { signal };
  $("marker-return").addEventListener(
    "click",
    () => {
      dialog.close();
      back?.();
    },
    options,
  );
  $("marker-close").addEventListener("click", () => dialog.close(), options);
  dialog.addEventListener(
    "close",
    () => {
      if (dialog.open) return;
      back = undefined;
      $("place").focus({ preventScroll: true });
    },
    options,
  );
  dialog.addEventListener(
    "click",
    (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
        dialog.close();
    },
    options,
  );

  // A world position, never attached to the six-metre tiling loop.
  const target = new T.Vector3(0, 1.205, 3.99);
  const picker = new T.Raycaster();
  picker.far = 8;
  const bounds = new T.Box3(
    new T.Vector3(-0.58, -0.13, 3.69),
    new T.Vector3(0.58, 1.88, 4.34),
  );
  let model: T.Group | undefined;
  const photo = $("marker-picture");
  const ribbon = $("loading-ribbon");
  const ready = Promise.all([
    new GLTFLoader().loadAsync("/marker.glb"),
    photo
      .decode()
      .then(() => photo)
      .catch(() => null),
    ribbon.decode(),
    document.fonts.load('400 40px "Tide Marker"').catch(() => null),
    document.fonts.load('700 82px "Tide Marker"').catch(() => null),
  ])
    .then(([gltf, picture]) => {
      if (signal?.aborted) return false;
      $("marker-figure").hidden = !picture;
      model = gltf.scene;
      const face = model.getObjectByName("Inscription");
      if (
        !(face instanceof T.Mesh) ||
        !(face.material instanceof T.MeshStandardMaterial)
      )
        throw new Error("Missing marker enamel");
      const map = enamel(picture, ribbon);
      face.material.map = map;
      face.material.color.setRGB(0.58, 0.58, 0.58);
      face.material.emissiveMap = map;
      face.material.emissive.setRGB(0.39, 0.39, 0.39);
      model.position.z = target.z;
      model.rotation.y = Math.PI;
      model.traverse((part) => {
        if (part instanceof T.Mesh) {
          part.castShadow = part !== face;
          part.receiveShadow = true;
        }
      });
      model.updateMatrixWorld();
      scene.add(model);
      invalidate();
      return true;
    })
    .catch((error) => {
      if (!signal?.aborted)
        console.warn("안내판 모형을 열 수 없습니다.", error);
      return false;
    });

  return {
    ready,
    target,
    active: () => dialog.open,
    hit(ray: T.Ray) {
      if (!model || Math.abs(ray.origin.x) > 9 || !ray.intersectsBox(bounds))
        return false;
      picker.ray.copy(ray);
      return picker.intersectObject(model, true).length > 0;
    },
    open(returnToFence: () => void) {
      if (dialog.open || signal?.aborted) return;
      back = returnToFence;
      dialog.showModal();
      dialog.scrollTop = 0;
    },
  };
}

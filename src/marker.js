import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import "./marker.css";

// Keep the physical inscription and its accessible reading view in sync.
// The official record, photo and rights information are linked below.
const title = "12ㆍ29여객기참사";
const dateline = "2024. 12. 29.  오전 9시 3분    무안국제공항";
const lines = [
  "태국 방콕에서 출발한 제주항공 2216편",
  "여객기가 전남 무안국제공항에 착륙하던 중",
  "활주로를 벗어났습니다. 이 참사로 탑승자",
  "181명 가운데 179명이 목숨을 잃었습니다.",
];
const remembrance = "희생자 한 분 한 분을 기억합니다.";
const caption = "무안스포츠파크 합동분향소 · 2024. 12. 31.";
const source = "무안군";
const license = "공공누리 제1유형";
const credit = "사진 " + source + " · " + license;
const photoPath = "/marker-photo.jpg";
const sources = "/development/sources/#안내판의-사진과-기록";
const emblem =
  "M17 3 C8 3 4 11 9 20 L12.4 25.5 L3 40 L10 45 L17 33 L24 45 L31 40 L21.6 25.5 L25 20 C30 11 26 3 17 3 Z M17 10 C21 10 22 13 19 17 L17 20 L15 17 C12 13 13 10 17 10 Z";

function enamel(photo) {
  // Only one texture in the world. Zooming uses real DOM type and the source
  // photograph, so a small screen doesn't need a supersampled reading surface.
  const canvas = document.createElement("canvas");
  canvas.width = innerWidth < 640 ? 640 : 960;
  canvas.height = canvas.width * 1.25;
  const ctx = canvas.getContext("2d", { alpha: false });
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
  const text = (message, x, y, size, color = warm, weight = 400) => {
    ctx.fillStyle = color;
    ctx.font = weight + " " + size + 'px "Tide Marker",serif';
    ctx.fillText(message, x, y, 800);
  };
  text(dateline, 80, 110, 30, gold);
  text(title, 76, 207, 82, warm, 700);
  ctx.save();
  ctx.translate(807, 103);
  ctx.scale(2.05, 2.05);
  ctx.fillStyle = "#83cdf2";
  ctx.fill(new Path2D(emblem), "evenodd");
  ctx.fillStyle = "#6caed1";
  ctx.fill(new Path2D("M12.4 25.5 L17 20 L21.6 25.5 L17 33 Z"));
  ctx.restore();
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
    text("사진을 불러오지 못했습니다.", 100, 531, 26, gold);
  }
  lines.forEach((line, i) => text(line, 80, 820 + i * 57, 40));
  ctx.fillStyle = gold;
  ctx.fillRect(80, 1046, 800, 1.5);
  text(remembrance, 80, 1128, 39, warm, 700);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.flipY = false;
  map.anisotropy = 2;
  return map;
}

function readingView(back) {
  const dialog = document.createElement("dialog");
  dialog.id = "memorial-marker";
  dialog.setAttribute("aria-labelledby", "marker-heading");
  dialog.innerHTML = `
    <button class="marker-close" autofocus aria-label="안내판 닫기">×</button>
    <div class="marker-date">${dateline}</div>
    <h2 id="marker-heading">${title}</h2>
    <figure>
      <div class="marker-photo"><img src="${photoPath}" width="1280" height="853" alt="합동분향소의 흰 국화와 제단 앞에 놓인 헌화"></div>
      <figcaption>${caption}</figcaption>
    </figure>
    <p>${lines.join(" ")}</p>
    <strong>${remembrance}</strong>
    <footer>
      <span>${credit} · 부분 확대</span>
      <a href="${sources}" target="_blank" rel="noopener noreferrer">기록과 출처 ↗</a>
    </footer>
    <button class="marker-back">철망으로 돌아가기</button>`;
  dialog.querySelector(".marker-back").onclick = () => {
    dialog.close();
    back();
  };
  dialog.querySelector("button").onclick = () => dialog.close();
  dialog.querySelector("img").onerror = () => {
    dialog.querySelector("figure").hidden = true;
  };
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      dialog.close();
  });
  return dialog;
}

export function makeMarker(scene, invalidate) {
  // A world position, never attached to the six-metre tiling loop.
  const target = new T.Vector3(0, 1.205, 3.99);
  const picker = new T.Raycaster();
  picker.far = 8;
  const bounds = new T.Box3(
    new T.Vector3(-0.58, -0.13, 3.69),
    new T.Vector3(0.58, 1.88, 4.34),
  );
  let model, dialog;
  const photo = new Image();
  photo.fetchPriority = "low";
  photo.src = photoPath;
  const ready = Promise.all([
    new GLTFLoader().loadAsync("/marker.glb"),
    photo
      .decode()
      .then(() => photo)
      .catch(() => null),
    document.fonts.load('400 40px "Tide Marker"').catch(() => null),
    document.fonts.load('700 82px "Tide Marker"').catch(() => null),
  ])
    .then(([gltf, picture]) => {
      model = gltf.scene;
      const face = model.getObjectByName("Inscription");
      const map = enamel(picture);
      face.material.map = map;
      face.material.color.setRGB(0.58, 0.58, 0.58);
      face.material.emissiveMap = map;
      face.material.emissive.setRGB(0.39, 0.39, 0.39);
      model.position.z = target.z;
      model.rotation.y = Math.PI;
      model.traverse((part) => {
        if (part.isMesh) {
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
      console.warn("안내판 모형을 열 수 없습니다.", error);
      return false;
    });

  return {
    ready,
    target,
    active: () => !!dialog?.open,
    hit(ray) {
      if (!model || Math.abs(ray.origin.x) > 9 || !ray.intersectsBox(bounds))
        return false;
      picker.ray.copy(ray);
      return picker.intersectObject(model, true).length > 0;
    },
    open(back) {
      if (dialog?.open) return;
      const current = readingView(back);
      dialog = current;
      document.body.append(current);
      current.addEventListener(
        "close",
        () => {
          current.remove();
          if (dialog !== current) return;
          dialog = null;
          document.getElementById("place")?.focus({ preventScroll: true });
        },
        { once: true },
      );
      current.showModal();
    },
  };
}

// The tour runs against a disposable loopback site and never writes a ribbon.
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { preview } from "./preview.ts";

type Trace = {
  paint: { text: string; font: string; width: number; x: number; y: number }[];
  tint: string;
};

const server = await preview();
const url = server.url;
const capture = process.env.CAPTURE;
if (capture) mkdirSync(capture, { recursive: true });
const errors: string[] = [];
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});

async function visit(touch: boolean) {
  const width = touch ? 390 : 1080,
    height = touch ? 844 : 760;
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: "reduce",
  });
  const shot = async (name: string) => {
    if (capture)
      await page.screenshot({
        path: capture + "/" + name + (touch ? "-mobile" : "") + ".jpg",
        quality: 94,
      });
  };
  page.setDefaultTimeout(90000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("request", (req) => {
    if (req.method() === "POST") errors.push(req.url());
  });
  // Check the physical enamel and the HTML reading view independently.
  // Capture only text placed on the sign-sized offscreen canvas.
  await page.addInitScript(() => {
    const record: Trace = { paint: [], tint: "" };
    Object.assign(window, { markerCheck: record });
    const ctx = CanvasRenderingContext2D.prototype;
    const fill = ctx.fillText;
    ctx.fillText = function (text, x, y, maxWidth) {
      if (
        this.canvas.width * 1.25 === this.canvas.height &&
        [640, 960].includes(this.canvas.width)
      ) {
        record.paint.push({
          text,
          x,
          y,
          font: this.font,
          width: this.measureText(text).width,
        });
      }
      if (maxWidth === undefined) fill.call(this, text, x, y);
      else fill.call(this, text, x, y, maxWidth);
    };
    const rect = ctx.fillRect;
    ctx.fillRect = function (x, y, w, h) {
      if (
        this.globalCompositeOperation === "source-in" &&
        w === 780 &&
        h === 848
      )
        record.tint = String(this.fillStyle);
      rect.call(this, x, y, w, h);
    };
  });
  await page.goto(url);
  await page.locator('#place[data-ready][data-marker="ready"]').waitFor();
  const trace = await page.evaluate(
    () => (window as Window & { markerCheck?: Trace }).markerCheck,
  );
  assert.ok(trace);
  const { paint, tint } = trace;
  assert.equal(tint, "#83cdf2");
  const mark = paint.find((v) => v.text === "콘크리트 로컬라이저");
  const suffix = paint.find((v) => v.text.startsWith(" 둔덕과"));
  assert.ok(mark && suffix);
  assert.equal(mark.y, suffix.y);
  assert.ok(Math.abs(mark.x + mark.width - suffix.x) < 1);
  assert.match(mark.font, /^(700|bold) 40px/);
  assert.match(suffix.font, /^(400 |normal )?40px/);
  assert.ok(paint.some((v) => v.text === "사진 무안군"));
  assert.ok(paint.every((v) => !v.text.includes("공공누리")));
  assert.ok(
    paint
      .filter((v) => v.font.includes("40px"))
      .every((v) => v.x + v.width <= 880),
  );
  console.log(width, "sign lettering, ribbon alpha, model and fonts");
  const info = page.locator("#info");
  const board = page.locator("#memorial-marker");
  const press = (key: string) => page.keyboard.press(key);
  if (touch) {
    await page.touchscreen.tap(160, 117);
    await info.getByRole("button", { name: "언덕 앞 안내판" }).tap();
  } else await press("m");
  await info.waitFor({ state: "hidden" });
  await page.locator("#status:empty").waitFor();
  await shot("marker");
  if (touch) await page.touchscreen.tap(width / 2, height / 2);
  else {
    await page.mouse.move(width / 2, height / 2);
    assert.equal(
      await page.locator("#pointer").textContent(),
      "안내판 크게 읽기",
    );
    await page.mouse.click(width / 2, height / 2);
  }
  await board.waitFor();
  await board
    .locator("#marker-picture")
    .evaluate((img: HTMLImageElement) => img.decode());
  assert.equal(
    await board
      .locator("#marker-picture")
      .evaluate((img: HTMLImageElement) => img.naturalWidth),
    1280,
  );
  assert.equal(
    await board.getByRole("heading").textContent(),
    "12ㆍ29여객기참사",
  );
  assert.equal(
    await board.locator("p").textContent(),
    "방콕에서 출발한 제주항공 2216편이 무안국제공항에 착륙한 뒤 활주로를 벗어나 콘크리트 로컬라이저 둔덕과 충돌했습니다. 탑승자 181명 중 179명이 목숨을 잃었습니다.",
  );
  const bold = board.locator("p strong");
  assert.equal(await bold.textContent(), "콘크리트 로컬라이저");
  assert.equal(
    await bold.evaluate((node) => getComputedStyle(node).fontWeight),
    "700",
  );
  assert.equal(
    await bold.evaluate((node) => getComputedStyle(node).fontSize),
    await board
      .locator("p")
      .evaluate((node) => getComputedStyle(node).fontSize),
  );
  assert.equal(await board.locator("footer span").textContent(), "사진 무안군");
  assert.equal(
    await board.locator("footer a").getAttribute("href"),
    "/development/sources/#안내판의-사진과-기록",
  );
  assert.ok(
    await board
      .locator(".marker-emblem")
      .evaluate(
        (node) =>
          getComputedStyle(node).maskImage.includes("ribbon-base.svg") &&
          getComputedStyle(node).backgroundColor === "rgb(131, 205, 242)",
      ),
  );
  assert.ok(
    await board.evaluate((node) => node.clientWidth === node.scrollWidth),
  );
  assert.ok(
    await page.evaluate(
      () =>
        document.fonts.check('400 17px "Tide Marker"') &&
        document.fonts.check('700 26px "Tide Marker"'),
    ),
  );
  await shot("marker-reading");
  if (touch) {
    await board.getByRole("button", { name: "철망으로 돌아가기" }).tap();
  } else {
    // Keys intended for the map must stay inside the reading dialog.
    await press("n");
    await press("m");
    assert.equal(await page.locator("#sheet").isVisible(), false);
    await press("Escape");
    await board.waitFor({ state: "hidden" });
    await press("Enter");
    await board.waitFor();
    await board.getByRole("button", { name: "안내판 닫기" }).click();
    await board.waitFor({ state: "hidden" });
    await press("m");
  }
  await board.waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => document.activeElement?.id), "place");
  await press("h");
  await info.waitFor();
  await press("Escape");
  await info.waitFor({ state: "hidden" });
  await press("Enter");
  await page.locator("#write").waitFor();
  await press("Escape");
  await page.close();
  console.log(width, "marker, attribution, close and return to fence");
}

try {
  await visit(true);
  await visit(false);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}

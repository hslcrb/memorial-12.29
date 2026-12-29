import assert from "node:assert/strict";
import type { Page } from "playwright";
import { CAPACITY } from "../src/slots.ts";
import { trialModes, trialNames, type PhoneReport } from "../src/trial.ts";

// The public route has no measurement endpoint. Read the same aggregate
// JSON link a person can choose to download, without writing to the phone.
export async function readPhoneReport(page: Page) {
  const heading = page.getByRole("heading", {
    name: /측정 결과|측정하지 못했습니다|측정을 멈췄습니다/,
  });
  await heading.waitFor({ timeout: 600000 });
  assert.equal(
    await heading.textContent(),
    "측정 결과",
    await page.locator("main").innerText(),
  );
  const download = page.getByRole("link", { name: /결과 파일 저장하기/ });
  const href = await download.getAttribute("href");
  const prefix = "data:application/json;charset=utf-8,";
  assert.ok(href && href.startsWith(prefix));
  assert.equal(
    await download.getAttribute("download"),
    "memorial-1229-phone.json",
  );
  const payload = decodeURIComponent(href.slice(prefix.length));
  assert.doesNotMatch(
    payload,
    /"(ink|message|segment|agent|token|serial|ip|visitor|id)"/i,
  );
  const file = JSON.parse(payload) as {
    format: string;
    measurement: string;
    runs: (PhoneReport & { weather: string })[];
  };
  assert.equal(file.format, "memorial-1229/phone-2");
  assert.equal(file.measurement, "browser render submissions");
  assert.deepEqual(
    file.runs.map((r) => r.mode),
    trialModes,
  );
  for (const r of file.runs) {
    assert.equal(r.weather, trialNames[r.mode]);
    assert.equal(r.knotsPerMetre, 52);
    assert.equal(r.ties, 3 * CAPACITY);
    assert.ok(r.frames > 0 && r.duration >= 18);
    assert.equal(r.fps, r.frames / r.duration);
    assert.ok(r.p50 > 0 && r.p95 >= r.p50 && r.maxMs >= r.p95);
    assert.ok(r.over50 >= r.over100 && r.over50 <= r.frames);
    assert.ok(r.dense.every((n) => n > 0) && r.denseP95 > 0);
    assert.equal(r.milestonesMs.length, 4);
    assert.ok(r.milestonesMs.every((t, i) => t >= 4500 * (i + 1) - 0.001));
    assert.ok(r.width > 0 && r.height > 0 && r.tiers.length);
    if (r.mode === 5) assert.ok(r.wind >= 1.2);
  }
  return file;
}

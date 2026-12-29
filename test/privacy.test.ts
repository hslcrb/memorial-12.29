import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ShoreView from "../app/ShoreView.tsx";
import { contactWarning } from "../src/protection.ts";
import { reviewHint } from "../worker/protection.ts";

test("연락처와 식별번호에 대한 기기 경고와 서버의 검토 사유가 일치한다", () => {
  for (const s of [
    "전각 ０１０-００００-００００",
    "a @ example.invalid",
    "+82 10 0000 0000",
    "+82 (0)2 000-0000",
    "000000-1000000",
    "02 000 0000",
    "(061) 000-0000",
    "+82-31-000-0000",
    "０７０–００００–００００",
    "0507-0000-0000",
    "010\u200d00000000",
  ]) {
    assert.ok(contactWarning(s));
    assert.equal(reviewHint(s), "privacy");
  }
  for (const s of [
    "2024.12.29. 09시 03분",
    "20241229",
    "무안국제공항 2216편",
    "잊지 않겠습니다",
  ]) {
    assert.ok(!contactWarning(s));
    assert.equal(reviewHint(s), "");
  }
});

test("신고 전에 수집 범위, 심사 대기와 조회·정리 시점을 안내한다", () => {
  const page = renderToStaticMarkup(createElement(ShoreView));
  const form = page.slice(
    page.indexOf('id="make-case"'),
    page.indexOf('id="report-send"'),
  );
  assert.match(form, /위치와 신고 사유만 접수해 암호화/);
  assert.match(form, /자동으로 가려지지 않습니다/);
  assert.match(form, /시간이 걸릴 수 있습니다/);
  assert.match(form, /90일 동안 결과를 조회/);
  assert.match(form, /만료된 기록은 매일 정리/);
});

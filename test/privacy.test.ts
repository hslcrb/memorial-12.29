import { test } from "node:test";
import assert from "node:assert/strict";
import { contactWarning } from "../src/protection.ts";
test("warn locally for likely contact details without flagging the date and place", () => {
  for (const s of [
    "전각 ０１０-００００-００００",
    "a @ example.invalid",
    "+82 10 0000 0000",
    "000000-1000000",
    "02 000 0000",
  ])
    assert.ok(contactWarning(s));
  for (const s of [
    "2024.12.29. 09시 03분",
    "무안국제공항 2216편",
    "잊지 않겠습니다",
  ])
    assert.ok(!contactWarning(s));
});

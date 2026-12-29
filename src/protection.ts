import { $, listeners } from "./dom.ts";
import type { Address } from "./slots.ts";

export const reasons = {
  privacy: "개인정보·서명 노출",
  abuse: "비방·혐오 표현",
  threat: "협박·위협",
  impersonation: "사칭",
  spam: "도배·광고",
  rights: "삭제·처리 정지 등 권리 요청",
  other: "그 밖의 피해",
};
const states = {
  pending: "비공개 접수 완료 · 검토 대기",
  hidden: "비공개 처리",
  visible: "공개 유지 또는 복구",
  erased: "파기 처리",
  appealed: "이의 신청 접수 · 재검토 대기",
};
// Never send the text to a classifier or inspect the pixels of handwriting.
export function contactWarning(text: string) {
  const plain = text.normalize("NFKC").replace(/[\u200b-\u200f\ufeff]/g, "");
  return (
    /[\p{L}\d._%+-]+\s*@\s*[\p{L}\d.-]+\.[\p{L}]{2,}/u.test(plain) ||
    /(?:^|\D)(?:(?:\+?82[\s().-]*)?0?(?:1[016789]|2|[3-6]\d|70)[\s().-]*\d{3,4}[\s.-]*\d{4}|\d{6}[- ]?[1-8]\d{6})(?!\d)/u.test(
      plain,
    )
  );
}

export function protection(signal?: AbortSignal) {
  const on = listeners(signal);
  const panel = $("safety");
  const receipt = $("receipt");
  const status = $("case-state");
  const send = $("report-send"),
    check = $("case-check"),
    appeal = $("appeal");
  let address: Address | undefined,
    generation = 0;
  const valid = (v: string) => /^[a-f0-9]{64}$/.test(v);
  function reset() {
    generation++;
    address = undefined;
    receipt.value = "";
    status.textContent = "";
    $("reason").value = "";
    appeal.hidden = true;
    $("copy-case").hidden = true;
    send.disabled = check.disabled = appeal.disabled = false;
  }
  function open(target?: Address) {
    reset();
    if (target) {
      address = { segment: target.segment, slot: target.slot };
      $("report-location").textContent =
        "철망 " + target.segment + "구간 · " + target.slot + "번 매듭";
    }
    $("make-case").hidden = !target;
    $("lookup").hidden = !!target;
    (target ? $("reason") : receipt).focus({ preventScroll: true });
  }
  on(receipt, "input", () => {
    appeal.hidden = true;
    status.textContent = "";
    $("copy-case").hidden = !valid(receipt.value.trim());
  });
  on($("copy-case"), "click", async () => {
    const n = generation;
    try {
      await navigator.clipboard.writeText(receipt.value.trim());
      if (n === generation) $("copy-case").textContent = "번호 복사됨";
    } catch {
      receipt.select();
    }
  });
  async function request(path: "status" | "appeals" | "reports") {
    if (panel.hidden || send.disabled || signal?.aborted) return;
    const reason = $("reason").value;
    const initial = path === "reports";
    const code = receipt.value.trim();
    if (initial ? !address || !Object.hasOwn(reasons, reason) : !valid(code)) {
      status.textContent = initial
        ? "사유를 선택해 주세요."
        : "접수번호 64자리를 확인해 주세요.";
      return;
    }
    const n = generation;
    appeal.hidden = true;
    send.disabled = check.disabled = appeal.disabled = true;
    receipt.readOnly = true;
    status.textContent = "확인하고 있습니다.";
    try {
      const r = await fetch("/api/" + path, {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          initial ? { ...address, reason } : { receipt: code },
        ),
        signal: AbortSignal.timeout(12000),
      });
      const data = await r.json();
      if (n !== generation || signal?.aborted) return;
      if (!r.ok) {
        status.textContent =
          r.status === 404
            ? initial
              ? "신고할 리본을 확인할 수 없습니다."
              : "접수번호가 없거나 보관 기간이 지났습니다."
            : r.status === 429
              ? "요청이 많습니다. 잠시 후 다시 확인해 주세요."
              : r.status === 409
                ? "이 상태에서는 이의를 신청할 수 없습니다. 처리 결과를 다시 확인해 주세요."
                : "현재 접수 여부를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.";
        return;
      }
      if (initial) {
        if (r.status !== 201 || !valid(data.receipt)) throw Error();
        receipt.value = data.receipt;
        $("copy-case").textContent = "접수번호 복사";
        $("copy-case").hidden = false;
        $("make-case").hidden = true;
        $("lookup").hidden = false;
        status.textContent =
          "비공개로 접수했습니다. 아래 번호를 따로 보관하세요. 창을 닫으면 번호는 사라집니다.";
      } else {
        if (
          !Object.hasOwn(states, data.state) ||
          !Object.hasOwn(reasons, data.reason)
        )
          throw Error();
        status.textContent =
          states[data.state as keyof typeof states] +
          " · " +
          reasons[data.reason as keyof typeof reasons];
        // A completed appeal can have the same outcome as the initial
        // decision. Only the server knows whether a review is still open.
        appeal.hidden =
          data.canAppeal !== true ||
          !["hidden", "visible"].includes(data.state);
      }
    } catch {
      if (generation === n)
        status.textContent =
          "처리 여부를 확인할 수 없습니다. 연결을 확인해 주세요.";
    } finally {
      if (n === generation) {
        send.disabled =
          check.disabled =
          appeal.disabled =
          receipt.readOnly =
            false;
      }
    }
  }
  on(send, "click", () => request("reports"));
  on(check, "click", () => request("status"));
  on(appeal, "click", () => request("appeals"));
  return {
    open,
    reset() {
      reset();
      receipt.readOnly = false;
      $("copy-case").textContent = "접수번호 복사";
    },
  };
}

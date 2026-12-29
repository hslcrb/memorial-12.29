import { makePad, drawInk } from "./hand.js";
import "./hand.css";
import { key, SKY } from "./slots.js";
const $ = (id) => document.getElementById(id);
const colors = [
  [SKY, "하늘색 · 12ㆍ29여객기참사, 아리셀 참사"],
  ["#ac83d3", "보라 · 10ㆍ29이태원참사"],
  ["#ffda46", "노랑 · 4ㆍ16세월호참사"],
  ["#58ac79", "초록 · 7ㆍ15 오송 지하차도 참사"],
  ["#f69449", "주황 · 스텔라데이지호 침몰 참사"],
];
export function makeSheet({
  messages,
  nearest,
  onChange,
  reload,
  loaded,
  notify,
}) {
  const dialog = $("sheet"),
    input = $("text");
  const pad = makePad((message) => ($("error").textContent = message));
  let hand = false;
  let place,
    color,
    busy = false;
  function show(section, title) {
    for (const id of ["info", "write", "read"]) $(id).hidden = id !== section;
    dialog.classList.toggle("has-ink", hand && section !== "info");
    $("title").textContent = title;
    $("error").textContent = "";
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  function choose(hex, name = "직접 고른 색") {
    color = hex;
    dialog.style.setProperty("--ribbon", color);
    $("colorName").textContent = name;
    for (const button of $("choices").children)
      button.setAttribute("aria-pressed", String(button.title === name));
  }
  for (const [hex, name] of colors) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "color";
    chip.title = name;
    chip.setAttribute("aria-label", name);
    chip.style.setProperty("--c", hex);
    chip.onclick = () => choose(hex, name);
    $("choices").append(chip);
  }
  const custom = document.createElement("label");
  custom.className = "custom color";
  custom.title = "직접 고른 색";
  custom.innerHTML =
    '<span aria-hidden="true">+</span><input type="color" value="#cc7088" id="custom" aria-label="색 직접 고르기">';
  $("choices").append(custom);
  $("custom").oninput = () => choose($("custom").value);
  $("custom").onclick = () => choose($("custom").value);
  function mode(useHand, focus = true) {
    hand = useHand;
    $("error").textContent = "";
    input.disabled = hand;
    $("typed").hidden = hand;
    $("pen-pad").hidden = !hand;
    $("mode-hand").setAttribute("aria-pressed", String(hand));
    $("mode-type").setAttribute("aria-pressed", String(!hand));
    dialog.classList.toggle("has-ink", hand);
    if (focus) (hand ? $("paper") : input).focus({ preventScroll: true });
  }
  $("mode-hand").onclick = () => mode(true);
  $("mode-type").onclick = () => mode(false);
  function edit() {
    show("write", place.tied ? "리본에 글 남기기" : "새 리본 달기");
    $("colors").hidden = place.tied;
    $("count").textContent = [...input.value.trim()].length + " / 80";
    mode(hand, !matchMedia("(pointer:coarse)").matches);
  }
  function read({ message, ink }, preview) {
    hand = !!ink;
    show("read", preview ? "한 번 더 읽어 보세요" : "리본에 남긴 글");
    $("word").hidden = hand;
    $("word").textContent = hand ? "손글씨" : message;
    $("ink-view").hidden = !hand;
    if (hand) {
      const canvas = $("written-ink"),
        ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const rgb = [1, 3, 5].map((i) => {
        const v = parseInt(color.slice(i, i + 2), 16) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      const dark = rgb[0] * 0.21 + rgb[1] * 0.72 + rgb[2] * 0.07 > 0.21;
      drawInk(
        ctx,
        ink,
        0,
        0,
        canvas.width,
        canvas.height,
        dark ? "#182e43" : "#fffaf2",
      );
    }
    $("beside").hidden = preview;
    $("confirm").hidden = !preview;
    $("save").textContent = place.tied ? "글 남기기" : "리본 달기";
    $(preview ? "back" : "beside").focus();
  }
  function open(point) {
    if (!point) {
      if (dialog.open)
        $("error").textContent =
          "가까운 자리가 가득 찼습니다. 조금 더 걸어가 주세요.";
      else notify("조금 더 걸어가 빈자리를 찾아 주세요.");
      return;
    }
    if (!loaded.has(point.segment)) {
      const text = "이곳의 글을 확인 중입니다. 잠시 후 다시 선택해 주세요.";
      if (dialog.open) $("error").textContent = text;
      else notify(text);
      return;
    }
    place = point;
    const existing = messages.get(key(place));
    if (existing) {
      choose(existing.color);
      read(existing, false);
    } else {
      hand = false;
      pad.reset();
      input.value = "";
      choose(...colors[0]);
      edit();
    }
  }
  const help = () => {
    choose(SKY);
    show("info", "12ㆍ29여객기참사");
  };
  $("near").onclick = () => open(nearest(false));
  $("new").onclick = $("beside").onclick = () => open(nearest(true, place));
  $("help").onclick = help;
  $("close").onclick = () => dialog.close();
  dialog.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    $("place").focus();
    place = null;
    hand = false;
    input.value = "";
    pad.reset();
  };
  input.oninput = () => {
    const size = [...input.value.trim()].length;
    $("count").textContent = size + " / 80";
    $("error").textContent = size > 80 ? "80자 안으로 줄여 주세요." : "";
  };
  $("write").onsubmit = (e) => {
    e.preventDefault();
    if (hand) {
      const ink = pad.ink();
      if (!ink) {
        $("error").textContent = "손글씨를 남긴 뒤 다시 읽어 주세요.";
        return;
      }
      read({ ink }, true);
      return;
    }
    const text = input.value.trim();
    if (!text || [...text].length > 80) {
      $("error").textContent = "한 줄에 1자부터 80자까지 적어 주세요.";
      return;
    }
    read({ message: text }, true);
  };
  $("back").onclick = edit;
  function pending(value) {
    busy = value;
    for (const id of ["close", "back", "save"]) $(id).disabled = value;
  }
  // Polling updates the shore, never the draft or its confirmation. Only an
  // explicit save may move a draft, and a different slot needs a new review.
  function occupied(written, draft) {
    if (!written) throw new Error("occupied ribbon not yet available");
    const same = hand
      ? written.ink === draft.ink
      : !written.ink && written.message === draft.message;
    if (same && written.color === color) {
      onChange(place);
      dialog.close();
      notify("이 자리에 같은 글이 이미 남아 있습니다.");
      return;
    }
    const free = nearest(true, place);
    if (free) place = free;
    edit();
    $("error").textContent = free
      ? "먼저 글이 남겨진 자리입니다. 적은 글을 옆의 새 리본으로 옮겼습니다. 다시 확인해 주세요."
      : hand
        ? "가까운 자리가 가득 찼습니다. 손글씨가 공개되지 않았습니다."
        : "가까운 자리가 가득 찼습니다. 글을 복사한 뒤 다른 자리를 찾아 주세요.";
  }
  $("save").onclick = async () => {
    if (busy) return;
    const draft = hand ? { ink: pad.ink() } : { message: input.value.trim() };
    const written = messages.get(key(place));
    if (written) return occupied(written, draft);
    pending(true);
    const { segment, slot } = place;
    try {
      const r = await fetch("/api/ribbons", {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segment, slot, color, ...draft }),
        signal: AbortSignal.timeout(12000),
      });
      if (r.status === 409) {
        await reload();
        return occupied(messages.get(key(place)), draft);
      }
      if (r.status === 400 || r.status === 429) {
        edit();
        $("error").textContent =
          r.status === 429
            ? "잠시 쉬었다가 다시 시도해 주세요."
            : hand
              ? "손글씨를 저장하지 못했습니다. 획과 리본을 확인해 주세요."
              : "링크와 보이지 않는 문자를 빼고 한 줄로 적어 주세요.";
        return;
      }
      if (r.status !== 201) throw new Error();
      const { ribbon } = await r.json();
      messages.set(key(place), ribbon);
      onChange(place);
      dialog.close();
      notify("리본에 글을 남겼습니다.");
    } catch {
      $("error").textContent =
        "저장 여부를 확인할 수 없습니다. 연결을 확인하고 같은 자리에서 다시 시도해 주세요.";
    } finally {
      pending(false);
    }
  };
  return { open, help, active: () => dialog.open };
}

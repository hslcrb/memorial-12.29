import { makePad, drawInk } from "./hand.ts";
import { $, listeners } from "./dom.ts";
import { key, SKY, type Anchor } from "./slots.ts";
import type { Ribbon } from "./shared.ts";

type Draft =
  { ink: string; message?: never } | { message: string; ink?: never };
interface SheetOptions {
  messages: Map<string, Ribbon>;
  loaded: ReadonlySet<number>;
  nearest: (add: boolean, relative?: Anchor | null) => Anchor | undefined;
  onChange: (a: Anchor) => void;
  reload: () => Promise<void>;
  notify: (text: string) => void;
  signal?: AbortSignal;
}

export function makeSheet({
  messages,
  nearest,
  onChange,
  reload,
  loaded,
  notify,
  signal,
}: SheetOptions) {
  const on = listeners(signal);
  const dialog = $("sheet"),
    input = $("text");
  const pad = makePad((message) => ($("error").textContent = message), signal);
  let hand = false;
  let place: Anchor | null = null,
    color: string = SKY,
    busy = false;
  function show(section: "info" | "write" | "read", title: string) {
    for (const id of ["info", "write", "read"] as const)
      $(id).hidden = id !== section;
    dialog.classList.toggle("has-ink", hand && section !== "info");
    $("title").textContent = title;
    $("error").textContent = "";
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  function choose(hex: string, name = "직접 고른 색") {
    color = hex;
    dialog.style.setProperty("--ribbon", color);
    $("colorName").textContent = name;
    for (const button of $("choices").children)
      button.setAttribute(
        "aria-pressed",
        String(button.getAttribute("title") === name),
      );
  }
  const buttons = $("choices").querySelectorAll("button");
  for (const button of buttons)
    on(button, "click", () => choose(button.value, button.title));
  const custom = $("custom");
  for (const event of ["input", "click"] as const)
    on(custom, event, () => choose(custom.value));
  function mode(useHand: boolean, focus = true) {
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
  on($("mode-hand"), "click", () => mode(true));
  on($("mode-type"), "click", () => mode(false));
  function edit() {
    if (!place) return;
    show("write", place.tied ? "리본에 글 남기기" : "새 리본 달기");
    $("colors").hidden = place.tied;
    $("count").textContent = [...input.value.trim()].length + " / 80";
    mode(hand, !matchMedia("(pointer:coarse)").matches);
  }
  function read({ message, ink }: Draft | Ribbon, preview: boolean) {
    if (!place) return;
    hand = !!ink;
    show("read", preview ? "한 번 더 읽어 보세요" : "리본에 남긴 글");
    $("word").hidden = hand;
    $("word").textContent = message ?? "손글씨";
    $("ink-view").hidden = !hand;
    if (ink) {
      const canvas = $("written-ink"),
        ctx = canvas.getContext("2d");
      if (!ctx) {
        $("error").textContent = "손글씨를 표시하지 못했습니다.";
        $("confirm").hidden = true;
        $("beside").hidden = preview;
        return;
      }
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
  function open(point?: Anchor | null) {
    if (signal?.aborted || busy) return;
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
      choose(SKY, buttons[0].title);
      edit();
    }
  }
  const help = () => {
    if (signal?.aborted || busy) return;
    choose(SKY);
    show("info", "12ㆍ29여객기참사");
  };
  on($("near"), "click", () => open(nearest(false)));
  for (const id of ["new", "beside"] as const)
    on($(id), "click", () => open(nearest(true, place)));
  on($("help"), "click", help);
  on($("close"), "click", () => dialog.close());
  on(dialog, "cancel", (e) => {
    if (busy) e.preventDefault();
  });
  on(dialog, "close", () => {
    if (dialog.open) return;
    $("place").focus();
    place = null;
    hand = false;
    input.value = "";
    pad.reset();
  });
  on(input, "input", () => {
    const size = [...input.value.trim()].length;
    $("count").textContent = size + " / 80";
    $("error").textContent = size > 80 ? "80자 안으로 줄여 주세요." : "";
  });
  on($("write"), "submit", (e) => {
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
  });
  on($("back"), "click", edit);
  function pending(value: boolean) {
    busy = value;
    for (const id of ["close", "back", "save"] as const) $(id).disabled = value;
  }
  // Polling updates the shore, never the draft or its confirmation. Only an
  // explicit save may move a draft, and a different slot needs a new review.
  function occupied(written: Ribbon | undefined, draft: Draft) {
    if (!place || signal?.aborted) return;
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
  on($("save"), "click", async () => {
    if (busy || !place || signal?.aborted) return;
    const draft = hand ? { ink: pad.ink() } : { message: input.value.trim() };
    const written = messages.get(key(place));
    if (written) return occupied(written, draft);
    pending(true);
    const { segment, slot } = place;
    try {
      const timeout = AbortSignal.timeout(12000);
      const r = await fetch("/api/ribbons", {
        method: "POST",
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segment, slot, color, ...draft }),
        signal:
          signal && AbortSignal.any
            ? AbortSignal.any([signal, timeout])
            : timeout,
      });
      if (signal?.aborted) return;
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
      const { ribbon }: { ribbon: Ribbon } = await r.json();
      if (signal?.aborted) return;
      messages.set(key(place), ribbon);
      onChange(place);
      dialog.close();
      notify("리본에 글을 남겼습니다.");
    } catch {
      if (signal?.aborted) return;
      $("error").textContent =
        "저장 여부를 확인할 수 없습니다. 연결을 확인하고 같은 자리에서 다시 시도해 주세요.";
    } finally {
      if (!signal?.aborted) pending(false);
    }
  });
  return { open, help, active: () => dialog.open };
}

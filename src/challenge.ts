import { $ } from "./dom.ts";

interface Turnstile {
  render(container: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
}
let pending: Promise<Turnstile> | undefined;
function load() {
  const api = () => (window as Window & { turnstile?: Turnstile }).turnstile;
  if (api()) return Promise.resolve(api()!);
  if (!pending)
    pending = new Promise<Turnstile>((resolve, reject) => {
      const s = document.createElement("script");
      const failed = () => {
        s.remove();
        pending = undefined;
        reject(Error("확인 도구를 불러오지 못했습니다."));
      };
      const timeout = setTimeout(failed, 12000);
      s.onload = () => {
        clearTimeout(timeout);
        if (api()) resolve(api()!);
        else failed();
      };
      s.onerror = () => {
        clearTimeout(timeout);
        failed();
      };
      s.src =
        "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.referrerPolicy = "no-referrer";
      document.head.append(s);
    });
  return pending;
}
// A successful challenge never submits a ribbon. A new click is required.
export function challenge() {
  const target = $("challenge");
  let clearWidget = () => {};
  let token = "",
    sequence = 0;
  function clear() {
    sequence++;
    clearWidget();
    clearWidget = () => {};
    target.replaceChildren();
    token = "";
    $("save").disabled = false;
  }
  async function show(sitekey: string) {
    clear();
    const id = sequence;
    const retry = () => {
      if (id !== sequence) return;
      token = "";
      $("save").disabled = false;
      $("error").textContent =
        "확인을 완료하지 못했습니다. 초안은 그대로입니다. 다시 시도해 주세요.";
    };
    $("save").disabled = true;
    try {
      const api = await load();
      if (id !== sequence) return;
      const widget = api.render(target, {
        sitekey,
        action: "ribbon",
        language: "ko",
        size: "flexible",
        theme: "light",
        callback: (value: string) => {
          if (id !== sequence) return;
          token = value;
          $("error").textContent =
            "확인했습니다. 공개하려면 저장 버튼을 다시 눌러 주세요.";
          $("save").disabled = false;
        },
        "error-callback": retry,
        "expired-callback": retry,
        "timeout-callback": retry,
      });
      clearWidget = () => api.remove(widget);
    } catch {
      retry();
    }
  }
  return {
    clear,
    show,
    take() {
      const value = token;
      clear();
      return value;
    },
  };
}

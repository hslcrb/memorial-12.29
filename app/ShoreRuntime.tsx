"use client";

import { mountPanel } from "../mesh/panel.js";
import { useEffect } from "react";

export default function ShoreRuntime() {
  useEffect(() => {
    mountPanel("shore");
    const lifetime = new AbortController();
    const { signal } = lifetime;
    // The async import also outlives the discarded mount in React Strict Mode.
    import("../src/main.ts")
      .then(({ start }) => {
        if (!signal.aborted) return start(signal);
      })
      .catch((error: unknown) => {
        if (signal.aborted) return;
        lifetime.abort();
        console.error(error);
        const loading = document.getElementById("loading"),
          status = document.getElementById("status");
        if (loading) loading.hidden = true;
        if (status)
          status.textContent =
            "풍경을 열 수 없습니다. WebGL 2와 네트워크를 확인한 뒤 새로고침해 주세요.";
      });
    return () => lifetime.abort();
  }, []);
  return null;
}

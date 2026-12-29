"use client";

import { useEffect, useRef, useState } from "react";
import type { PhoneReport } from "../../../src/trial.ts";
import ShoreView from "../../ShoreView";

type Screen =
  | { kind: "ready" | "running" | "stopped" }
  | { kind: "failed"; message: string }
  | { kind: "done"; result: PhoneReport };

function Results({ report: r }: { report: PhoneReport }) {
  return (
    <>
      <p className="phone-average">
        평균 <b>{r.fps.toFixed(1)}</b> FPS
      </p>
      <p>
        브라우저가 {r.duration.toFixed(1)}초 동안 총{" "}
        {r.frames.toLocaleString("ko-KR")}프레임을 그리도록 요청했습니다.
      </p>
      <dl>
        <div>
          <dt>프레임 간격 중앙값</dt>
          <dd>{r.p50.toFixed(1)} ms</dd>
        </div>
        <div>
          <dt>프레임 간격 95백분위</dt>
          <dd>{r.p95.toFixed(1)} ms</dd>
        </div>
        <div>
          <dt>50ms를 넘긴 간격</dt>
          <dd>{r.over50}회</dd>
        </div>
      </dl>
      <p className="phone-note">
        프레임 간격이 짧고 일정할수록 부드럽습니다. 95백분위는 전체 간격을 짧은
        순서로 놓았을 때 95% 지점의 값입니다.
      </p>
      <details>
        <summary>측정 환경과 경로</summary>
        <dl>
          <div>
            <dt>해상도</dt>
            <dd>
              {r.width} × {r.height} px
            </dd>
          </div>
          <div>
            <dt>화질 단계</dt>
            <dd>{r.tiers.join(" → ")}</dd>
          </div>
          <div>
            <dt>리본 수</dt>
            <dd>{r.ties}장</dd>
          </div>
          <div>
            <dt>밀집 구간을 그린 횟수</dt>
            <dd>
              갈 때 {r.dense[0]}회 · 올 때 {r.dense[1]}회
            </dd>
          </div>
          <div>
            <dt>최대 바람 반응값</dt>
            <dd>{r.wind.toFixed(2)}</dd>
          </div>
        </dl>
        <p className="phone-note">
          밀집 구간에는 1m 안에 매듭 52개가 있습니다. 바람 반응값은 천의 움직임
          계산에 쓰는 단위 없는 수치입니다.
        </p>
      </details>
    </>
  );
}

export default function PhoneTrial() {
  // An exported Next page can paint before the button has an event handler.
  const [interactive, setInteractive] = useState(false);
  useEffect(() => setInteractive(true), []);
  const [screen, setScreen] = useState<Screen>({ kind: "ready" });
  const heading = useRef<HTMLHeadingElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const end = useRef<() => void>(() => {});

  useEffect(() => {
    if (screen.kind !== "running") {
      if (screen.kind !== "ready") heading.current?.focus();
      return;
    }
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const show = (next: Screen) => {
      if (signal.aborted) return;
      lifetime.abort();
      setScreen(next);
    };
    const fail = (message: string) => show({ kind: "failed", message });
    end.current = () => show({ kind: "stopped" });
    window.addEventListener("pagehide", end.current, { signal });
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") end.current();
      },
      { signal },
    );
    stop.current?.focus();
    import("../../../src/main.ts")
      .then(({ start }) => {
        if (!signal.aborted)
          return start(signal, {
            finish: (result: PhoneReport) => show({ kind: "done", result }),
            fail,
          });
      })
      .catch(() =>
        fail(
          "풍경을 열지 못했습니다. 인터넷 연결과 브라우저의 WebGL 2 지원을 확인해 주세요.",
        ),
      );
    return () => lifetime.abort();
  }, [screen]);

  if (screen.kind === "running")
    return (
      <>
        <div inert>
          <ShoreView />
        </div>
        <div className="sr" role="status">
          측정 중입니다. 왕복을 마치면 결과가 표시됩니다.
        </div>
        <button
          ref={stop}
          className="phone-stop"
          aria-label="측정 중단"
          onClick={() => end.current()}
        >
          중단
        </button>
      </>
    );

  const ready = screen.kind === "ready";
  return (
    <main className="phone-page">
      <div className="phone-content">
        <div className="phone-label">휴대전화 성능 측정</div>
        <h1 ref={heading} tabIndex={-1}>
          {ready
            ? "폭우 속 해안 걷기"
            : screen.kind === "done"
              ? "측정 결과"
              : screen.kind === "failed"
                ? "측정하지 못했습니다"
                : "측정을 멈췄습니다"}
        </h1>
        {ready && (
          <>
            <p>
              리본 576장이 걸린 철망 앞을 자동으로 왕복하며 이 기기에서 화면이
              얼마나 부드럽게 움직이는지 확인합니다.
            </p>
            <p>
              약 18초 동안 이 탭을 열어 두세요. 기기에 따라 시간이 더 걸릴 수
              있습니다.
            </p>
            <noscript>
              측정하려면 브라우저에서 자바스크립트를 켜 주세요.
            </noscript>
          </>
        )}
        {screen.kind === "stopped" && (
          <p>화면을 계속 열어 두고 처음부터 다시 측정할 수 있습니다.</p>
        )}
        {screen.kind === "failed" && <p role="alert">{screen.message}</p>}
        {screen.kind === "done" && <Results report={screen.result} />}
        <p className="phone-note">
          시험용 리본만 사용하며 측정 결과는 이 화면에만 표시됩니다.
        </p>
        <button
          className="phone-start"
          disabled={!interactive}
          onClick={() =>
            ready ? setScreen({ kind: "running" }) : location.reload()
          }
        >
          {ready ? "측정 시작" : "다시 측정하기"}
        </button>
        <nav aria-label="돌아가기">
          <a href="/">해안으로</a>
          <a href="/development/">개발기로</a>
        </nav>
      </div>
    </main>
  );
}

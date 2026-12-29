"use client";

import { useEffect, useRef, useState } from "react";
import {
  trialModes,
  trialNames,
  type PhoneReport,
} from "../../../src/trial.ts";
import ShoreView from "../../ShoreView";

type Screen =
  | { kind: "ready" | "running" | "stopped" }
  | { kind: "failed"; message: string }
  | { kind: "done"; reports: PhoneReport[] };

function Results({ reports }: { reports: PhoneReport[] }) {
  const repeated = reports.length > trialModes.length;
  // Keep the original walking order in the download. Group only the
  // displayed rows so the same weather can be compared without scrolling.
  const runs = reports.map((r, index) => ({
    ...r,
    weather: trialNames[r.mode],
    ...(repeated ? { round: Math.floor(index / trialModes.length) + 1 } : {}),
  }));
  const groups = repeated
    ? trialModes.map((mode) => runs.filter((r) => r.mode === mode))
    : [runs];
  const file = JSON.stringify(
    {
      ...(repeated
        ? { format: "memorial-1229/phone-3", rounds: 3 }
        : { format: "memorial-1229/phone-2" }),
      measurement: "browser render submissions",
      runs,
    },
    null,
    2,
  );
  return (
    <>
      {repeated && (
        <p>
          같은 날씨에서 처음과 마지막에 걸었을 때의 평균 FPS와 프레임 간격을
          비교해 보세요. 회차별 해상도와 화질 단계는 상세 기록에서 볼 수
          있습니다.
        </p>
      )}
      <table className="phone-overview">
        <thead>
          <tr>
            <th scope="col">날씨</th>
            {repeated && <th scope="col">회차</th>}
            <th scope="col">평균 FPS</th>
            <th scope="col">95백분위</th>
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group[0].mode}>
            {group.map((r, i) => (
              <tr key={r.mode + "-" + r.round}>
                {repeated && i === 0 && (
                  <th scope="rowgroup" rowSpan={group.length}>
                    {r.weather}
                  </th>
                )}
                <th scope="row">{repeated ? r.round + "회" : r.weather}</th>
                <td>{r.fps.toFixed(1)}</td>
                <td>{r.p95.toFixed(1)} ms</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <p className="phone-note">
        FPS는 브라우저가 초당 그리기를 요청한 횟수입니다. 간격이 짧고 일정할수록
        부드럽습니다. 95백분위는 간격을 짧은 순서로 놓았을 때 95% 지점의
        값입니다.
      </p>
      {groups.flat().map((r) => (
        <details key={r.mode + "-" + r.round}>
          <summary>
            {r.weather} {repeated && r.round + "회차 "}상세 기록
          </summary>
          <dl>
            <div>
              <dt>왕복 시간</dt>
              <dd>{r.duration.toFixed(1)}초</dd>
            </div>
            <div>
              <dt>측정한 프레임 간격</dt>
              <dd>{r.frames.toLocaleString("ko-KR")}개</dd>
            </div>
            <div>
              <dt>프레임 간격 중앙값</dt>
              <dd>{r.p50.toFixed(1)} ms</dd>
            </div>
            <div>
              <dt>가장 긴 간격</dt>
              <dd>{r.maxMs.toFixed(1)} ms</dd>
            </div>
            <div>
              <dt>50ms 초과 · 100ms 초과</dt>
              <dd>
                {r.over50}회 · {r.over100}회
              </dd>
            </div>
            <div>
              <dt>밀집 구간 95백분위</dt>
              <dd>{r.denseP95.toFixed(1)} ms</dd>
            </div>
            <div>
              <dt>밀집 구간을 그린 횟수</dt>
              <dd>
                갈 때 {r.dense[0]}회 · 올 때 {r.dense[1]}회
              </dd>
            </div>
            <div>
              <dt>리본 수</dt>
              <dd>{r.ties}장</dd>
            </div>
            <div>
              <dt>최대 바람 반응값</dt>
              <dd>{r.wind.toFixed(2)}</dd>
            </div>
            <div>
              <dt>최종 해상도</dt>
              <dd>
                {r.width} × {r.height} px
              </dd>
            </div>
            <div>
              <dt>화질 단계</dt>
              <dd>{r.tiers.join(" → ")}</dd>
            </div>
            <div>
              <dt>장면 준비 시간</dt>
              <dd>{(r.warmMs / 1000).toFixed(2)}초</dd>
            </div>
            <div>
              <dt>준비 중 가장 긴 간격</dt>
              <dd>{r.warmMaxMs.toFixed(1)} ms</dd>
            </div>
          </dl>
          <p className="phone-note">
            밀집 구간에는 1m 안에 매듭 {r.knotsPerMetre}개가 있습니다. 바람
            반응값은 천의 움직임 계산에 쓰는 단위 없는 수치입니다. 준비 시간은
            첫 화면 또는 앞 장면 종료부터 왕복을 시작하기 전까지입니다.
          </p>
        </details>
      ))}
      <a
        className="phone-save"
        download="memorial-1229-phone.json"
        href={"data:application/json;charset=utf-8," + encodeURIComponent(file)}
      >
        결과 파일 저장하기 (JSON)
      </a>
    </>
  );
}

export default function PhoneTrial() {
  // An exported Next page can paint before the button has an event handler.
  const [interactive, setInteractive] = useState(false);
  useEffect(() => setInteractive(true), []);
  const [repeat, setRepeat] = useState(false);
  const [screen, setScreen] = useState<Screen>({ kind: "ready" });
  const heading = useRef<HTMLHeadingElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const stage = useRef<HTMLDivElement>(null);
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
    // A phone can otherwise lock during the second walk. A denied wake
    // lock never prevents a run. Release it as soon as the trial ends.
    navigator.wakeLock
      ?.request("screen")
      .then((lock) => {
        const release = () => void lock.release().catch(() => {});
        if (signal.aborted) release();
        else signal.addEventListener("abort", release, { once: true });
      })
      .catch(() => {});
    import("../../../src/main.ts")
      .then(({ start }) => {
        if (!signal.aborted)
          return start(signal, {
            allWeather: true,
            rounds: repeat ? 3 : 1,
            phase: (mode, running, round) => {
              if (!signal.aborted && stage.current)
                stage.current.textContent = [
                  repeat
                    ? round + " / 3회"
                    : trialModes.indexOf(mode) + 1 + " / " + trialModes.length,
                  trialNames[mode],
                  running ? "걷는 중" : "준비 중",
                ].join(" · ");
            },
            finish: (_, reports) => show({ kind: "done", reports }),
            fail,
          });
      })
      .catch(() =>
        fail(
          "풍경을 열지 못했습니다. 인터넷 연결과 브라우저의 WebGL 2 지원을 확인해 주세요.",
        ),
      );
    return () => lifetime.abort();
  }, [screen, repeat]);

  if (screen.kind === "running")
    return (
      <>
        <div inert>
          <ShoreView />
        </div>
        <div className="phone-stage" ref={stage} role="status">
          해안을 준비하고 있습니다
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
            ? "세 날씨에 같은 길 걷기"
            : screen.kind === "done"
              ? "측정 결과"
              : screen.kind === "failed"
                ? "측정하지 못했습니다"
                : "측정을 멈췄습니다"}
        </h1>
        {ready && (
          <>
            <p>
              별이 뜬 밤, 눈 내리는 밤, 강풍과 폭우 속에서 리본 576장이 걸린
              철망 앞을 차례로 왕복합니다.
            </p>
            <p>
              시작하면 화면이 자동으로 움직입니다. 한 장면에 18초 이상, 세
              날씨를 한 번씩 걸으면 약 1분이 걸립니다. 기기에 따라 더 오래 걸릴
              수 있습니다.
            </p>
            <p>
              화면을 켜고 이 탭을 유지해 주세요. 언제든지 측정을 중단할 수
              있습니다.
            </p>
            <div className="phone-repeat">
              <label>
                <input
                  type="checkbox"
                  id="repeat-walk"
                  aria-describedby="repeat-info"
                  disabled={!interactive}
                  checked={repeat}
                  onChange={(event) => setRepeat(event.currentTarget.checked)}
                />
                3회 연속 걷기
              </label>
              <p id="repeat-info" className="phone-note">
                세 날씨를 세 번 반복해 총 9번 왕복합니다. 약 3분 이상 걸립니다.
              </p>
            </div>
            <noscript>
              측정하려면 브라우저에서 자바스크립트를 켜 주세요.
            </noscript>
          </>
        )}
        {screen.kind === "stopped" && (
          <p>화면을 계속 열어 두고 처음부터 다시 측정할 수 있습니다.</p>
        )}
        {screen.kind === "failed" && <p role="alert">{screen.message}</p>}
        {screen.kind === "done" && <Results reports={screen.reports} />}
        <p className="phone-note">
          시험용 리본만 사용합니다. 측정 결과는 서버에 보내지 않으며 기기에 직접
          저장할 수 있습니다.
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

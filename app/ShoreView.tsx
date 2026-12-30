import { reasons } from "../src/protection.ts";
import { skies } from "../src/season.ts";
import { repository } from "./repository";
import { SKY } from "../src/slots.ts";
import {
  backLabel,
  caption,
  credit,
  dateline,
  lines,
  localizer,
  photoPath,
  remembrance,
  sourceLabel,
  sources,
  title,
} from "../src/marker-copy.ts";

const colors = [
  [SKY, "하늘색 · 12ㆍ29여객기참사, 아리셀 참사"],
  ["#ac83d3", "보라 · 10ㆍ29이태원참사"],
  ["#ffda46", "노랑 · 4ㆍ16세월호참사"],
  ["#58ac79", "초록 · 7ㆍ15 오송 지하차도 참사"],
  ["#f69449", "주황 · 스텔라데이지호 침몰 참사"],
] as const;

function MarkerReading() {
  const [before, after] = lines.join(" ").split(localizer);
  return (
    <dialog id="memorial-marker" aria-labelledby="marker-heading">
      <button
        id="marker-close"
        className="marker-close"
        aria-label="안내판 닫기"
      >
        ×
      </button>
      <div className="marker-date">{dateline}</div>
      <h2 id="marker-heading">
        {title}
        <span className="marker-emblem" aria-hidden="true" />
      </h2>
      <figure id="marker-figure">
        <div className="marker-photo">
          <img
            id="marker-picture"
            src={photoPath}
            width={1280}
            height={853}
            fetchPriority="low"
            alt="합동분향소의 흰 국화와 제단 앞에 놓인 헌화"
          />
        </div>
        <figcaption>{caption}</figcaption>
      </figure>
      <p>
        {before}
        <strong>{localizer}</strong>
        {after}
      </p>
      <strong>{remembrance}</strong>
      <footer>
        <span>{credit}</span>
        <a href={sources} target="_blank" rel="noopener noreferrer">
          {sourceLabel}
        </a>
      </footer>
      <button id="marker-return" className="marker-back">
        {backLabel}
      </button>
    </dialog>
  );
}

export default function ShoreView() {
  return (
    <>
      <main>
        <canvas
          id="place"
          tabIndex={0}
          aria-label="12ㆍ29여객기참사 추모 해안"
          aria-describedby="guide"
        ></canvas>
        <p id="guide" className="sr">
          화면을 끌어서 둘러보고 방향키로 걷습니다. 리본을 눌러 읽거나 쓰고, 빈
          철망을 눌러 리본을 답니다. Enter로 가까운 리본을 선택하고 N으로 새로
          답니다. 여는 대괄호와 닫는 대괄호 키로 앞뒤 리본을 살펴봅니다. Shift와
          대괄호를 함께 누르면 글이 있는 리본만 읽습니다. H로 이용 안내를
          엽니다. M으로 언덕과 철망을 오가고 Enter로 안내판을 읽습니다.
        </p>
        <button id="help" className="sr">
          이용 안내
        </button>
        <button
          type="button"
          data-mesh-account=""
          aria-label="Google 계정으로 로그인"
          title="Google 계정으로 로그인"
        />
        <output id="status" aria-live="polite"></output>
        <div id="pointer" hidden></div>
        <div id="loading" aria-label="풍경을 불러오는 중">
          <img id="loading-ribbon" src="/ribbon-base.svg" alt="" />
        </div>
        <noscript>
          이 해안을 둘러보려면 자바스크립트가 필요합니다.
          <a href="/development/sources/">이름과 리본에 관한 기록</a>
        </noscript>
      </main>
      <dialog id="sheet" aria-labelledby="title">
        <button id="close" aria-label="닫기">
          ×
        </button>
        <div id="swatch" aria-hidden="true"></div>
        <h1 id="title"></h1>
        <div id="info" hidden>
          <p>2024년 12월 29일, 제주항공 2216편의 희생자를 기억합니다.</p>
          <p>
            화면을 끌어 둘러보고 길을 누르거나 방향키로 걸으세요. 두
            손가락으로도 걸을 수 있습니다. M으로 언덕 앞 안내판과 철망을
            오갑니다.
          </p>
          <p>
            이 길은 혼자 걷습니다. 리본에 남긴 글은 누구나 읽을 수 있습니다.
            리본을 눌러 글을 적거나 빈 철망에 새 리본을 매세요.
          </p>
          <div className="actions">
            <button id="written">글 읽기</button>
            <button id="near">가까운 리본</button>
            <button className="ok" id="new">
              새 리본 달기
            </button>
          </div>
          <div className="actions">
            <button id="marker-find" aria-keyshortcuts="M">
              언덕 앞 안내판
            </button>
            <button id="marker-back">철망으로 돌아가기</button>
          </div>
          <details>
            <summary>날씨와 움직임</summary>
            <select aria-label="날씨" id="weather">
              <option>흐르는 시간</option>
              {skies.map((sky) => (
                <option key={sky}>{sky}</option>
              ))}
            </select>
            <label>
              <input type="checkbox" id="still" /> 움직임 줄이기
            </label>
          </details>
          <button id="report-status" className="subtle">
            비공개 신고 확인·이의 신청
          </button>
          <details>
            <summary>다른 공간과 내 편지</summary>
            <p>Google 로그인은 통합 편지함과 롤링페이퍼에만 필요합니다. 추모 글과 리본은 계정에 연결되지 않습니다.</p>
            <button type="button" data-mesh-open="" aria-haspopup="dialog">통합 편지함 열기</button>
          </details>
          <footer className="info-links">
            <a href="/development/sources/">이름과 리본의 기록</a>
            <a
              className="repository"
              href={repository}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub에서 추모 공간 저장소 열기 (새 탭)"
            >
              <span aria-hidden="true" />
              GitHub
            </a>
          </footer>
        </div>
        <form id="write" hidden>
          <fieldset id="colors">
            <legend>리본 색</legend>
            <div id="choices">
              {colors.map(([hex, name]) => (
                <button
                  type="button"
                  key={hex}
                  className="color"
                  title={name}
                  value={hex}
                  aria-label={name}
                  style={{ backgroundColor: hex }}
                />
              ))}
              <label className="custom color" title="직접 고른 색">
                <span aria-hidden="true">+</span>
                <input
                  type="color"
                  defaultValue="#cc7088"
                  id="custom"
                  aria-label="색 직접 고르기"
                />
              </label>
            </div>
            <small id="colorName" aria-live="polite"></small>
          </fieldset>
          <div id="entry-mode" role="group" aria-label="글을 남기는 방법">
            <button
              type="button"
              id="mode-type"
              aria-pressed="true"
              aria-controls="typed"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="2" y="5" width="20" height="14" rx="3" />
                <path d="M6 9h.3m3.7 0h.3m3.7 0h.3m3.7 0h.3M6 12h.3m3.7 0h.3m3.7 0h.3m3.7 0h.3M8 15h8" />
              </svg>
              글자 입력
            </button>
            <button
              type="button"
              id="mode-hand"
              aria-pressed="false"
              aria-controls="pen-pad"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 17l1-4L17 2.8a1.7 1.7 0 0 1 2.4.2l1.1 1.2a1.8 1.8 0 0 1-.2 2.5L8.1 17 4 18Zm11-12 3.3 3.4M4 21c4-1.9 6 1 10-1s4 0 7-1" />
              </svg>
              손글씨
            </button>
          </div>
          <div id="typed">
            <label htmlFor="text" className="sr">
              남길 글
            </label>
            <input
              id="text"
              type="text"
              autoComplete="off"
              required
              placeholder="기억하고 싶은 마음을 적어 주세요"
            />
            <small id="count">0 / 80</small>
          </div>
          <div id="pen-pad" hidden>
            <div className="pen-tools">
              <label className="neat-label">
                <input
                  type="checkbox"
                  id="neat"
                  defaultChecked
                  aria-describedby="neat-note"
                />
                정갈하게
              </label>
              <span id="neat-note" className="sr">
                떨린 획을 부드럽게 다듬습니다. 끄면 원래의 필선으로 보입니다.
              </span>
              <button type="button" id="zoom">
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="10" cy="10" r="7" />
                  <path d="m15 15 6 6M7 10h6" />
                  <path className="plus" d="M10 7v6" />
                </svg>
                <span id="zoom-label">크게 쓰기</span>
              </button>
            </div>
            <div className="pen-window">
              <canvas
                id="paper"
                width="1536"
                height="384"
                tabIndex={0}
                aria-label="손글씨 쓰는 곳"
                aria-describedby="paper-hint"
              ></canvas>
              <span id="paper-hint">손가락이나 펜, 마우스로 써 보세요</span>
            </div>
            <div id="pan" hidden role="group" aria-label="확대한 부분">
              <button id="left" type="button">
                왼쪽
              </button>
              <button id="right" type="button">
                오른쪽
              </button>
            </div>
            <div className="pen-tools">
              <button
                type="button"
                id="undo"
                aria-label="한 획 되돌리기"
                title="되돌리기"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M9 5 3 11l6 6M3 11h12a5.5 5.5 0 0 1 0 11h-2" />
                </svg>
              </button>
              <button
                type="button"
                id="redo"
                aria-label="한 획 다시 실행"
                title="다시 실행"
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m15 5 6 6-6 6m6-6H9a5.5 5.5 0 0 0 0 11h2" />
                </svg>
              </button>
              <small id="pen-count" aria-live="polite"></small>
              <button type="button" id="restart">
                다시 쓰기
              </button>
            </div>
          </div>
          <p>
            누구나 읽을 수 있고, 작성자는 공개 후 고치거나 지울 수 없습니다.
            이름·서명·연락처와 링크는 남기지 말아 주세요.
          </p>
          <button className="ok" id="review">
            다시 읽어보기
          </button>
        </form>
        <div id="read" hidden>
          <blockquote id="word" dir="auto"></blockquote>
          <div id="ink-view" hidden>
            <canvas
              id="written-ink"
              width="1280"
              height="320"
              role="img"
              aria-label="리본에 쓴 손글씨"
            ></canvas>
          </div>
          <div id="confirm">
            <p id="warning">이대로 공개하면 다시 고치거나 지울 수 없습니다.</p>
            <div id="privacy-check" hidden>
              <label>
                <input type="checkbox" id="privacy-ok" /> 연락처나 개인 식별
                정보가 아님을 확인했습니다.
              </label>
            </div>
            <div id="challenge"></div>
            <div className="actions">
              <button id="back" aria-describedby="word warning">
                고쳐 쓰기
              </button>
              <button className="ok" id="save">
                글 남기기
              </button>
            </div>
          </div>
          <button id="beside" aria-describedby="word">
            곁에 리본 달기
          </button>
          <button className="subtle" id="report">
            비공개 신고·권리 요청
          </button>
        </div>
        <div id="safety" hidden>
          <div id="make-case">
            <p id="report-location"></p>
            <p>
              글에 등장한 분도 신고할 수 있습니다. 원문이나 사진 없이 리본
              위치와 신고 사유만 접수해 암호화합니다.
            </p>
            <label htmlFor="reason">신고 사유</label>
            <select id="reason" defaultValue="">
              <option value="" disabled>
                선택해 주세요
              </option>
              {Object.entries(reasons).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <p>
              신고해도 글이 자동으로 가려지지 않습니다. 담당자가 확인하기까지
              시간이 걸릴 수 있습니다. 접수 후 90일 동안 결과를 조회할 수 있으며
              만료된 기록은 매일 정리합니다.
            </p>
            <button id="report-send" className="ok">
              비공개로 접수하기
            </button>
          </div>
          <p id="case-state" role="status"></p>
          <div id="lookup">
            <label htmlFor="receipt">접수번호</label>
            <input
              autoComplete="off"
              autoCapitalize="off"
              spellCheck="false"
              id="receipt"
              maxLength={64}
              placeholder="64자리 접수번호"
            />
            <p>
              번호가 있는 사람은 접수 후 90일 동안 결과를 확인할 수 있습니다.
              다른 사람에게 공개하지 마세요.
            </p>
            <div className="actions">
              <button id="copy-case" hidden>
                접수번호 복사
              </button>
              <button id="case-check" className="ok">
                결과 확인
              </button>
            </div>
            <button id="appeal" hidden>
              이의 신청하기
            </button>
          </div>
          <button className="subtle" id="case-return">
            이용 안내로
          </button>
        </div>
        <p role="alert" id="error"></p>
      </dialog>
      <MarkerReading />
    </>
  );
}

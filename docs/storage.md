# 리본의 위치와 글을 보존하는 방법

누구나 로그인 없이 리본을 읽고 빈자리에 글을 남길 수 있다. 글은 저장과 동시에 공개된다. 작성자도 다시 고치거나 지울 수 없으므로 제출 전에 공개 범위와 문구를 확인하고 개인정보를 쓰지 않도록 안내한다. 화면에는 글을 일반 텍스트로만 표시한다.

## 리본 한 장의 주소

[위치 계산](../src/slots.js)과 [SQLite의 `ribbons` 테이블](../migrations/0001_ribbons.sql)은 다음 네 값을 공유한다. 빈 리본과 아직 천이 없는 자리는 화면에서 계산한다. 데이터베이스에는 글이 들어온 자리만 한 행씩 생긴다.

| 열 | 형식 | 의미 |
| --- | --- | --- |
| `segment` | INTEGER | 6m 구간 번호. −1,000,000부터 1,000,000까지 |
| `slot` | INTEGER | 구간 안의 매듭. 0–31과 48–95는 기존 하늘색 천, 32–47은 새 천을 맬 자리 |
| `color` | TEXT | 여섯 자리 RGB를 소문자 `#rrggbb`로 저장. 기존 천은 `#83cdf2`로 고정 |
| `message` | TEXT | 양 끝 공백을 뺀 한 줄. 유니코드 코드 포인트 기준 1–80자 |

복합 기본 키는 `(segment, slot)`이다. 두 사람이 같은 매듭을 고르면 SQLite가 먼저 기록한 한 건만 남는다. `ribbons_keep_first` 트리거가 같은 키의 삽입을 무시하므로 `INSERT OR REPLACE`도 기존 글을 덮어쓰지 못한다. Worker는 한 번의 삽입에서 바뀐 행 수로 성공과 경합을 구분한다. `UPDATE`와 `DELETE`는 별도 트리거가 중단한다.

## 같은 출처의 HTTP API

[Worker](../worker/index.js)는 `/api/ribbons`를 처리한다. 브라우저가 보내는 `Origin`과 `Sec-Fetch-Site`를 확인하며 교차 출처 접근 권한을 부여하지 않는다. 두 헤더가 없는 일반 HTTP 클라이언트도 접근할 수 있는 공개 API다. 응답은 캐시하지 않는다.

- `GET /api/ribbons?from=-5&to=5`는 양 끝을 포함해 최대 21개 구간을 읽는다. `from`과 `to`를 각각 한 번씩 보낸다. `200` 응답의 `ribbons` 배열은 구간 번호와 자리 번호 순서다. 비어 있으면 `{"ribbons":[]}`를 받는다.
- `POST /api/ribbons`는 UTF-8로 인코딩한 `application/json` 본문을 최대 2,048바이트까지 받는다. 다음은 로컬 시험용 본문이다.

```json
{ "segment": -2, "slot": 32, "color": "#fedcba", "message": "로컬 시험" }
```

성공하면 `201` 응답의 `ribbon`에 저장한 네 값을 돌려준다. 오류는 `{"error":"occupied"}`와 같은 형식이다.

| 상태 | 코드 | 대응 |
| --- | --- | --- |
| 400 | `invalid_range`, `invalid_json`, `invalid_ribbon`, `invalid_message` | 구간, 본문 형식, 위치와 색상, 문구를 각각 확인한다. 빈 글, 보이지 않는 글, 본문 안의 줄바꿈·제어 문자와 일반적인 웹 주소는 받지 않는다. |
| 403, 405 | `forbidden`, `method_not_allowed` | 같은 출처에서 GET 또는 POST로 요청한다. |
| 409 | `occupied` | 작성 중인 문구를 보존하고 해당 구간을 다시 읽는다. 다른 자리에 자동으로 게시하지 않는다. |
| 413, 415 | `too_large`, `unsupported_media_type` | 전송 바이트 수와 콘텐츠 유형을 확인한다. |
| 429 | `rate_limited` | 잠시 기다린 뒤 다시 시도한다. |
| 503 | `unavailable` | 저장 성공으로 표시하지 않는다. 통신이 끊겼다면 같은 자리를 조회해 결과를 먼저 확인한다. |

## 로컬 검증

- Node.js 24에서 `npm run dev`와 빌드 후 `npm run preview`는 [같은 로컬 SQLite 파일](../worker/local.js)인 `.cache/ribbons.sqlite`를 쓴다. `MEMORIAL_DB=:memory: npm run dev`로 실행하면 서버를 종료할 때 시험 글이 사라진다. Vite에서는 운영 저장소에 연결하지 않고 횟수 제한을 생략한다.
- `node --test test/store.test.js test/vite.test.js test/production.test.js`로 SQL 제약, 등록 경합, 실패 응답과 두 Vite 서버의 HTTP 동작을 검사한다. [운영 번들 시험](../test/production.test.js)은 Miniflare에서 임시 저장소와 실제 Workers 런타임을 사용해 등록 제한과 재시작 후 보존까지 검사한다. 운영 확인에는 GET만 쓴다.

## Cloudflare 운영 구성

[운영 진입점](../worker/production.js)은 `/api/ribbons` 요청을 한 개의 SQLite 기반 Durable Object에 보낸다. 이 객체가 [공통 API](../worker/index.js)를 실행한다. 쓰기 직후 같은 자리의 글을 확인할 수 있도록 읽기 캐시는 두지 않는다. 모든 구간의 요청이 한 객체에 모이므로 방문자가 많아지면 요청 지연과 저장 용량을 확인한다.

1. `node scripts/worker.mjs`로 Worker와 SQL을 단일 ES 모듈 `.cache/worker.js`로 묶는다. [빌드 스크립트](../scripts/worker.mjs)는 내장 `cloudflare:workers` 외의 의존 파일이 남으면 실패한다.
2. Worker의 `RIBBONS` 바인딩을 같은 모듈이 내보내는 `MemorialRibbons` 클래스에 연결한다. 최초 배포 시 새 태그에 `new_sqlite_classes: ["MemorialRibbons"]`를 지정한다. 정적 파일은 `ASSETS`에, 등록 횟수 제한은 `WRITE_LIMITER`에 연결한다. 별도 D1 바인딩은 필요 없다.
3. 첫 API 요청에서 객체가 시작되면 테이블과 트리거를 하나의 트랜잭션으로 만든다. 이후 시작할 때는 기존 테이블을 유지한다. 후속 배포에서는 기존 네임스페이스와 객체 이름 `shore-v1`을 유지한다. 이름을 바꾸면 방문자가 다른 저장소에 접속하게 된다.

## 개인정보와 보존 범위

- Worker는 등록 횟수를 확인할 때만 `CF-Connecting-IP` 값을 제한 서비스에 전달한다. 이 헤더가 없으면 요청들이 한도를 공유한다. 프로그램은 IP나 본문을 로그로 출력하지 않으며 테이블에 IP·계정·작성 시각을 남기지 않는다. 플랫폼의 요청 로그 설정은 별도로 확인한다.
- 같은 통신망을 쓰는 방문자끼리 한도를 공유할 수 있다. 횟수 제한과 주소 필터만으로 모든 악성 게시물을 걸러낼 수는 없다. 운영자는 신고 접수와 개인정보 노출 대응 절차를 마련해야 한다.
- 보존 제약은 공개 API와 테이블의 일반적인 쓰기 작업에 적용된다. 스키마 변경 권한이 있는 관리자나 장애로 인한 손실까지 막을 수는 없다. 운영 DB 접근 권한을 제한하고 백업과 복원 절차를 별도 환경에서 검증한다. 위치 계산을 변경할 때는 기존 키가 가리키는 매듭이 같은지 확인한다.

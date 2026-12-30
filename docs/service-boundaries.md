# 해안의 리본과 개인 편지함을 분리한 설계

[추모 공간](https://memorial1229.kr/)에서 누군가의 리본을 읽을 때는 그 사람이 누구인지, 방문자가 어느 계정으로 로그인했는지 알 필요가 없다. 반대로 **통합 편지함**에서는 지금 이 사람에게 허용된 편지만 보여야 한다. 같은 화면의 두 기능에 서로 다른 요청 경로와 저장소를 둔 이유다.

`H` 키로 **이용 안내 → 다른 공간과 내 편지 → 통합 편지함 열기**를 선택하면 두 번째 경로를 사용할 수 있다. 해안 주소로 바로 들어온 사람은 Google 로그인 화면을 거치지 않는다. 추모 글과 손글씨는 공개되고, 개인 편지함에 자동으로 추가되지 않는다.

## 배포 단위와 데이터 소유자

| 실행 위치 | 맡은 일 | 상태와 배포 |
| --- | --- | --- |
| 브라우저 | [ShoreRuntime](../app/ShoreRuntime.tsx)이 안내창과 편지함을 연결하고 해안 장면을 시작한다. [shared.ts](../src/shared.ts)가 주변 구간을 읽는다. | 카메라와 이동은 이 화면에만 있다. 천의 접촉 계산을 맡는 [Web Worker](../src/contact.worker.ts)도 방문자의 기기에서 실행된다. |
| `memorial-1229` | [운영 진입점](../worker/production.ts)이 요청을 정적 파일, 리본·신고 API, 계정 연동 API로 나눈다. 같은 배포에 `MeshDirectory`와 `MemorialRibbons` 클래스가 들어간다. | `ASSETS`에는 Next.js가 내보낸 정적 파일을 올린다. 클라이언트와 Worker에서 공유하는 `mesh/` 코드는 각각의 번들에 포함된다. |
| `RIBBONS` 바인딩 | `MemorialRibbons`는 `shore-v1`이라는 이름으로 찾는 SQLite 기반 Durable Object다. 별도 실행 상태와 저장소를 갖고 리본 등록, 점유, 신고와 가림 결정을 처리한다. | 여러 방문자가 같은 매듭을 보는 기준이다. 클래스는 추모 공간과 함께 배포하고, 기존 객체의 데이터는 유지한다. |
| `adieu2026` | 독립 배포된 아듀 Worker가 Google 인증과 계정 세션, 개인 편지함을 관리한다. 이곳에서 부르는 전용 진입점은 `ShoreMail`이다. | 아듀의 `VAULT` 바인딩이 계정마다 `VaultStorage` 객체를 찾는다. 통합 편지는 거기서 `mesh_mail`에 저장한다. |
| `memorial-1229-directory` | 추모 공간의 `DIRECTORY` 바인딩이 이 별도 Worker의 `PublicDirectory.list()`를 호출한다. | `SITE`는 `shore`이고 읽기용 서비스 바인딩 네 개를 쓴다. 공개 수신 주소, 계정이나 리본 저장소, Google 인증 설정, `MAIL`이 없다. |
| 한봄 3D 탐방·교복실·새해 카운트다운 | 안내 Worker가 각 서비스의 `MeshDirectory.highlight()`를 호출해 방문 안내를 받는다. 아듀도 같은 공개 인터페이스를 제공한다. | 상대 서비스의 공개 요약만 요청한다. 추모 공간에는 다른 앱의 DB 바인딩이 없다. |

서비스 경계를 확인할 때는 호출 지점을 보면 된다. `meshApi(request, env, "shore")`와 `admission()`은 현재 Worker 안의 함수 호출이다. `env.RIBBONS.get(id).fetch(request)`는 이름으로 선택한 상태 저장 객체에 요청을 보낸다. `env.DIRECTORY.list()`와 `env.MAIL.perform(...)`은 Cloudflare 서비스 바인딩을 통해 다른 Worker의 지정된 메서드를 호출한다. 추모 공간 본체에 직접 남기는 `PEER_ADIEU`는 로그인 서비스 준비 상태를 확인한다. 편지를 조회할 때는 `MAIL`을 사용한다.

## 공개 리본 한 장의 경로

1. [주변 구간 조회](../src/shared.ts)와 [작성창](../src/sheet.ts)은 `/api/ribbons`를 호출할 때 `credentials: "omit"`을 사용한다. 브라우저에 편지함 쿠키가 이미 있어도 두 요청에 보내지 않는다. 카메라 위치를 그대로 보내지는 않지만 서버는 `from`과 `to`로 대략적인 조회 구간을 알 수 있다.
2. [admission](../worker/index.ts)이 출처와 메서드를 검사하고 IP 기준의 읽기·쓰기·신고·관리 요청 한도를 구분한다. 등록이 잦으면 설정에 따라 Turnstile 확인을 요청한다. 일반 조회에는 이 검사가 없다.
3. `shore-v1`의 트랜잭션과 [마이그레이션](../migrations/)이 `(segment, slot)` 하나에 글자나 손글씨 하나만 남도록 한다. 같은 자리에 두 요청이 겹치면 먼저 기록한 글을 지킨다. 가림과 파기 결정도 같은 위치에 적용된다. [데이터 보존 규칙](storage.md)에 공개 범위와 작성자가 직접 수정할 수 없는 이유를 적었다.
4. 조회는 구간 변경 번호에 따른 `ETag`로 이전 결과를 확인한다. `304`면 같은 범위를 다시 내려받지 않는다. 실패한 범위에서는 이미 읽은 글을 내리고 등록을 보류한다. 가려졌을 수도 있는 글이 계속 보이는 일을 막기 위해서다.

신고·진행 확인·이의 신청·관리 경로는 각각 `/api/reports`, `/api/status`, `/api/appeals`, `/api/admin`이다. [보호 절차](moderation.md)에 따른 접수 정보와 담당자 권한을 사용한다. 아듀 로그인으로 관리 권한을 얻을 수 없다. 통합 편지함에서 글을 삭제하거나 로그아웃해도 공개 리본이나 신고 기록에는 변화가 없다.

## 다른 네 공간에 무엇을 알리는가

다른 앱이 추모 공간의 `MeshDirectory.highlight()`를 부르면 풍경 종류 수와 혼자 걷는다는 안내만 돌려준다. 풍경 수는 [계절별 하늘 목록](../src/season.ts)에서 얻는다. 이 호출에는 요청 인자도 리본 조회도 없다. 사용자가 남긴 글, 매듭 번호, 신고 건수나 방문 기록은 공개 안내에 들어가지 않는다.

반대로 편지함을 열면 [패널](../mesh/panel.js)이 `GET /api/mesh/services`를 요청한다. [본체의 요청 처리 코드](../mesh/edge.js)가 `DIRECTORY.list()`를 부른다. 이 RPC에는 브라우저의 쿠키, 요청 헤더, 로그인 코드나 목적지 URL을 넘기지 않는다. [공개 안내 Worker](../directory/)가 자기 공간을 제외한 아래 네 곳으로 요청을 동시에 보낸다.

```text
memorial-1229
├─ DIRECTORY  → memorial-1229-directory → 네 앱의 MeshDirectory.highlight()
├─ MAIL       → adieu2026.ShoreMail
└─ PEER_ADIEU → adieu2026.MeshDirectory
```

| 안내 Worker의 바인딩 | 상대 Worker | 브라우저가 이동할 공개 주소 |
| --- | --- | --- |
| `PEER_ADIEU` | `adieu2026` | [겨울 우체국](https://adieu2026.rhee.life/letters) |
| `PEER_SCHOOL` | `thehanbom-suwon` | [학교 소원 담장](https://twin.thehanbom.rhee.life/#ribbons) |
| `PEER_CLOSET` | `hanbom-gyobok` | [교복실 착장 보기](https://threeds.hanbomgyobok.rhee.life/?view=wear) |
| `PEER_COUNTDOWN` | `years-counting` | [새해 카운트다운](https://newyear.rhee.life/) |

실제 패널은 위 기본 주소에 `connect=1`을 붙인다. 교복실이 유효한 오늘의 착장 코드를 보내면 `outfit`도 붙인다. 주소는 허용된 등록표에서 만들고 브라우저가 출처를 다시 확인한다. 각 응답은 최대 1.5초 기다린다. 실패하거나 앱 식별자가 다르면 해당 항목의 기본 링크를 유지한다. 안내 Worker 호출 자체가 실패하거나 2초를 넘기면 본체가 네 곳 모두 기본 링크로 응답한다. 따라서 **목록 API가 200이어도 네 서비스의 설명이 모두 도착했다는 뜻은 아니다.** 점검 시 `directory.version`, `directory.live`와 각 항목의 `detail`을 함께 확인한다. 버전 1과 실시간 응답 수 4는 네 설명이 모두 유효하다는 뜻이다. 버전 1에 응답 수가 0이면 안내 Worker까지는 연결됐지만 받을 수 있는 설명이 없었다. 버전 0은 호출 실패, 시간 초과, 다른 앱용 응답 또는 호환되지 않는 형식 때문에 기본 링크를 사용했다는 뜻이다.

## 개인 편지의 인증과 수명

**직접 방문과 다른 앱에서의 이동**을 구분한다. 일반 해안 방문은 자동 세션 확인을 생략한다. 다른 공간의 링크로 `?connect=1`을 받아 들어오면 현재 아듀 로그인을 확인할 수 있다. 이 값은 확인을 시작하라는 표시이며 계정 권한은 서버에서 검증한다.

- `/api/mesh/login`에서 일회성 `state`와 PKCE 검증값을 만들고 이 호스트에 10분간 보관한다. 브라우저는 아듀의 `/api/mesh/authorize`로 이동한다. `prompt=none`일 때 유효한 아듀 로그인이 없으면 비회원으로 돌아온다. 로그인 버튼을 직접 선택한 경우 필요에 따라 아듀의 Google 인증을 거친다.
- `/api/mesh/callback`이 `state`를 대조한 뒤 `MAIL.exchange`로 추모 공간용 코드를 교환한다. 아듀는 60초 유효기간과 대상 앱, 검증값, 원 세션과 일회 사용 여부를 확인한다. `__Host-202627` 쿠키는 이 호스트에서만 쓰며 `Secure`, `HttpOnly`, `SameSite=Lax`가 적용된다. 최대 7일 동안 유효하고 원 세션이 먼저 끝나면 권한도 사라진다.
- `GET /api/mesh/session`으로 계정을 확인하고 `GET /api/mesh/letters`로 내 글과 선택한 사본을 읽는다. `POST /api/mesh/letters`와 `DELETE /api/mesh/letters/{id}`도 `ShoreMail.perform`을 거친다. 통합함에는 최대 60통, 본문은 한 통에 최대 4,000자를 담는다. 보호된 원본에서 사본을 만드는 작업은 아듀가 원본 접근 권한을 확인한 뒤 처리한다.
- [아듀의 편지 처리 코드](https://github.com/hslcrb/adieu2026/blob/main/worker/mesh.ts)는 계정별 키로 본문을 AES-GCM 암호화한다. 아듀 서버는 복호화할 수 있고, 인증된 추모 공간 Worker와 현재 브라우저도 조회한 평문을 받는다. 통합 편지함에는 원본 금고의 열쇠, Google 토큰, 선택하지 않은 원본이 전달되지 않는다.

접속 확인 중 봉투를 열면 패널은 같은 탭에서 열기 의도를 기억한다. 로그인 복귀가 만료되면 **다시 연결**을 보여 주고 이전 계정의 편지를 열지 않는다. 화면이 보이는 동안 열린 개인 편지함은 약 15초마다 세션을 확인한다. 요청에 붙는 `X-Mesh-Revision`은 화면을 열 때와 현재 세션이 같은지 서버가 확인하는 값이다. 계정이 바뀌면 오래된 화면의 저장 요청을 거절한다. 탭이 숨겨지면 본문과 미저장 입력을 화면에서 지우므로 이동 전에 글을 보관한다.

## 재현과 운영 확인

Node.js 24 환경에서 이 저장소 루트의 다음 명령으로 타입, 테스트, 정적 파일과 운영 Worker 번들을 검사한다.

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run check:shared
```

- [운영 번들 테스트](../test/production.test.ts)는 로컬 Miniflare에서 로그인 검사 문서의 헤더와 스크립트를 확인하고, 객체 재시작 전후 리본을 검사한다. `check:shared`는 로컬 브라우저 두 창으로 같은 매듭의 동작을 확인한다. 실제 추모 공간에 시험 글을 남길 필요가 없다.
- 다섯 저장소를 같은 상위 폴더에 두고 아듀와 학교 저장소에 의존성을 설치한다. 아듀에서 `node scripts/sync-mesh.mjs`로 공통 코드가 일치하는지 확인한 뒤 `node scripts/mesh-integration.mjs`로 다섯 안내 Worker에서 나가는 20개 방향의 공개 안내, 모의 로그인, 앱별 권한과 로그아웃을 검사한다. [일반 편지함 브라우저 시험](https://github.com/hslcrb/adieu2026/blob/main/docs/mesh.md)에는 다섯 앱의 빌드가 필요하다.
- 운영 배포는 [직접 업로드 절차](deployment.md)를 따른다. 별도 안내 Worker의 `PublicDirectory`가 준비된 뒤 본체의 `DIRECTORY`를 연결한다. 기존 객체 이름과 비밀 바인딩을 보존하고 최초 생성용 마이그레이션은 제외한다. `/api/mesh/check` 문서에는 `private, no-store, no-transform`을 적용한다. 운영 응답에서 외부 분석 스크립트가 추가되지 않았는지 별도로 확인한다.
- [실제 로그인 확인 절차](mesh-check.md)는 편지함 하단의 **다섯 공간 연결 확인**을 누르면 새 탭에 열린다. 교복실에서 본인이 확인을 시작하기 전에는 시험 편지를 쓰지 않는다. 다섯 곳에서 시험 편지만 조회하고, 삭제한 뒤 같은 로그인에서 나온 세션들을 종료한다. 운영 계정의 상태가 바뀌는 검사다. 일반 상태 점검에는 비회원 세션과 공개 안내 조회로 충분하다.

### 문제를 분리하는 기준

| 증상 | 먼저 확인할 곳 |
| --- | --- |
| 리본만 갱신되지 않는다 | `/api/ribbons` 응답, 구간 번호, `Retry-After`와 [리본 운영 지표](operations-runbook.md)를 본다. |
| 다른 공간 설명 하나만 비었다 | 안내 Worker의 해당 `PEER_*`와 상대 Worker가 내보내는 `MeshDirectory`를 확인한다. 전부 비었다면 본체의 `DIRECTORY`부터 본다. |
| 해안은 열리지만 편지함이 준비 중이다 | `/api/mesh/session`의 `enabled`, `PEER_ADIEU`와 `MAIL → ShoreMail` 배포를 확인한다. 아듀 연결이 끊겨도 공개 리본은 독립적으로 처리한다. |
| 계정 전환 후 목록이 닫혔다 | 현재 세션으로 다시 연결한다. 이전 `revision`의 글을 새 계정으로 자동 재전송하지 않는다. |

장애 기록에는 경로명, 응답 코드, 누락된 공개 서비스 식별자만 남긴다. 인증 복귀 주소 전체, 쿠키, 개인 편지와 리본 원문, 신고 접수 정보는 기록에서 제외한다.

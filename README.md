# 12ㆍ29여객기참사 추모 공간

[혼자 걷는 길과 개인 편지함 개발기](docs/development.md#혼자-걷는-길과-개인-편지함)

2024년 12월 29일, 제주항공 2216편의 희생자를 기억합니다. 길을 따라 걸으며 하늘색 천에 글을 적고, 곁에 다른 색의 리본을 맬 수 있습니다. 같은 자리에서 다른 사람이 남긴 글을 읽을 수 있습니다. 각자의 길에는 다른 방문자의 모습이나 접속 표시가 나타나지 않습니다.

[해안으로 가기](https://memorial1229.kr/) · [개발기](https://memorial1229.kr/development/) · [명칭과 색의 근거](docs/sources.md) · [저장 방식](docs/storage.md)

![해 질 무렵 바닷가의 하늘색 리본과 억새](docs/images/layers.jpg)

해안은 상상으로 만든 장소입니다. 실제 무안국제공항의 지형과 유족의 글을 재현하지 않았습니다. 이 프로젝트는 독립적인 추모 작업입니다.

## 걷고, 읽고, 남기기

|하려는 일|조작|
|---|---|
|둘러보기|화면을 끌거나 Q와 E로 좌우 회전|
|걷기|길 누르기, 두 손가락 끌기, 휠, 방향키 또는 WASD|
|리본 읽기와 쓰기|천 또는 매듭을 누르기. 키보드는 대괄호로 앞뒤 리본을 고르고 Enter|
|글이 있는 리본만 읽기|하늘을 누른 뒤 ‘글 읽기’. 키보드는 Shift와 왼쪽 또는 오른쪽 대괄호|
|손으로 쓰기|리본에서 ‘손글씨’를 고르고 손가락, 펜 또는 마우스로 쓰기. 기본으로 켜진 ‘정갈하게’를 끄면 원래 획으로 돌아갑니다.|
|중앙 안내판|하늘을 누르고 ‘언덕 앞 안내판’을 선택하거나 M. 판을 누르거나 Enter로 크게 읽고, M으로 철망에 복귀|
|새 리본 달기|빈 철망 누르기, Shift와 함께 누르기 또는 N|
|안내와 움직임 줄이기|하늘 누르기, 화면 길게 누르기 또는 H|
|GitHub 저장소|하늘을 누르거나 H로 이용 안내를 열고 하단의 하늘색 옥토캣을 선택하면 새 탭에서 열립니다.|
|날씨|0은 자동. 1부터 7까지 늦은 오후, 여명, 푸른 하늘, 눈, 비, 별이 뜬 밤, 눈 내리는 밤|
|돌아가기|닫기 또는 Esc|

**남긴 글과 손글씨는 공개되며 저장한 뒤 고치거나 지울 수 없습니다.** 한 줄에 80자까지 적거나 128획까지 그릴 수 있습니다. 이름이나 서명 등 개인 정보는 남기지 마세요. 빈 리본을 선택하면 글을 다시 읽어 본 뒤 공개하는 순서로 진행됩니다. 하늘색, 보라, 노랑, 초록, 주황 외에 원하는 색을 직접 선택할 수 있습니다.

공개 글 아래의 **비공개 신고·권리 요청**에서 위치와 사유만 보낼 수 있습니다. 처리 결과와 이의 신청에는 접수번호가 필요합니다. 번호를 따로 보관한 뒤 이용 안내에서 확인하세요. [보호 절차와 관리 권한](docs/moderation.md)에서 담당자 설정과 처리 범위를 확인할 수 있습니다.

## 개발과 검증

Node.js 24와 npm을 사용합니다. Next.js 16 App Router가 [해안](app/page.tsx)과 [개발기](app/development/page.tsx)를 정적 페이지로 내보냅니다. 화면 구성은 TSX로 작성했습니다. 브라우저에서 [해안 화면이 열리면](app/ShoreRuntime.tsx) [TypeScript로 작성한 3D 장면](src/main.ts)을 불러옵니다. 웹에서는 WebGL 2와 DecompressionStream이 필요합니다. 정적 웹 자산과 API를 함께 제공해야 글이 보존됩니다.

```sh
npm ci
npm run dev
```

개발 서버의 기본 주소는 `http://127.0.0.1:3000/`입니다. 개발 서버와 빌드 미리보기는 로컬의 `.cache/ribbons.sqlite`를 공유합니다. 운영 저장소와는 분리됩니다. 임시 실행은 `MEMORIAL_DB=:memory: npm run dev`로 시작할 수 있습니다.

```sh
npm run typecheck
npm test
npm run build
npm run check:browser
npm run check:notice
npm run check:night
npm run check:sky
npm run check:shared
npm run check:pen
npm run check:marker
npm run check:budget
npm run check:motion
npm run check:walk
npm run check:storm
npm run check:swept -- --all
npm run check:knots
npm run check:trial
npm run check:raster
npm run preview
```

브라우저 시험에는 Chromium이 필요합니다. 설치된 경로는 환경 변수 `CHROMIUM`으로 지정할 수 있습니다. 시스템 Chromium이 없으면 `npx playwright install chromium`으로 설치합니다. 시험은 임시 서버와 메모리 DB를 열고 종료합니다. `CAPTURE=.cache/check npm run check:browser`로 장면과 조작 화면을 남길 수 있습니다.

[한 장씩 비교하는 방법](docs/optimization.md#v190에서-한-장씩-비교하기)은 소프트웨어 렌더링에서 지형, 하늘과 바다, 리본, 눈비를 나눠 시간을 재고 이전 버전과 픽셀을 비교합니다. [그리기 400회 원자료](docs/raster-software.json)를 함께 공개합니다. 움직이는 화면의 측정은 아래 보행 시험에서 따로 진행합니다.

[시간 구간 검사](scripts/swept.ts)는 리본 576장을 채운 길을 비바람 속에서 왕복합니다. 18·24·36Hz에서 각 정점이 두 자세 사이를 직선으로 이동할 때 서로 다른 매듭과 각 매듭의 양쪽 꼬리까지 비교합니다. [기본 모형 기록](docs/swept.json)과 [저사양 기록](docs/swept-low.json)의 실행 시간은 CPU 검사에 걸린 시간입니다. 원경과 한 꼬리가 스스로 접히는 구간, 자기 매듭에 닿는 부분은 제외합니다.

[휴대전화 성능 측정](https://memorial1229.kr/development/phone/)은 현재 기기의 브라우저에서 독립된 시험용 해안을 그립니다. 별밤·밤눈·강풍과 폭우에서 가상 리본 576장이 걸린 구간을 자동으로 왕복합니다. ‘3회 연속 걷기’를 선택하면 같은 장면에서 9번 왕복한 뒤 날씨별로 첫 회부터 마지막 회까지 비교할 수 있습니다. 측정 결과를 JSON으로 직접 저장할 수 있습니다. 방문자 리본을 조회하거나 쓰지 않습니다. [렌더링 작업량과 품질 검증](docs/optimization.md)과 [소프트웨어 환경에서 측정한 세 길](docs/phone-three-software.json)을 함께 기록했습니다. [Android USB 검사와 소프트웨어 모사의 구분](docs/phone.md)도 읽어 보세요. 같은 시야에서 저사양 조건의 도형 수를 비교하려면 `npm run check:budget -- --low`와 `npm run check:walk -- --low`를 실행합니다.

## 원본과 배포

- [해안 원본](art/coast.blend), [하늘·천·수면 원본](art/air.blend), [안내판 원본](art/marker.blend)을 Blender에서 열 수 있습니다. 웹용 모델을 포함하므로 개발 서버만 실행할 때는 Blender가 없어도 됩니다.
- Blender 4.3.2, NumPy를 포함한 Blender Python, curl을 갖춘 환경에서 `npm run art`로 모델과 하늘을 다시 내보냅니다. 처음 실행하면 외부 CC0 자료를 받습니다. [해안 표면](art/coast.md), [하늘 현상](art/README.md), [안내판과 글꼴](art/marker.md)에 세부 조건이 있습니다.
- [개발기 원문](docs/development.md)과 [자료 근거](docs/sources.md)는 빌드할 때 정적 문서가 됩니다. 첫 화면에는 문서 메뉴를 두지 않았습니다.
- [운영 보고서](docs/operations-2026-12-29.md)의 후속 [점검 방법과 관측 결과](docs/operations-runbook.md)를 확인하세요. 등록 응답 유실과 비공개 처리는 `npm run check:protection`, 동시 등록과 집중 조회는 `npm run check:load`, 가상 백업 복원은 `npm run check:restore`로 검사합니다.
- [배포 절차](docs/deployment.md)에는 운영 Worker와 새 인스턴스를 구분해 두었습니다. [저장 규칙](docs/storage.md)과 기존 매듭의 주소를 변경할 때에는 구간별 호환성을 먼저 확인합니다.

## 기여와 이용

동작 오류를 발견하면 GitHub 이슈에 기기, 브라우저, 재현 순서를 남겨 주세요. 다른 사람이 작성한 추모 글이나 개인정보는 공개 이슈에 옮기지 마세요. 검증용 글은 로컬에서만 작성합니다.

### 코드 이용 조건

v1.6.0부터 프로젝트 코드에 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)를 적용합니다. 소스는 공개합니다. 제2절에서 Anthropic과 그 관계사 등 특정 당사자에 대한 이용 허락을 제외하므로 [OSI 오픈소스 정의 제5항](https://opensource.org/osd)에는 부합하지 않습니다.

독립적인 이용자는 자신의 목적에 맞는 도구를 선택할 수 있습니다. 복제하거나 재배포할 때에는 저작권과 이용 허락 고지를 포함하고, 파생물에도 제2절의 제외 조건을 유지해야 합니다. 정확한 범위는 [전문](LICENSE)을 확인하세요.

v1.5.0까지 MIT로 받은 코드의 권리는 유지됩니다. 직접 만든 조형과 개발기에는 [CC BY 4.0](LICENSES/CC-BY-4.0.txt)을 적용합니다. 방문자의 글과 손글씨는 배포 대상에서 제외합니다. 기존 리본 SVG, GitHub 마크, 사진과 글꼴 등은 [자료별 조건](NOTICE.md)을 따릅니다.

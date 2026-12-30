# 배포 기록과 재현 절차

이 저장소의 운영 서비스는 Cloudflare Workers와 Workers Static Assets, SQLite 기반 Durable Objects를 사용한다. 커밋을 푸시하거나 PR을 머지하는 동작은 별도의 운영 배포를 실행하지 않는다.

## 같은 버전의 파일 만들기

1. Node.js 24에서 `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npm run check:browser`, `npm run check:notice`, `npm run check:night`, `npm run check:sky`, `npm run check:shared`, `npm run check:pen`, `npm run check:marker`, `npm run check:budget`, `npm run check:motion`, `npm run check:storm`, `npm run check:swept -- --all`, `npm run check:walk -- --low`, `npm run check:trial`, `npm run check:protection`, `npm run check:load`, `npm run check:restore`, `npm run check:cloth` 순서로 확인한다. Blender 모델은 저장소에 포함한다.
2. [Next.js 설정](../next.config.ts)에 따라 정적 페이지를 `out/`에 내보낸다. [패키징 단계](../scripts/pack.ts)에서 해안과 개발기의 HTML이 모두 있는지 확인한 뒤 `out/`을 `dist/`로 옮긴다. 정적 자산에는 `dist/_next/`를 포함해 `dist/`의 모든 파일을 넣는다. [운영 Worker 빌드](../scripts/worker.ts)는 모듈을 `.cache/worker.js`에 따로 쓴다. 이 모듈이 `MemorialRibbons` 클래스를 내보낸다. 저장소 루트나 `.cache/` 전체를 정적 자산으로 올리지 않는다.
3. 해안과 하늘 GLB는 빌드에서 gzip 압축한 뒤 복원한 바이트가 원본과 같은지 확인한다. `.glb.bin`은 브라우저가 직접 해제하는 바이너리이므로 원본에 `Content-Encoding: gzip`을 수동으로 붙이지 않는다. 안내판은 별도 `marker.glb`로 그대로 제공한다. [브라우저의 물리 계산 코드](../src/contact.worker.ts)는 [준비 단계](../scripts/prepare.ts)에서 `public/cloth.worker.js`로 묶는다. 배포 목록에 `/cloth.worker.js`가 있는지 확인한다.

## Workers API 구성

[정적 자산 직접 업로드 절차](https://developers.cloudflare.com/workers/static-assets/direct-upload/)를 따른다. 배포 계정 권한은 운영자의 Cloudflare 연결에서만 사용한다. Git에 계정 토큰이나 단기 업로드 토큰을 남기지 않는다.

- 운영 스크립트 이름은 `memorial-1229`다. 포크는 별도 이름과 별도 호스트를 사용한다.
- `dist` 아래 각 파일의 상대 경로 앞에 `/`를 붙여 자산 목록을 만든다. 값은 파일별 고유 32자리 16진수 해시와 바이트 수다. 자산 세션을 만든 뒤 요청받은 버킷의 파일을 확장자에 맞는 MIME 유형으로 올린다. 응답의 완료 JWT를 다음 메타데이터에서 사용한다.
- 모듈을 올릴 때 `worker.js`의 MIME 유형은 `application/javascript+module`이다. 아래는 **후속 배포** 메타데이터다. 배포 전 `<completion-jwt>`는 이번 업로드의 값으로 치환한다.

```json
{
  "main_module": "worker.js",
  "compatibility_date": "2026-12-17",
  "keep_bindings": ["secret_text"],
  "bindings": [
    { "type": "assets", "name": "ASSETS" },
    {"type": "service", "name": "PEER_ADIEU", "service": "adieu2026", "entrypoint": "MeshDirectory"},
    {"type": "service", "name": "PEER_SCHOOL", "service": "thehanbom-suwon", "entrypoint": "MeshDirectory"},
    {"type": "service", "name": "PEER_CLOSET", "service": "hanbom-gyobok", "entrypoint": "MeshDirectory"},
    {"type": "service", "name": "PEER_COUNTDOWN", "service": "years-counting", "entrypoint": "MeshDirectory"},
    {"type": "service", "name": "MAIL", "service": "adieu2026", "entrypoint": "ShoreMail"},
    { "type": "durable_object_namespace", "name": "RIBBONS", "class_name": "MemorialRibbons" },
    { "type": "ratelimit", "name": "WRITE_LIMITER", "namespace_id": "1229", "simple": { "limit": 5, "period": 60 } },
    { "type": "ratelimit", "name": "READ_LIMITER", "namespace_id": "1230", "simple": { "limit": 240, "period": 60 } },
    { "type": "ratelimit", "name": "REPORT_LIMITER", "namespace_id": "1231", "simple": { "limit": 20, "period": 60 } },
    { "type": "ratelimit", "name": "ADMIN_LIMITER", "namespace_id": "1232", "simple": { "limit": 30, "period": 60 } },
    { "type": "ratelimit", "name": "CHALLENGE_LIMITER", "namespace_id": "1233", "simple": { "limit": 3, "period": 60 } }
  ],
  "assets": {
    "jwt": "<completion-jwt>",
    "config": {
      "html_handling": "force-trailing-slash",
      "not_found_handling": "none",
      "run_worker_first": ["/api/*"]
    }
  }
}
```

새 서비스의 첫 배포에서만 위와 같은 단계에 `"migrations": { "new_tag": "v1", "steps": [{ "new_sqlite_classes": ["MemorialRibbons"] }] }`을 추가한다. 이미 생성한 클래스는 다시 선언하지 않는다. 재배포할 때는 같은 네임스페이스와 객체 이름 `shore-v1`을 유지한다. v1.1.0에서는 기존 표와 같은 객체 안에 96~191번용 표만 추가한다. v1.2.0에서는 같은 객체 안에 손글씨 표와 상호 점유 트리거를 추가한다. 이 트리거는 글과 손글씨가 서로의 자리를 차지하지 못하도록 한다. 배포 직후에는 기존 호스트로 GET을 실행해 객체가 새 표를 만들고 함께 읽는지 확인한다. [공개 API와 보존 한계](storage.md)를 함께 읽는다.

### v1.8부터 유지해야 하는 설정

- 위 메타데이터는 기존 비밀 값을 보존한다. 첫 적용 때에는 [신고 암호화와 별도 승인](moderation.md)의 설정을 확인한다. 암호화용 `REPORT_KEY`는 최초 한 번만 생성한다. 이 값을 덮어쓰거나 삭제하면 기존 접수 건을 열 수 없다. 배포 요청이나 응답을 로그에 남기지 않는다.
- 이번 운영 환경은 `TURNSTILE_SITE_KEY`와 `TURNSTILE_SECRET`을 함께 보존하도록 둘 다 secret_text에 바인딩한다. 앞의 값은 공개용 키로 의심 등록에 대한 403에서만 브라우저에 보낸다. 두 키가 같은 위젯인지와 허용 호스트를 확인한다. 일반 읽기와 신고에는 위젯을 띄우지 않는다.
- `ADMIN_TOKEN`과 `APPROVER_TOKEN`은 서로 다른 담당자가 별도 관리한다. 자격을 넘겨받을 사람이 지정되지 않은 상태에서 배포자가 임의로 발급해 보관하지 않는다. 관리자 미설정 시 심사와 긴급 조치가 닫혀 있다. 신청 접수와 재심 상태 확인은 별개다. 홍보 전 인수 및 시험을 마친다.
- 0004는 같은 객체 안에서 한 트랜잭션으로 적용한다. **가림 표를 읽지 않는 구버전으로 되돌리지 않는다.** 오류가 있으면 응답과 쓰기를 닫은 채 보호 결정을 보존하는 수정본을 배포한다. [집계·복원과 알림](operations-runbook.md)을 함께 확인한다.

## 도메인과 검증

운영 영역에서 기존 프록시 DNS 레코드를 유지하고 Worker 라우트 `memorial1229.kr/*`를 스크립트에 연결한다. 새 호스트에 적용할 때에는 현재 대상 및 기존 라우트와 충돌하지 않는지 먼저 확인한다. 배포 후에는 주 화면, 정적 문서, 리본 조회의 HTTPS 응답과 브라우저의 WebGL 오류를 검사한다.

```sh
curl -fsS -o /dev/null https://memorial1229.kr/
curl -fsS -o /dev/null https://memorial1229.kr/development/
curl -fsS -o /dev/null 'https://memorial1229.kr/api/ribbons?from=0&to=0'
```

장애가 생기면 데이터가 기록되는 객체를 삭제하지 말고 기존 바인딩과 스키마, 가림 판단을 모두 유지하는 Worker로 복구한다. 공개 글은 테스트 데이터로 복사하지 않는다. 등록, 충돌, 재시작, 복원 검사는 분리된 환경에서 수행한다.

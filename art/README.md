# 겨울 해안의 원본

Blender 4.3.2에서 루트의 `npm run art`로 해안과 하늘, 안내판 세 장면과 은하수 지도를 다시 만든다. 각 파일은 독립적으로 열 수 있다. 다시 내보내기 전에 수동 변경본은 별도 보관한다. 해안 지면과 철망, 천은 코드로 만든 조형이다. 모래 표면은 [Coast Sand 04와 사용 방법](coast.md)을 참조한다.

하늘 빛은 Poly Haven의 [CC0](https://polyhaven.com/license) 환경광 사진을 Blender에서 AgX로 현상했다. 원본 .hdr은 처음 실행할 때 curl로 .cache에 받는다. 브라우저에서는 같은 도메인에 내보낸 주간 JPEG를 읽는다. 세 개의 World는 air.blend 안에 패킹되어 있다.

|용도|원본|해상도|
|---|---|---|
|낮은 해와 여명|[Industrial Sunset 02 (Pure Sky)](https://polyhaven.com/a/industrial_sunset_02_puresky)|4K|
|맑은 날|[Kloofendal 38d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_38d_partly_cloudy_puresky)|2K|
|눈과 비|[Kloofendal Overcast (Pure Sky)](https://polyhaven.com/a/kloofendal_overcast_puresky)|2K|

air.blend의 Ocean은 가까운 쪽에 정점을 집중한 수면이다. 원본의 두 모양 키 사이 왕복은 진폭 확인용이다. 웹에서는 이 격자 위에 파수와 진폭이 다른 다섯 방향의 파와 두 번째 고조파를 합친다. Sky는 렌더에서 World가 보이도록 와이어로 두었다. Ribbon과 Ribbon1~15에는 네 가지 조임과 열여섯 가지 길이·접힘 조합이 있다. 원본은 두 줄로 펼쳐 보관한다.

상단 고리의 UV 세로축은 0.01 아래에, 짧은 끝은 0.02~0.08, 글씨를 싣는 긴 쪽은 0.10~1에 둔다. 두 끝은 각각 18칸과 24칸이다. 폭 방향 정가운데에 꼭짓점이 있어야 [단면 추출](../src/cloth.ts)에서 두 중심선을 찾을 수 있다. 원본을 고치면 [경로와 회전 검사](../test/cloth.test.ts)를 다시 실행한다. 바람은 브라우저에서 두 가닥을 각각 움직인다.

[언덕 앞 안내판의 제작 치수와 나눔명조 재생성](marker.md)

## 겨울 은하수

`blender -b -t 2 --python-exit-code 1 -P art/milky.py`로 [은하수 바탕](../public/milky.webp)을 다시 만든다. [생성 코드](milky.py)는 NumPy에서 주기적인 밝기장과 빛을 흡수하는 먼지층을 겹친다. Blender의 부동소수점 이미지에 넣은 뒤 Raw 색 변환으로 2048 × 1024 RGB WebP를 기록한다. 입력 사진이나 외부 별 목록 파일은 없다. 은경 0도가 가운데, 은위 0도가 가로 중앙선이다. 위쪽이 은하 북극이며 좌우 가장자리가 은하 중심의 반대 방향에서 만난다.

[별자리](../src/constellations.ts)는 약 35°N에 선 관찰자를 기준으로 한다. 밝은 별의 위치와 대표 등급은 J2000 근사치다. 어두운 별과 성운, 달의 위상과 유성 경로는 창작한 장면이다. 별빛과 은하수가 [같은 좌표계](../src/night.ts)를 쓰며, 관측일을 복원하거나 천문 예보를 제공하는 기능은 없다.

`npm run build` 후 `CAPTURE=.cache/night npm run check:night`로 철망을 포함한 화면을 확인할 수 있다. `CAPTURE=.cache/sky npm run check:sky`는 하늘과 바다를 따로 그려 같은 시점의 바람과 너울 값을 남긴다. 이 시험용 페이지와 시간 제어 함수는 운영 사이트에 배포하지 않는다.

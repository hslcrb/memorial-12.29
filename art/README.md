# 겨울 해안의 원본

Blender 4.3.2에서 루트의 `npm run art`로 두 장면을 다시 만든다. 각 파일은 독립적으로 열 수 있다. 다시 내보내기 전에 수동 변경본은 별도 보관한다. 해안 지면과 철망, 천은 코드로 만든 조형이다. 모래 표면은 [Coast Sand 04와 사용 방법](coast.md)을 참조한다.

하늘 빛은 Poly Haven의 [CC0](https://polyhaven.com/license) 환경광 사진을 Blender에서 AgX로 현상했다. 원본 .hdr은 처음 실행할 때 curl로 .cache에 받는다. 브라우저에서는 같은 도메인에 내보낸 JPEG만 읽는다. 세 개의 World는 air.blend 안에 패킹되어 있다.

|용도|원본|해상도|
|---|---|---|
|낮은 해와 여명|[Industrial Sunset 02 (Pure Sky)](https://polyhaven.com/a/industrial_sunset_02_puresky)|4K|
|맑은 날|[Kloofendal 38d Partly Cloudy (Pure Sky)](https://polyhaven.com/a/kloofendal_38d_partly_cloudy_puresky)|2K|
|눈과 비|[Kloofendal Overcast (Pure Sky)](https://polyhaven.com/a/kloofendal_overcast_puresky)|2K|

air.blend의 Ocean은 가까운 쪽에 정점을 집중한 수면이다. 원본의 두 모양 키 사이 왕복은 진폭 확인용이다. 웹에서는 이 격자 위에 파수와 진폭이 다른 다섯 방향의 파와 두 번째 고조파를 합친다. Sky는 렌더에서 World가 보이도록 와이어로 두었다. Ribbon과 Ribbon1·2·3의 UV 중 0.09부터 1까지가 긴 천의 앞면에 해당한다. 천 끝은 갈라지고 철망을 감싼 윗부분은 고정된다.

# 6m 해안 타일

저장소 루트에서 Blender 4.3.2로 재생성한다.

```sh
blender -b -t 3 --factory-startup --python-exit-code 1 -P art/coast.py
```

처음 실행할 때 [Poly Haven의 Coast Sand 04](https://polyhaven.com/a/coast_sand_04) 1K JPG 세 장을 curl로 받아 `.cache`에 둔다. 원본은 [CC0](https://polyhaven.com/license)로 공개되어 있다. 모래와 조개껍질의 색, 표면 요철의 방향, 거칠기에 각각 Diffuse, Normal GL, Roughness를 사용했다. 색을 밝힌 뒤 위치별 정점색을 곱해 마른 길과 식생 아래 그늘을 구분했다. 모래가 반복되는 간격은 3m다. 아연도금의 결정 무늬와 바위 결은 스크립트에서 생성한다. 모든 질감을 `coast.blend`와 `coast.glb` 안에 넣었으므로 브라우저가 원본을 따로 요청할 필요는 없다.

웹의 X축을 따라 6m씩 옮겨 붙인다. `Wire`와 `Frame`은 철망과 지주, `Ground`와 `Rocks`는 지면과 암석이다. `Grass`와 `Reeds`의 정점 속성 `_bend`는 뿌리에서 0이고 이삭 끝으로 갈수록 커진다. 둔덕 위의 식물도 뿌리가 제자리에 남는다.

지면의 두 번째 UV에는 나란히 놓이는 타일 양쪽을 함께 계산한 그늘 지도가 담긴다. 풀 포기와 돌이 닿는 곳, 모래에 옅게 남은 발자국을 표현한다. 작은 자갈과 억새는 지면 메시를 향해 수직으로 선을 내려 처음 닿는 면 위에 심는다. 6m에 억새 이삭은 115개다. 일부는 바다 쪽 철망 위로 올라오고 나머지는 길 쪽의 낮은 풀과 섞인다.

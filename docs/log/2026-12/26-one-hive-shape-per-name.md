# 2026-12-26 — 저장한 하이브 모양도 연맹마다 이름 하나에 하나

**0457.** [0455](26-one-live-bgb-and-hive-plan.md)가 남겨 둔 틈이다. 저장한 하이브 모양(`hive_formation_templates`)의
이름 고유 인덱스도 `alliance_id`를 저장된 값 그대로 비교한다. null은 primary 연맹이라는 뜻인데도 primary의
uuid와 다른 값으로 보여서, 같은 이름의 모양이 둘 생길 수 있었다.

- **생기는 순서:** 계획 권한이 있는 계정이 `alliance_id: null`을 적어서 직접 insert하거나 update할 때.
  화면의 저장은 연맹을 직접 적는 함수(0407)를 거치므로 생기지 않는다.
- **고친 것:** insert와 update 트리거가 null을 `active_alliance()`로 채운다. 하이브 계획과 달리 이 표는
  직접 update 권한이 남아 있어서(0172) update도 막아야 했다.
- **이미 있던 null 행:** primary의 uuid로 바꾼다. 이름이 겹치면 둘 다 남기고, null이던 쪽 이름을
  `이름 (2)`처럼 비어 있는 번호로 바꾼다. 칸과 `updated_at`은 그대로다.
- **확인:** `457_one_hive_shape_per_name_test.sql`. 기존 행 정리는 0456까지 올린 임시 DB에 null·uuid 행을
  섞어 넣고 0457을 적용해서 봤다. own 연맹이 없는 설치에서는 null이 그대로 남는다.

# 2026-12-26 — Black Gold와 하이브 계획도 언제나 하나만 live

**0455.** [상회전 계획의 틈](26-one-live-war-plan.md)(0454)이 그 원본인 두 표에도 있었다. `alliance_id`가
null이면 primary 연맹인데, 고유 인덱스와 live 전환 함수는 저장된 값 그대로 비교했다. 그래서 null인 계획과
primary의 uuid를 가진 계획이 둘 다 live가 됐다. Black Gold는 팀마다, 하이브는 서버마다 하나여야 한다.

- **생기는 순서:** 계획 권한이 있는 계정이 `alliance_id: null`을 적어서 직접 insert한 뒤 두 계획을 차례로 live로.
  하이브는 insert에 `is_active`를 실을 수 있어서 insert 한 번으로도 됐다. 화면은 이 열을 보내지 않는다.
- **고친 것:** 두 insert 트리거가 null을 `active_alliance()`로 채운다. 이미 있던 null 행은 primary의 uuid로
  바꾸고, 겹치면 `updated_at`이 가장 늦은 것만 live로 남긴다. 나머지는 초안이 되고 사람과 칸은 그대로다.
- **확인:** `455_one_live_bgb_and_hive_plan_test.sql`은 0455 전에 19개 중 9개가 실패하고 뒤에는 모두 통과한다.
  기존 행 정리는 0454까지 올린 임시 DB에 null·uuid 행을 섞어 넣고 0455를 적용해서 봤다.
- **안 고친 것:** 저장해 둔 하이브 모양(`hive_formation_templates`)은 live가 없는 표라 뺐다. 이름 고유 인덱스는
  같은 식이라, null을 적어 직접 insert하면 같은 이름이 둘 생길 수 있다. 저장 함수는 0407부터 null을 primary로
  읽고 연맹을 직접 적으므로 화면에서는 생기지 않는다.

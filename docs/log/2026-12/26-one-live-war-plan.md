# 2026-12-26 — 상회전 계획은 언제나 레벨마다 하나만 live

**0454.** Merchant builder의 "레벨마다 live 하나"(0393)에 틈이 있었다. `alliance_id`가 null이면 primary
연맹이라는 뜻인데, 고유 인덱스와 `make_trade_war_plan_live`는 저장된 값 그대로 비교했다. 그래서 null인
계획과 primary의 uuid를 가진 계획은 같은 연맹인데도 부딪히지 않고 둘 다 live가 됐다.

- **생기는 순서:** 계획 권한이 있는 계정이 `alliance_id: null`을 적어서 직접 insert → 그 계획을 live로 →
  같은 레벨의 다른 계획도 live로. 열 기본값은 값을 **빼먹었을 때만** 채운다. 화면은 이 열을 보내지
  않으므로 화면만 써서는 생기지 않는다.
- **고친 것:** insert 트리거가 null을 `active_alliance()`로 채운다(0452의 `capture_plans`와 같다). 이미 있던
  null 행은 primary의 uuid로 바꾼다. 그러면서 한 레벨에 live가 둘이 되면 `updated_at`이 가장 늦은 것만
  live로 남기고 나머지는 초안이 된다. 팀과 사람은 그대로고 `updated_at`도 움직이지 않는다.
- **확인:** `454_one_live_war_plan_test.sql`은 0454 전에 11개 중 5개가 실패하고 뒤에는 모두 통과한다. 기존 행
  정리는 0453까지 올린 임시 DB에 null·uuid 행을 섞어 넣고 0454를 적용해서 봤다. 운영에 null 행이 있는지는
  읽어 보지 않았다. 있든 없든 같은 SQL이다.
- **남는 null:** 우리 연맹이 하나도 없는 설치에서는 채울 값이 없어 null로 남는다(0192). 그래서 NOT NULL은
  걸지 않았다.

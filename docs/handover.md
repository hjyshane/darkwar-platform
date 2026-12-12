# 인수인계

**갱신 2026-12-12** (0397 줄 — PR; 12-11: 0395 줄 — PR; 0392·리포트 줄 — 백필; 0393 줄 — 머지·적용·Tools 이동, 시즈 줄 0394; 0381·0388·0389·0390·0391·0392 줄, 시즈 줄 끝 — 0391 적용은 저녁; 0379·0380·0383·0385–0387 줄은 12-10; 0378 줄은 12-09; 0370–0376 줄은 12-07; 그 밖은 2026-12-03 `main` `0628eb0a` 기준; 재작성 11-15, 전체 재구성은 11-12). 이 문서는 일지가 아니라 **덮어쓰는 현재 상태**다 — 해결된 항목은 지우고, 사연은 `docs/log/`에 남긴다. 4,243줄이던 이전 버전은 달별로 `docs/log/`에 옮겼다(내용 수정 없음). 분할 근거: [handover-split-proposal.md](handover-split-proposal.md).

> 줄마다 **확인함**(이 문서를 쓰며 파일·git으로 봄) / **미확인**(일지·PR 제목에서 가져옴, 지금 상태를 모름)을 구분한다.

## 1. 한 문단

수집(Windows 수집기 + 맥 아이폰 체인) → SQLite 저널 → Supabase → 대시보드(cbfw.us, main 머지 시 CI `deploy` 잡이 배포)가 운영 중이다. 11-09 시즌 4(Sealed Island)가 시작됐다. 클라우드 부계정 무인 수집·게임 내 동작(ADR-0002/0003)은 **코드와 수동 검증까지**이고 상시 운영은 아직 확인되지 않았다. **11-25:** 대시보드 리뷰 후속 #672–#684가 `main`에 머지됨(확인함), 0347–0352 프로덕션 적용(주인 보고, §2).

## 2. 사람 몫 / 막힌 것

- **0397 (킬데이 공격 알림 → Discord 멘션) PR (12-12).** 토요일 킬데이(토 02:00 – 일 02:00 UTC)에 적이 우리 멤버 기지를 치면 연맹 채널이 그 멤버를 이름으로 알리고, Discord가 연결돼 있으면 태그. 새 파서 `city_attacks` 1.0.0이 지도 행군 중 도시를 노린 것(공격·정찰·집결)을 `world_attack_marches`에 남기고, `alerts-detect`의 `detect_member_attacks()`가 행군의 `targetUuid` = 도시 타일 id로 피해자를 찾는다. 집결은 바로, 공격은 멤버당 10분에 한 번(횟수·누가 쳤는지), 정찰만으로는 안 보냄. 12-05 저널: 도시를 노린 462건 전부 지도의 도시와 id가 맞음(확인함), WKD(585)가 CBFW 29명을 315번. 종류의 뜻은 추론, 실제 Discord 전송 미실행. 머지 뒤 주인 몫(순서): ① `db push` 0397 ② 두 Windows PC `git pull` + Ingest·**Notify** 재시작(옛 `dw-notify`는 두 번 보냄) ③ 연맹마다 Settings › Notifications › **Member under attack (kill day)** 켜고 채널 ④ 토요일엔 수집기 화면을 하이브에 — 8시간 지도 스캔 매크로를 멈출지 결정 ⑤ 12-19 첫 킬데이에 메시지·폰 푸시 확인. `runbooks/attack-alerts.md`.
- **0395 (보존 정책이 따라잡게: 지도·아레나·시즌 건물) PR (12-11).** 운영 DB 약 25 GB(허용량 8 GB; `storage_report` 합, 확인함): 지도 기지 15 GB·1,160만 행 — 0302 규칙(하루 + 기지별 최신)은 맞는데 매일 작업이 테이블당 하루 10만 행까지만 지워 밀렸다. 새 규칙: 지도는 하루 + 기지별 최신 + **수도전 시간대 전부**(수도전 판정이 읽음), 아레나 2주 + 플레이어별 최신 항목과 전투력 있는 최신 항목(시즈 덱), 시즌 건물 30일 + 건물별로 그 전 최신 1건(기간 시작 레벨) — 주인 결정 12-11, 뒤 둘은 Codex 리뷰로 보탬; 매일 작업 50라운드. 머지 뒤 주인 몫: ① `db push`(함수 본문·색인·cron만 바뀌어 push 전에도 깨지는 화면 없음) ② `runbooks/retention.md` 맨 끝 절 — 세기 → `retention_purge(true, p_batch => 2000000)`를 빈 결과까지 → `VACUUM FULL` 다섯 → 크기, Supabase 디스크는 대시보드에서. 받아들인 것: Server Clash 비교(0345)의 기지 이동·보호막은 최근 하루만 본다; 30일 넘은 랭크 기간을 다시 만들면 시작 레벨이 없다.
- **0393 (상회전 팀) — 머지(#758), 12-11 SQL Editor로 적용, 표 4·함수 6 있음을 읽어서 확인.** 12-11 같은 날 **Tools › Merchant builder**(`#/merchant-builder`; 옛 `#/trade-shop`도 열림)로 옮기고 Merchant tester는 보관(메뉴 줄 없음, `#/base-placement`는 간부에게 열림, 그 기하는 빌더가 씀). 멤버는 월·수·금 「못 옴」을 표시하고 확정(live) 계획에서 자기 팀·자리·좌표를 본다; `hive.plan`이 계획을 짜고, 접속 습관(11:40–13:00 서버 시각)은 간부·관리자만 — 기록이 없는 멤버는 「알 수 없음」(× 드묾이 아니다). 멤버 표와 팀 자리 표는 정렬·검색·필터(주인 규칙: 대시보드의 표는 모두). **실데이터로 안 봄:** `trade_war_candidates`는 간부 계정으로 화면에서 아직 안 열어 봤다(서비스 키는 설계대로 0행). 바깥 링(10칸, 16자리)은 주인 규칙이 아니라 추론(`log/2026-12.md`). 상회 위치는 클라이언트 `trade_post` 그룹 3에서 온 상수(`tradeShop/shops.ts`); 3레벨 셋은 주인이 게임에서 확인.
- **0392 값 견본 · 리포트 파서 1.1.0 — 둘 다 머지·적용, 백필 (12-11 확인함, 비밀 키로 읽음).** 0392(`command_payload_samples`, 관리자만, 30일): SQL Editor로 0391 번호를 달고 먼저 들어갔다가 #757이 0391을 가져가 주인이 기록을 0392로 고치고 main의 0391을 넣었다. 견본 백필: 맥 5,076건; Windows 메인 `live.db`(34.8 GB) — 첫 실행이 출력 없이 11-19에서 멈췄고(원인 모름) 다시 돌리니 exit 0, 응답 20,968·요청 28,089건, 8분 42초; 미니 PC(수집기 `…c4f8b3e9`, `C:/DW_data/live.db`·`iphone.db`, `DarkWar-iPhone` 작업 있음)는 12-11 16:20 EST 재시작이 새 코드, 견본이 들어오기 시작했고 끝난 출력은 미확인. 리포트 1.1.0 백필: 맥의 빠진 155건 다 들어감(185/185), Windows 메인 새 행 990+667, 미니 PC `push.mail` 12. Windows 메인과 맥은 수집기 ID가 같다(`…c001`) — 운영 DB에서 둘을 가르려면 `collected_from_server_id`·시각을 본다. 읽는 법: `runbooks/capture-sweep.md` 「값 견본」, `log/2026-12.md` 12-11.
- **0388 (소울 스톤 쟁탈전 = Furnace Fury 기록 화면) 머지됨 (12-11, #751; CI `db` 통과 = 손으로 고친 타입이 맞음).** `domain.al.his`(우리 전쟁 기록)·`domain.al.war.result`(시즌 그룹 결과)를 파서 1.0.0이 `furnace_fury_wars`에 전쟁 한 쪽당 한 줄(준비·시작·끝 시각, KO, 공·수, 승패, 출전 수, 점수, 부순 센터, 시즌 점수)로 넣고, `domain.al.war.member.score.his`(전쟁별 기여도)는 요청의 `flag`(= 전쟁 시작, ms)로 어느 전쟁인지 알아 그 게임일의 `furnace_fury_scores`로 넣는다 — 응답에는 전쟁이 없어서, 저널이 요청을 `_id`로 짝지어 `Observation.request`에 붙인다(새 장치 `request_log.with_request`, 60초 창; `registry.register(..., wants_request=True)`인 명령만). 12-08 기여도 50명이 그날 실시간 보드와 uid·점수 모두 같다(확인함, 저널) → 같은 전쟁. 읽는 함수 `furnace_fury_war_history()`는 있지만 **보는 화면은 없다**. **12-11 반영(미확인 포함):** 이 PC는 04:30 UTC에 Ingest·Sync를 재시작하고 세 명령을 backfill했다 — `furnace_fury_wars` 22줄(전투 11개 × 양쪽: 12-01 13:00 1, 12-08 04:00 3·13:00 6·22:00 1), 12-08 기여도 50명 중 46명은 이미 있던 줄과 같았다. Sync outbox에 남은 것·dead-letter 없음 = 프로덕션이 받았다(그래서 0388 `db push`도 된 것). 프로덕션 표를 직접 읽지는 않았다. **다른 Windows PC가 04:21 UTC 뒤에 Ingest·Sync를 재시작했는지는 미확인.** 09-29 읽기는 저널에 없어 복구 불가. `knockout`은 「정시 전에 결판」이지 승자가 아니다(12-08 22:00은 KO인데 수비 579가 이김). **남은 일:** 전쟁 기록 화면, 활동 멤버의 「소울 스톤 쟁탈전」 열이 보드가 있는 날 대신 `furnace_fury_wars`로 전쟁 수를 세기(0389 PR 머지 뒤). 「쟁탈전 시간대」는 0389 줄. 설정 쓰기 `domain.al.set.avoid.time`(본 슬롯은 04·13·22 UTC)은 범위 밖. `createtc`·`occupy`의 뜻은 모름(`raw`에만). `log/2026-12.md` 12-11.
- **시즈 시뮬레이터 — 0383·0385–0387·0390·0391 적용·백필 끝, 0394 PR(웨이브별 모델·행군 속도·팀).** `siege_member_lineups()` 2.7–3.1초(비밀 키로 읽어 확인함). 간부가 아직 저장 안 함(`siege_sim_data` 0행): 도구 › 시즈 시뮬레이터를 열면 게임 데이터로 채워지니 확인하고 저장. 게임은 2026-10-13부터 남의 `monthCardEndTime`을 0으로 보낸다 → 4번째 부대 근거는 0390 「4개 동시 출격」과 0391 월정액 테두리 20002·차량 40016(`player_pass_sightings`; 적용·백필 끝, 12-11 확인함: 641행·맥 아이폰 수집기만, 트리거 동작, CBFW 26명 진행 중; 번호가 운영에서 #755에 먼저 잡혀 있던 사연은 `runbooks/traps.md`). 0391 남은 주인 몫: Windows Ingest·Sync 재시작(미확인 — Windows 수집기 근거 0행). **0394 PR**: 모델을 웨이브별로 — 수비대는 매 웨이브 온전, 증원은 손실이 이어지고 30% 밑이면 전멸해 초당 0.9칸으로 귀환·재출격, 부대마다 「전멸까지 / 40·60·80% 밑에서 귀환」, 21웨이브 전 이동은 그 부대 속도로. 속도는 월드 행군 `speed` → `player_march_speeds`, 리더기 `siege_member_walks()`가 지도 최신 도시도 준다. Teams 탭: 지도에서 도시를 상자로 묶거나 거리로 나누고 「팀 안에서만」 최적화(팀은 멤버와 같이 저장). 12-10 백테스트 corr 0.888·중앙 오차 10.3%(전 모델 0.896·11.4%). 머지 뒤 주인 몫: ① `db push` 0394 ② 맥 `git pull` + `install-iphone-agent.sh`, Windows Ingest·Sync 재시작 ③ 맥 백필 `push.world.march.new`·`push.world.march.world.get.new`. 실데이터 미실행: 0394 리더기(pgTAP만), 시즈 밖 속도가 시즈 안과 같은지. 남은 것: 영웅 스킬은 모델에 없음(CP만; 개인 최적 모드는 PR 2), 보드는 누가 열 때만 옴(수집 계정 `dw-ui-worker` 루틴 필요). `log/2026-12.md` 12-10·12-11. **12-11 Events › Zombie Siege 탭(`#/zombie-siege`)과 연맹 Overview의 최근 시즈 줄**(마이그레이션 없음): 점수는 0383, 온라인은 0249 시즈 시작(없으면 보드 읽은 시각) × 0389(간부만). **버틴 웨이브·증원 열은 비어 있다** — 승격 안 된 `push.battle.round.batch`에만 있고 시즈가 담긴 저널은 맥 `~/dw-data/iphone.db`뿐이라 **맥에서 할 일**(주인 결정 12-11): 12-10 시즈로 그 명령을 판정·승격하고, `features/siege/data.ts`의 `wavesSurvived`·`reinforced`(지금 늘 null)를 채운다.
- **0381·0389 (활동 멤버, 참여 › Who to count on).** 0381 머지됨(12-10; `db push` 했는지 미확인 — 안 했으면 화면이 `member_activity` 없음 오류를 낸다). 0389 PR (12-11): `member_online_hours`로 「수도전 시간대」(13–16시 UTC)와 「쟁탈전 시간대」(고른 시작 1시간 전 ~ 전투 뒤 1시간; 시작 시각은 0388 `furnace_fury_wars`의 지난 4주에서 고르고 처음엔 우리 마지막 전쟁), 「소울 스톤 쟁탈전」(출전/열린 횟수) 열. 12-08 쟁탈전에서 직전 14일 중 그 시작 전후에 3일 이상 보인 멤버는 넷 중 셋이 출전, 나머지는 CBFW 6분의 1·ACE 약 절반(저널, 확인함); 다른 시작 시각 전후는 갈리지 않는다. 머지 뒤 주인 몫: `db push` 0389(0388 뒤) — 그 전엔 두 시간대 열이 오류 문구를 내고 판정은 그대로. `alliance-active-members-dbd9cc` 브랜치는 이 PR로 대체됨(0385 번호가 main 시즈와 겹쳐 0389로 옮김; 지워도 됨). 간부로 열어 CBFW 14일이 1회 추출(주력 65·활동 16·저조 3·휴면 7)과 비슷한지 본다. ACE 결투 보드가 리셋 직후에만 읽혀 결투일이 과소 집계됨(`log/2026-12.md` 12-10).
- **0380 (알람 @everyone·항목별 멘션, 게임 이벤트 목록, 게임 보드 Restore) PR (12-10) — 머지한 뒤 곧바로 `db push`.** 대시보드가 새 열(`schedule_events.ping`, `schedule_categories.ping_everyone`)을 읽으니, 배포(머지 후 몇 분)부터 push 전까지 Alarms 탭이 400. 주인이 실수로 지운 블랙골드 알람: 배포 뒤 Alarms › Boards › 「Game boards to restore」에서 Restore(보드를 지웠거나, 다음 읽기가 보드만 다시 만들고 항목은 떨어져 있을 때) 또는 목록 아래 「Hidden game entries」에서 Show again(항목을 숨겼을 때) — 어느 쪽이었는지는 프로덕션을 못 봐서 모름. Restore한 보드는 기본 설정이라 채널·Ping을 다시 넣어야 한다. 웹훅 `@everyone`이 실제로 푸시되는지는 미확인. `log/2026-12.md` 12-10.
- **0379 (선물 키 만료 → Discord) PR (12-10).** Gift Center 키가 만료(10006)되면 Discord가 연결된 멤버는 키의 연맹 채널에서 태그, 나머지(초대 링크 키·Discord 미연결)는 15분 모아 간부 채널에 이름 목록. DB가 보냄(`alerts-detect`). pgTAP 379만, 실제 전송 미확인. 머지 뒤 주인 몫: ① 두 Windows PC `dw-notify` 재시작(옛 것은 두 번 보냄) ② `db push` ③ 연맹마다 Settings › Notifications에서 **Gift Center key expired**·**… for officers** 켜고 채널 고르기(기본 꺼짐). `runbooks/gift-codes.md` 「0379」.
- **0378 (최소치 `both` 규칙, 스코어링 v13) PR (12-09).** 활동하는데 R1이라는 민원: 11-30 기간 R1 30명 중 14명이 바닥 하나만 놓쳐 R2에서 떨어짐(`log/2026-12.md` 12-09, `runbooks/rank-report.md` 「0378」). 머지 뒤 주인 몫: ① `db push` ② 어드민 › Rank tiers에서 "Which floors cost the step" = Both, 원하면 R2를 65%로(R1은 부재·최소치로만) ③ 해당 기간 Rebuild — v13 행이 새로 생기고 v12는 남는다. 기본값이 `any`라 ②까지는 아무 등급도 안 바뀐다.
- **0370–0375 머지·push됨, 0376(실행 겹침 방지) PR (12-07).** 상점 일일 보상: opt-in한 캐릭터를 매일 02:10 UTC부터 읽고, **Also claim**까지 고른 캐릭터는 받을 수 있는 것을 수령(출석 오늘 칸, 임무 1, 멤버 센터 주간·등급 0, 주간 골드) — 그 뒤 다시 읽어 결과를 남김. 임원은 Gift codes › **Store rewards** 스위치, 멤버는 계정 페이지 「Store daily rewards」(VN 키도 됨, Also claim은 기본 꺼짐), 웹 계정 없는 부계는 주인이 `site_daily_add_player(uid)` + `update internal.site_daily_players set claim = true`. 값의 뜻은 12-07 리셋 뒤 읽기 + 번들로 확인(`runbooks/gift-codes.md` 「0375」). 12-07 첫 실제 수령: 주인 부계 2명 × 5개 전부 `code` 0(확인함, 주인이 붙인 결과). `run_now`가 겹쳐 같은 수령이 한 번 더 나갔던 것을 0376이 막는다. 미해결: VN 본계는 02:10에 이미 받은 상태(VN 하루가 다른 시각에 바뀌는 듯, 미확인). 0370: 주간 WEB* 코드는 공식 사이트 뉴스에만 → Gift codes › **Website codes** 켜기, `internal.gift_site_posts`로 확인. 0371: Delete한 코드가 목록에서 사라짐.
- **`db push` 0364–0369 들어감 (12-04).** 0364–0367은 확인함 — 0367은 계정 페이지 쉴드 칸이 실데이터로 뜬 주인 스크린샷, 넷 다 공개 키로 PostgREST에 물어 마이그레이션마다 새로 만든 열·함수가 있음(방법은 `log/2026-12.md` 12-04); 0368·0369는 밖에서 구별되는 것이 없어 주인 보고(0368은 이미 있던 함수를 같은 이름·인자로 바꾸고, 0369는 `internal`만 건드림). 남은 것: ① 0365 게임 로그인 — 함수 `game-login`도 배포됨(확인함: GET에 `405 POST only`), 실제 스토어·Auth로는 미실행(`runbooks/game-sign-in.md` 「확인」 1–5) ② 0364 — 아래 줄의 재시작·백필 ③ 0366 Ctrl K 검색의 실데이터 속도 미확인(로컬 20만 행에서 15 ms 미만) ④ 0368·0369 선물 키 — push가 다른 연맹 아래 있던 키를 옮기고 농장 계정을 저장 ID로 넣었다(주인 보고, 수는 `runbooks/gift-codes.md`의 쿼리로).
- **쉴드 만료 알림 (0367, 12-04) — 설정 남음.** 머지·push 끝. 알림 설정 화면에서 On 칸이 가려져 켤 수 없던 것(#715)과 채널 테스트가 채널당 한 번뿐이던 것(#717)도 고쳐 배포됨(확인함, `deploy` 성공). 주인 몫: ① 두 Windows PC `dw-notify` 재시작 — 했는지 모름(옛 것이면 `shield_alert`를 pg_net과 **두 번** 보냄) ② Supabase Auth **Allow manual linking**(Discord로 로그인한 계정은 상관없음) ③ Settings › Operations › Discord notifications › Shield ending **On**(채널 `kill-day`는 골라 둠, 12-04 기준 꺼져 있음) ④ 계정 페이지 **테스트 보내기** → 폰 푸시. PR 2(관리자의 Discord 명단 매칭)는 아직 없음. `runbooks/shield-alerts.md`.
- **0364 — push 됨(12-04), 재시작·백필은 모름 (12-03, Capital Clash 서버별 창 · Server Clash 텔레포트).** 11-29 Capital Clash는 수집기 인스턴스가 꺼져 있어 **복구 불가**(간부 체크만 남음); 11-28 Server Clash 텔레포트는 잡혔는데 읽는 곳이 없었고, 다른 서버 수도의 시각이 우리 것으로 저장돼 11-14 창이 10분 일찍 끝났다. 주인 몫: ① `db push` 0364(끝) → ② 그 **뒤에** 두 Windows PC Ingest·Sync 재시작(파서 1.1.0이 `server_id`를 보냄; 거꾸로 하면 Sync 400) → ③ 이 PC에서 `dw-collector backfill --command get.king.info --table capital_clash_times`(26 GB 스캔; push는 다시 읽지 말 것). 확인: Capital Clash 11-14 끝 15:30:02, Server Clash 페이지에 11-28. 0353·0354는 프로덕션에 있다(주인이 돌린 쿼리, 0363까지 — 확인함). `log/2026-12.md` 12-03.
- **대시보드 리뷰 후속 — 실사이트 확인 남음 (11-25).** #672–#684 머지(확인함). 주인 보고(11-25, 미확인): `db push` 0347–0352, #677 `translate` 정리, Supabase 백업 확인 끝. 남은 것: 로그인 상태로 메뉴 편집·캘린더 카테고리·Site values 저장·Change history Undo·댓글 제한(0352)·CSP(지도·이미지·실시간), 데스크톱 Chrome 번역, 폰 사이드바 — 주인이 실사이트 확인을 건너뜀. `log/2026-11.md` 11-24·25.
- **메인 PC Ingest — 키 들어감, 경계 손실 고침 (11-24, 확인함).** 11-20부터 이 PC의 `.env`에 `DW_APS_ZSTD_KEY_FILE`이 없어 압축 응답을 전부 버리고 있었다(`aps_zstd_key_unset`; 11-18 "Windows Ingest가 키로 돈다"는 미니 PC 얘기). 11-24 00:10 EST 키(`C:\DW_data\aps_zstd_v1_key.txt`, 미니 PC와 같은 `sha256=e9ed2813695e`) + #669(파일 경계 재조립 이어가기)로 재시작, `aps_zstd_key_loaded` 확인. **남은 것:** ① 미니 PC `git pull` + Ingest 재시작(#669 적용) ② 이 PC 11-20~11-24 압축 응답 백필 — `backfill_aps.py`(미니 PC `C:\DW_data\aps\`)를 이 PC 링에 돌릴지 주인 결정. `.env`에 줄을 덧붙일 때 **파일 끝 개행이 없어 앞 줄에 붙었다**(`DW_DASHBOARD_URL=…cbfw.usDW_APS_…`) — 고쳤지만 `Add-Content` 전에 끝 개행을 확인할 것. `log/2026-11.md` 11-24, `traps.md`.
- **0346 대기 (11-21, 지도 타임아웃; 11-24에 0344→0346으로 번호 이동 — #664가 Black Gold의 0344와 main에서 충돌).** `map_atlas`의 `uids_old`가 `map_server_id is null`을 힙 필터로 걸어 서버의 모든 행을 읽고 있었다(`log/2026-11.md` 11-21). 0346은 부분 인덱스 하나(`world_city_old_rows_uid_idx`, 옛 행만이라 작음; 생성 중 SHARE 잠금으로 sync insert가 한 패스 대기). 주인 몫: ① `db push` → ② member로 580 지도를 몇 번 열어 타임아웃이 사라졌는지 → ③ `explain (analyze, buffers) select public.map_atlas(580)`에서 `CTE uids_old` 아래 `Filter: (map_server_id IS NULL)`가 없는지. **프로덕션 측정은 미실시**(세션이 `db query --linked`를 못 썼다); 로컬 144만 행에서 156/546 → 58 ms. 화면 문구는 PR 머지 시 deploy 잡이 배포.
- **맵 스윕(`goto-sweep`) — 보류 (11-18, 주인 결정, 확인함).** 코드는 #623으로 main에 있다(게임의 좌표 이동 창으로 566–588을 서버당 70점, 이동 한 번 11.2초, 전체 약 5시간). 8시간 예약 `DarkWar-MapSweep`은 11-18에 등록했다가 주인 요청으로 **지웠다**(작업 스케줄러에 없음 확인). 지금은 주인이 자기 BlueStacks 매크로로 맵을 훑는다. 다시 켜려면 관리자 PowerShell에서 `powershell -ExecutionPolicy Bypass -File .\scripts\windows\register-map-sweep.ps1`(이 PC는 실행 정책 미설정이라 `-ExecutionPolicy Bypass`가 필요). BlueStacks 창 제목에 `collector`가 있어야 가드가 그 인스턴스를 고른다. `runbooks/map-sweep.md`.
- **게임 데이터가 Lua 5.5 (11-18, 확인함; 11-19 갱신).** 1.250.672부터 datatable이 5.5(표식 `0xa8`, opcode 재번호). 고친 코드(PR #622)는 11-19에 `main`에 머지됐다. **11-19 `main`으로 다시 돌림(확인함):** 기기 클라이언트·번들 버전(`datatable 1645` 등)이 11-18 사본과 같아 `game-catalog`(steps 18,444)·`game-values`(game 175, estimated 59)·`game-names`(written 0)는 변화 없음, `game-event-guide`만 저널이 이틀치라 섹션 9 → 11. `game-icons`는 같은 팩이라 안 돌렸다. Production `game_season`은 2,241스텝(주제 2·3·4·6·8·10)으로 차 있다. 11-18에 그 브랜치로 `game-catalog`(`game_season` 주제 64개 확인)·`game-names`(새 이름 34, 임원 이름 5 보존 — 1,000행 잘림 버그도 같은 PR에서 고침)·`game-values`(game 175, estimated 59)·`game-event-guide`(가이드 3개 처음 생성, 비공개; 저널이 그날 것뿐이라 테마 9)·`game-icons`(1,056개)를 돌렸다. 듀얼 다른 요일 섹션은 캡처가 쌓인 뒤 `game-event-guide`를 다시 돌려야 채워진다. 다음 업데이트에서 `decode`가 `marker`/`opcode N`으로 실패하면 `C:\DW_data\lua55\README.md`(런북 "Lua 5.5 datatable").
- **이벤트 알람 배포됨 (11-15, 확인함; 자세한 것은 `log/2026-11.md` 11-15).** 0321–0327 적용, Alarms 탭 #597 배포, cron 셋 실패 0. **첫 디스코드 전송(Frankie 1, 11-16 01:30 UTC, 채널 `frankie`)의 결과는 아무도 안 봄** — 그 outbox 행의 `delivered_at`·`last_error`.
  - 두 번째 자기 연맹(`b9daa299…`)은 보드는 있지만 다가오는 항목이 0이라 알람이 안 나간다. 이유는 안 봄.
  - 주인에게 열린 질문: 시간대 선택 기본값이 서버 시각(08-16 사이트 전체 결정)인데 스펙 §8은 읽는 사람의 시간대; 감시 목록에서 Siege를 빼는 id 41008의 근거가 커밋 안 된 `plan/website-restructure-2026-11.md`뿐(프로덕션 달력 한 줄로 확인 가능).
- **탭 확인 6가지 (미실시, 주인 몫).** 탭 쿼리를 로그인 상태로 실 DB에 돌린 적은 아직 없다(§3). 1번은 주인이 직접 보기로 했다(11-15).
  1. 간부와 멤버 각각으로 `#/alarms`가 400 없이 열린다(시각 `.or()` 필터, 항목에 붙은 reminders).
  2. 간부로 부른 `alarm_deliveries`가 200을 돌려준다 — 첫 전송 뒤엔 그 항목의 행이 있다.
  3. 칩 하나 끄고 Save → `schedule_reminders.enabled`가 바뀐다(`db query --linked`로 본다).
  4. Send now → `once:` outbox 행이 생기고, Refresh 뒤 칩이 sent.
  5. 보드 저장이 `channel_is_ours`를 통과한다. 게임 이벤트 감시가 맞는 연맹에 보드를 넣는다.
  6. 숨긴 게임 항목이 다음 `alarms-calendar` 실행 뒤에도 숨겨져 있다.
- **알람 실제 시험 (Task 10 Step 3, 주인 몫, 미실시).** 시험용 역할(한 명만 보유)과 시험용 채널을 Zombie Siege 보드에 걸고, 다음 Siege나 Frankie에서 12시간/1시간/5분 알림이 오는지, 폰에 역할 푸시가 오는지, 두 시간대에서 시각이 맞는지 본다. 멘션은 보이는데 푸시가 안 오면 역할의 "Allow anyone to @mention this role"을 켠다.
- **0334 대기 — 순서가 있다 (11-18, 지도 연맹·이동·트럭).** ① 주인이 `db push`로 0334 적용 → ② 그 **뒤에** Windows Ingest·Sync 재시작(`collector-operations.md` 레시피). 거꾸로 하면 새 파서(world_map 1.7.0)가 `in_alliance`·`alliance_code`를 보내는데 DB에 열이 없어 Sync가 막힌다. 확인: 재시작 뒤 `world_city_snapshots`에 `in_alliance`가 찬 행, `world_truck_snapshots`에 `source_command = 'push.world.march.world.get.new'` 행, 566 지도에 연맹 랭킹. 미션 좌표(타일 그대로 복사)가 게임 좌표와 같은지는 **미확인** — 게임에서 미션 공유 링크 하나와 대조. `log/2026-11.md`. **11-19 재시작 뒤 Sync는 막히지 않았다(확인함, 저널 기준):** 로컬 outbox에서 `in_alliance`가 든 행 39,400개와 `march.world.get.new` 트럭 300개가 오류 없이 sent — sync는 모르는 열을 거르지 않으니 프로덕션에 0334 열이 있다. `schema_migrations` 기록과 위 화면 확인 셋은 안 봄.
- **0342 대기 (11-20, 연맹 페이지 설정).** 타워 레벨·"since" 시작일을 Settings › Display › Alliance page에서 정한다(연맹별 공유 설정 `alliance_trends`), Ranking·Against the server는 Activity 안으로. 주인이 `db push`로 0342 적용 전에는 **저장이 거부되고**(`not a per-alliance setting`) 화면은 기본값(35, 첫 캡처)으로 그대로 동작한다. pgTAP 342는 이 PC에서 못 돌림(미확인) — CI `db` 확인할 것. 둘러보기 빌드로는 우리 연맹만 봄, 남의 연맹 Activity는 화면 미확인.
- **0335–0340 프로덕션 적용 완료 (11-19 23:08 EST 무렵, 확인함).** 주인이 `main` `274205b8`에서 `db push --remote`로 여섯 개를 한 번에 적용했다(`Finished supabase db push.`). 푸시 직전 `migration list --linked`에서 원격은 0334까지였고 0337은 비어 있었다 — 번호가 둘이던 동안(#646으로 이벤트 설명이 0338로 옮겨짐) 잘못 들어간 것은 없다. 그 뒤 Ingest·Sync를 §4-2 레시피로 재시작(프로세스 시작 23:07:53·23:08:01, 옛 워커 없음, `sync.start`와 새 파일 ingest 확인).
  - **남은 확인(미실시):** 로그인 한 번 → `shop_pack_offers`에 줄, Packs 탭에서 배틀패스가 값과 함께 8개 안팎. 0338(이벤트 설명 카드)·0339(hive 앵커 재설정)·0340(떠난 미션이 목록에서 빠짐)도 화면에서는 안 봄. 0337 pgTAP은 Windows PC에서 못 돌렸지만(PostgreSQL 17 없음) **11-20 맥에서 전체 통과(확인함: 마이그레이션 336개, 파일 232개, 실패 0, 13초)**, CI `db`도 초록. 두 팩짜리 패스의 트랙 대응은 추론(미확인), 데일리 패키지 4단계는 여전히 임원 선택 — `log/2026-11.md`.
  - **이 PC에서 `db push` 하는 법:** supabase CLI가 설치돼 있지 않고 실행 정책이 `npx.ps1`을 막는다 → `npx.cmd supabase …`. 이 CLI 버전은 기본 대상이 로컬 스택이라 `--remote`가 필요하다. 링크는 11-19에 함(`link --project-ref`는 URL이 아니라 20자 ref).
- **Windows 수집기 — 11-19 재등록·재시작 (확인함).** 11-19 01:45Z ingest가 `database is locked` 하나에 죽고 16시간 안 살아났다(#628·#631로 고침, `log/2026-11.md`). 주인이 13:21 EST에 `register-tasks.ps1`로 네 작업을 `main` `4580bb37`로 재등록, Sync만 #631 뒤 13:37 EST에 `a3ea389d`로 재시작. 넷 다 로그온+**시간** 트리거, `NextRunTime` 있음 — 죽으면 5분 안에 되살아난다(전엔 반복이 무장 안 돼 있었다). 크래시 구간 파일은 전부 들어갔고 outbox 0 대기·0 dead. 체크아웃에 남아 있던 다른 세션의 커밋 안 된 대시보드 변경(이벤트 가이드 Guides·Duel scores 탭 삭제)은 11-19에 브랜치 `feat/event-guide-drop-guides-scores`로 옮겼다(확인함, 검사 통과). 역분석 작업물 `analysis/`·`tools/`(Ghidra 등, 1.3GB)는 Ghidra가 열려 있어 저장소 폴더에 그대로 두고 `.gitignore`로 막았다. 반영하려면 `git pull`만으로는 안 된다(editable install) — `collector-operations.md` §4-2. **재시작 전에 `git -C C:\darkwar-platform branch --show-current`가 `main`인지 본다**(11-19에도 한때 `feat/hive-map-zoom-size-rank`였다).
- **Windows 두 대 다 — 11-20.** 메인 PC(`June_PC_home`, collector `…c001`)는 11-18 deps PR 뒤 `uv sync`가 안 돌아 Ingest·iPhone이 `No module named 'zstandard'`로 하루 죽어 있었다 → 11-19 20:51 EST 관리자 PowerShell에서 `register-tasks.ps1` + `register-iphone-task.ps1 -Start`로 고침(다섯 작업 revive 트리거 있음). 0337 푸시 전에 dead_letter로 떨어진 `shop_pack_offers` 41건은 `retry-outbox --dead-letters`로 992건 전부 재전송(failed=0). **여러 계정 라벨**: 캡처는 원래 머신 전체(dumpcap)라 BlueStacks 인스턴스 전부 들어오지만 `collected_from_server`가 580 상수였다 — 이제 `--follow-login-server`가 TCP 연결마다 로그인 서버를 기억해 계정별로 라벨하고, `register-tasks.ps1`의 Ingest가 그 플래그로 뜬다. **머지 뒤 두 PC 모두 재등록해야 적용**(ingest 재시작 전에 로그인한 연결은 다음 재접속까지 580). **11-24 추가(확인함):** 그래도 세 인스턴스 중 580만 보였다 — 게임 포트가 서버마다 8100+번호라(579 → 8679, 629 → 8729) `tcp port 8680` 필터와 리더가 나머지를 버렸다. 고침은 포트 범위(`GAME_PORTS`, dumpcap `portrange 8600-8899`); **머지 뒤 두 PC 다시 `register-tasks.ps1`**, 확인은 `raw_observations`에 579·629 라벨 행. `traps.md` 「게임 포트는 서버마다」.
- **맥**: `git pull` + `install-iphone-agent.sh`(체인이 옛 체인을 먼저 죽임, #551). **VM(GCE `dw-emu-test`)은 맥에서만 닿는다** — Windows엔 gcloud도 SSH 항목도 없다.
- **머지 안 된 것 (11-20 워크트리 정리 때 확인함).** 머지·클린 워크트리 30개는 지웠다. 남은 것: 브랜치 `llm-features-design`(0322, 보류), `immigration-tab-analytics`(대시보드 2커밋, PR 없음), `supabase-storage-overflow`(0317 아레나 보드 60일 — **0317은 main에서 `player_squad_power`가 씀, 새 번호로**), `cloud-alliance-help`(tcpdump 그룹 종료, 1커밋). 커밋 안 된 파일: `setup-minipc.ps1`, `direct-send-feasibility.md`, `gift-redeem.user.js`+테스트+`gift-codes.md` 수정(각각 `4gb-…`·`angry-gould`·`gift-code-redeem-…` 워크트리).

## 3. 실데이터로 한 번도 안 돌린 것

각 항목은 이후 PR로 바뀌었을 수 있다 — 확인되면 이 줄을 지운다.

| 항목 | 마지막으로 안 것 | 위치 |
|---|---|---|
| `dw-cloud` 감시(패킷 침묵 → 재실행)와 설치 스크립트 | 11-08: "VM에서 한 번도 실행 안 했다". 11-11에 에뮬에서 수동 검증은 함 | `cloud-unattended.md` §8 |
| 연맹 도움·기술 기부·선물 수령 루틴(#591) | 코드 있음, **실계정 무인 운영 미확인** | `cloud-actions.md`, ADR-0003 |
| 알람 전송(pg_net POST) 경로 | 로컬·CI에서 돌릴 수 없다. 11-15 푸시 뒤 cron은 성공하나 보낼 행이 아직 없었다. 첫 시도 11-16 01:30 UTC | `0322`–`0327`, `log/2026-11.md` |
| 알람 탭의 쿼리 | 11-15 배포됨. 로그인 상태로 연 적 아직 없음(§2 탭 확인) | `apps/dashboard` Alarms 탭 |
| 웹훅이 "Allow anyone to @mention this role" 없이 역할을 알릴 수 있는가 | 모름 (스펙 §4). 주인의 실제 시험에서 가려진다 | `docs/superpowers/specs/2026-11-14-event-alarms-design.md` |
| 업데이트 신호 필드 이름 | **추측** (11-04 로그인 응답엔 `picVer`뿐) | `watchdog/update_signal.py` |
| 아이폰 조각 교대 틈 수정 | 10-13: "실제 폰에서는 미확인" | `log/2026-10.md` |
| 데스크톱 앱 두 번째 머신 설치 | 개발 머신 한 대만 성공 | `log/2026-09.md` (09-11) |
| `dw-capture` 재접속 멈춤 | 원인 미확인 (계측만 있음) | `log/…-tail.md` |
| `arena_matches` writer 없음 | 08-03에 로컬 0건 확인, 프로덕션 미확인 | `capture-backlog.md` |
| `goto-sweep` 무인 반복(566–588 전체 회차) | 11-18: 582–586에서 110점 시험만, 전체 회차 없음(보류, §2). 거절되는 서버 유무 모름 | `runbooks/map-sweep.md` |
| 잠긴 저널 재시도(ingest `LOCKED`, sync `sync.journal_locked`) | 11-19: 진짜 잠금으로 테스트만. 재시작 뒤 라이브에서 잠금 아직 없음 | `collector-operations.md` §4-3 |
| 시간 트리거가 죽은 작업을 되살림 | 11-19: 등록·`NextRunTime`까지 확인. 실제로 죽은 작업을 살린 적은 아직 없음 | `register-tasks.ps1` |
| 기존 스와이프 스윕(`dw-ui-worker sweep`)의 줌 | 11-18: BlueStacks 터치가 프로토콜 B라 `zoom.py` 핀치 무효 | `traps.md` |
| 아이폰(iOS) 클라이언트의 APS zstd 키 | 모름. Android APK에서만 뽑았다. 맥 `.env`에 `DW_APS_ZSTD_KEY_FILE`이 없으면 그 체인은 압축 응답을 버린다 | `C:\DW_data\aps\README.md` |
| 게임 로그인 Edge Function(`game-login`) | 12-04: 단위 테스트·pgTAP 365만, 배포는 됨. 실제 스토어·Auth로 미실행(자리표시자 주소는 Auth가 형식만 봄 — 소스 확인) | `runbooks/game-sign-in.md` |
| 쉴드 알림: 웹훅 **사용자** 멘션 푸시, `linkIdentity` 왕복, 지도 쉴드 값의 신선도 | 12-04: 계정 페이지는 실데이터로 뜸(주인 캐릭터 "쉴드 8 Dec 20:07까지 · 11분 전 확인", Discord 연결 표시 — 주인 스크린샷). 테스트 보내기·실제 알림은 아직 | `runbooks/shield-alerts.md` |

## 4. 문서가 서로 어긋난 곳

- `cloud-actions.md` 첫 줄 "아직 루틴 코드로 만들지 않았다" ↔ #591이 `ui_worker` 루틴을 넣음.
- ADR-0002의 "송신 코드 없음"은 11-10 핸드셰이크 스파이크(로그인 서명, 능동 경로 no-go; `docs/superpowers`/plan 커밋 `39980601`·`80f820ba`)와 ADR-0003 이후 다시 읽어야 한다.
- `game-data.md`의 "연맹 밖 플레이어" 절은 ADR-0002 **이전** 조사다(문서에 주의 문구 추가함).

## 5. 머신 지도

| 머신 | 돌리는 것 | 메모 |
|---|---|---|
| Windows `C:\darkwar-platform` | Capture(dumpcap) · Ingest · Sync · Notify 작업 스케줄러. `DarkWar-iPhone`은 11-19 기준 **등록 안 됨** | 재시작: `Stop-ScheduledTask` → 명령줄 패턴으로 체인 kill → `Start-ScheduledTask`. 죽으면 시간 트리거가 5분 안에 살림 — `NextRunTime`이 비면 안 산다. 한 번 `uv run` 재동기화가 상시 작업을 죽인 적 있어 `--no-sync`([traps.md](runbooks/traps.md)) |
| Mac | 아이폰 에이전트, 개발 | pgTAP 전체 가능(`mac-setup.md`, Docker 없음). 캡처·로컬 스택·`db:types`는 Windows/CI |
| GCE VM | 에뮬레이터 + `dw-cloud` (예정) | `DW_COLLECTOR_ID`는 Windows와 달라야 함(하트비트 upsert 키) |
| CI | `web`·`guard`·`db`·`deploy` | **`db` 잡을 읽고 머지**(CLAUDE.md) |

## 6. 최근 2주 (자세한 것은 `log/2026-11.md`)

- 11-20 `main` 상태 점검·워크트리 정리·0335–0340 pgTAP 맥 통과; 0337 번호 중복(#645)·hive 도구 모음(#646)·홈 hive(#643)·맵 hunt 탭(#644) 머지 — `log/2026-11.md`

## 7. 어디를 읽을지

| 알고 싶은 것 | 문서 |
|---|---|
| 요구사항 | `DarkWar_Platform_Technical_Specification_v1.0.md` |
| 결정 | `docs/adr/` (0001~0003) |
| 함정 | `docs/runbooks/traps.md`, CLAUDE.md "Traps" |
| 마이그레이션 / 명령 승격 절차 | 스킬 `new-migration`, `promote-command` (`.claude/skills/`) |
| 자동 가드(legacy·PCAP·.env 차단, 번호 검사) | `.claude/hooks/guard.mjs`, `.claude/settings.json` |
| DB가 느릴 때 | `docs/runbooks/db-performance.md` |
| 수집기 운영 · 클라우드 | `collector-operations.md`, `continuous-collection.md`, `season-4-capture.md`, 맵 스윕 `map-sweep.md`; `cloud-unattended.md`, `cloud-actions.md` |
| 주간 자동 점검(CI·마이그레이션·handover 신선도) | `docs/runbooks/scheduled-routines.md` |
| 일지 | `docs/log/2026-08.md` … `2026-12.md` |
| 옛 TODO 목록(08-02, 낡음) | `docs/log/2026-08-and-earlier-tail.md` |
| 작업 방식 | `docs/runbooks/working-agreements.md` |

## 8. 이 문서를 쓰는 규칙

- 120줄을 넘기지 않는다. 넘으면 항목을 `log/`로 보낸다.
- 새 항목은 **확인함/미확인**을 적는다. 모르면 "모름"이라고 쓴다.
- 일이 끝나면 §3·§4의 줄을 **지운다.** 사연은 `docs/log/YYYY-MM.md` 맨 위에 새 항목으로 쓴다.

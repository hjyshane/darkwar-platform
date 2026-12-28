# 런북: 발견 스윕 캡처

> 무엇을 아직 찍어야 하는지는 `docs/capture-backlog.md`에 우선순위와 시점
> 제약까지 정리돼 있다. 이 문서는 *어떻게* 찍는지를 다룬다.

목적은 데이터 수집이 아니라 **프로토콜 발견**이다. 화면을 한 번에 넓게 열어
미확인 커맨드의 shape을 `schema_observations`에 쌓아두면, 이벤트·시즌·전투
리포트 프레임워크(§13/§14/§15)를 만들 때 새로 캡처하러 돌아가지 않아도 된다.
스펙 §26.1이 "새로 찍어야 한다"고 나열한 14개 캡처의 상당 부분이 이 방식으로
대체된다.

## 값 견본 — 다른 PC가 잡은 명령의 값 보기 (0392)

`schema_observations`는 키와 타입만 갖는다. 값은 잡은 PC의 저널에만 있어서, 12-11에
Windows에서 연 소울 스톤 기록 화면을 맥에서는 판정할 수 없었다. 0392부터 수집기가
**행이 하나도 안 나온 응답**(모르는 명령, 또는 파서가 건너뛴 변형 — `rank.get` 18번 보드,
시스템 메일)과 **마스킹된 요청**을 명령·`type`별로 하루 5건까지 `command_payload_samples`에
올린다. 관리자만 읽고, 30일 뒤 지워진다. 규칙은 `services/collector/src/dw_collector/samples.py`.

- **안 올라가는 것:** 이름에 로그인·계정·결제·인증 단어가 든 명령, 채팅(`al.msg`·
  `chat.room.send` 등 — 이 경로로 오는 건 본인이 친 글과 비공개 방뿐), `push.mail`·메일함
  페이지 밖의 메일 명령, 플레이어가 보낸 메일 중 연맹 메일(type 45·111)이 아닌 것(개인 쪽지일
  수 있다 — 메일함 페이지에선 그 메일만 빠지고 `_withheld`에 개수가 남는다).
- **올라가는 메일:** 시스템 메일(보낸 사람 없음)과 연맹 메일. 전투·정찰 리포트는 견본도 아니고
  올라가지도 않는다. 로컬 저널의 `battle_report_ingests` 행으로 전부 남는다(0459).
- **예전 트래픽:** 머신마다 `uv run dw-collector sample-backfill --db <저널>` 한 번(기본 30일,
  같은 하루 5건 한도를 실시간 경로와 나눠 쓴다 — 다시 돌려도 늘지 않는다).

읽기(비밀 키 또는 관리자 로그인):

```sql
select captured_at, direction, bucket, payload
  from command_payload_samples
 where source_command = 'domain.al.war.member.score.his'
 order by captured_at desc limit 5;
```

요청과 응답은 같은 시각·같은 `_id`로 짝짓는다(`payload->>'_id'`).

## Wireshark를 함께 켤 것인가

**발견 세션에서는 켠다.** Npcap은 같은 어댑터에 여러 캡처 핸들을 허용하므로
`dw-capture`와 동시에 돌려도 서로 패킷을 뺏지 않는다.

이유는 하나가 결정적이다 — **pcap은 디코드에 실패한 바이트까지 보존하지만,
저널은 디코드에 성공한 것만 남긴다.** 이 프로젝트에서 디코더 버그를 두 번
찾았는데(블로킹 `sniff()`를 순회한 것, 프레임 경계 오탐), 그때마다 pcap이 있었기
때문에 고친 뒤 **다시 스캔**할 수 있었다. 라이브 캡처만 돌렸다면 그 프레임들은
복구할 수 없었다. 실제로 pcap 하나에서 파서 3개분의 fixture가 나왔다.

부수적으로 통제 실험도 된다: 같은 시간·같은 조작에서 Wireshark에는 있는데
라이브에는 없는 커맨드가 있다면 라이브 캡처가 유실하고 있다는 증거다.

**정기 수집에서는 켜지 않는다.** 파서가 안정된 뒤에는 pcap을 쌓을 이유가 없고,
§11.5는 PCAP 보존을 로컬 14일로 잡는다.

설정: 캡처 필터(디스플레이 필터가 아니라)에 `tcp portrange 8600-8899`(서버마다 포트가 다르다, 8100 + 서버 번호 — `traps.md`), 저장은 pcapng
(우리 리더는 pcapng만 읽는다). 파일은 `C:\DW_data`처럼 저장소 밖에 둔다 —
계정 UID와 세션 서명이 들어 있다(§5.2).

## 규칙

- **한 번의 캡처를 계속 켜둔다.** 화면마다 끊지 않는다. 10~20분 한 세션.
- **각 화면은 닫고 다시 연다.** 이미 열려 있으면 캐시돼 요청이 안 나간다.
- **VPN은 끊는다.** 켜져 있으면 물리 어댑터에 암호화된 UDP만 보인다.
- 순서대로 진행하면 `_id`가 증가하므로 나중에 시간순 상관이 가능하다.
- 이름만 있고 UID가 없는 화면은 **개인 귀속에 쓸 수 없다**(이름은 바뀌므로).
  그래도 캡처해 둘 가치는 있다 — shape을 알면 판단할 수 있다.

## 목록

시작: `uv run dw-capture` (그대로 두고 게임으로 전환)

### 1. 로그인 흐름 (§26.1 `01_announcement_login`)
게임을 **완전히 종료하고 재시작**한다. 로그인 직후 공지·이벤트 초기 payload가
한꺼번에 흐른다. 여기서만 보이는 커맨드가 많다.

### 2. 연맹
- 멤버 목록 ← `al.rank` (확정, 로스터)
- 멤버 목록에서 **개인 프로필** 몇 명 ← `get.new.user.info`, `get.user.info.multi`
- **기여 / 지원 탭** ← `al.show.help`(UID 있음) 그리고 기여 탭에 별도 커맨드가
  있는지 확인하는 것이 이 세션의 핵심 목표
- 연맹 랭킹 — 로컬과 크로스서버 둘 다 ← `alliance.rank`
- 다른 연맹 정보 열기 ← `get.al.info`
- 연맹 공지 / 가입 신청 목록 / 투표
- 연맹 보스, 연맹 결투(duel), 선전포고 화면
- 연맹 창고 / 복지 / 레드패킷 / 기술(science)

### 3. 랭킹
- 플레이어 전투력 순위 ← `server.rank` (확정, 크로스서버)
- 킬 순위, 그 외 순위 탭 전부 (각 탭이 다른 커맨드일 가능성이 높다)

### 4. 아레나
- 아레나 랭킹 ← `user.get.arena.info` (확정, Top100)
- 주간 매치업, 방어 편성 화면

### 5. 이벤트 (§26.1 이벤트 5종)
- 이벤트 탭 목록
- 진행 중인 이벤트의 **랭킹**
- 이벤트 보상 tier / 목표 달성률
- 메일함 — 이벤트 정산 메일이 있으면 열기

### 6. 시즌 (활성일 때만, §26.1 시즌 6종)
- 시즌 개요 탭
- 지도를 **팬(pan)** 해서 몇 화면 이동
- 시즌 건물 하나 열기
- 수령/기여 동작

### 7. 전투 리포트 (§26.1 전투 3종)
- 전투 리포트 목록에서 **리포트 하나 열기**
- 가능하면 수집 계정에 **리포트 공유**해보기 (§5.3의 미확정 항목)

종료: PowerShell로 돌아와 Ctrl+C → `uv run dw-collector sync`

## 세션 후 확인

무엇이 새로 발견됐는지 (Windows, 저널 기준):

```powershell
uv run python -c "import sqlite3,sys,json; c=sqlite3.connect(sys.argv[1]); [print(f'{n:4d}  {k}') for k,n in c.execute('select source_command, count(*) from raw_observations group by 1 order by 2 desc').fetchall()]" C:\DW_data\collector.db
```

sync 후 shape까지 보려면 (WSL, 로컬 스택):

```bash
curl -s "http://127.0.0.1:54321/rest/v1/schema_observations?select=source_command,fingerprint,sample&order=source_command" \
  -H "apikey: $KEY" -H "Authorization: Bearer $KEY" | python3 -m json.tool | head -80
```

`sample`에는 **값이 아니라 타입 스켈레톤만** 들어간다. 그래서 이 테이블을
브라우저로 열어도 UID·세션 자료가 새지 않는다. 파서를 만들 때 필요한 정보는
그 shape이다.

## 판정 기준

발견된 커맨드를 파서로 승격할지 결정할 때:

- **UID가 있는가?** 이름만 있으면 개인 귀속 불가(개명 때문). 연맹 집계로만 쓴다.
- **집계인가 개인별인가?** 연맹 총량을 개인에게 나누는 것은 FR-SEA-008 위반이다.
- **`measurement_type`은 무엇인가?** 직접 관측이면 `observed`, 다른 소스와
  결합해 추론했으면 `calculated`, 추정이면 `estimated`.

승격은 `docs/legacy-triage.md`의 큐와 같은 규칙을 따른다 — 파서 1개당 PR 1개,
살균 fixture와 replay 테스트 필수.

## 이미 판정한 커맨드

UID가 있다는 것만으로 승격하면 안 된다. 아래는 payload를 열어보고 내린 판정이며,
둘은 **필드 존재를 확인한 뒤에 의미가 다름을 발견해 되돌린 사례**다.

| 커맨드 | 판정 | 근거 |
|---|---|---|
| `get.daily.alliance.donate.rank` | **승격** | `{uid, score, updateTime}`. 개인 귀속이 명확 |
| `get.week.alliance.donate.rank` | **승격** (2026-08-01) | 주간 기부는 **별도 커맨드**다 — 일간의 `type`이 아니다. payload는 일간과 완전히 동일한 `{uid, score, updateTime}`이고, 같은 캡처에 37초 간격으로 들어온다. 라벨 대조: 화면 상위 3명이 Bored101 86,440 · VINA ăn cướp 80,820 · R3HAB 80,640이고 payload와 이름·순서가 일치. 듀얼과 달리 **양쪽 보드 모두 우리 연맹만** 담는다(90·83명 전원이 같은 캡처 `al.rank` 94명 안, 바깥 0명) — 그래서 `alliance_name` 필터가 필요 없다. 파서는 일간과 공유하고 **기간은 커맨드 이름에서** 온다. 마이그레이션 0029 |
| `al.battle.rank.info` | **승격** | `{uid, name, score}`. `type` 0=일간, 1=주간, 2=라운드 총합(4라운드) — 2026-08-01 라벨 캡처로 전부 확정. 0·1은 **상대 연맹 선수도 포함**(165 = 우리 93 + 상대 72), 2는 우리 연맹만(94). `alName`으로 구분. 파서는 2026-07-30에 작성됐으나 푸시되지 않아 다른 머신에서 보이지 않았고, 그 사이 두 문서가 "미승격"으로 잘못 적었다. 2026-08-01 리베이스 후 머지. `variant`는 라벨 캡처로 확정돼 `contribution_type` 세 개로 나뉘었다(0028) — 백로그 0번은 이것으로 닫혔다 |
| `kill.rank` | **승격** | `{uid, armyKill, rank}`. `server.rank`가 주지 않는 킬 |
| `al.show.help` | **거절** | UID는 있지만 **지원을 요청한 사람**이다. `senderId`가 1~2개뿐이고 대부분 `senderId == recvId`, `nowcount/maxcount`는 몇 명이 도왔는지만 알려주고 **누가** 도왔는지는 없다. `todayHelpPoint`는 수집 계정 자신의 값. "지원 기여도"로 만들면 실제로는 요청 횟수를 보여주게 된다 |
| `rank.get.by.range` | **거절** | 엔트리 필드가 `power`인데 **`type`마다 값이 다르다**. 같은 플레이어가 66.5M / 7.09M / 4.73M / 1.93M이고 실제 총 전투력(314M)과는 어느 것도 일치하지 않으며 4개 합(약 8천만)도 총합이 아니다. 즉 `power`는 그 랭킹 종류의 지표다. `player_snapshots.power`에 넣으면 전투력을 4분의 1로 오염시킨다. 크기 순서는 `45 ≥ 49 ≥ 79 ≥ 80`으로 일관(79명 중 72명)해 계층 구조는 있으나, 각 type이 무엇인지는 미확정 |
| `al.battle.week.result.info` | **거절** | 점수는 있으나 **이름만** 있고 UID가 없다 |
| `get.alliance.boss.activity.info.new` | **재캡처 필요** | `dmgRecordArr`가 `{diff, dmg}`뿐이고 `memberDamageArr`는 이 캡처에서 비어 있었다. 보스전 진행 중에 다시 캡처하면 개인 귀속 여부를 판정할 수 있다 |
| `push.share.msg` | **재캡처 필요** | 채팅 채널이며 이 캡처에서 `msg`가 비어 있었다. 리포트를 **수집 계정으로** 공유받는 순간을 캡처해야 §26.1 `01_report_share_receive`가 채워진다 |
| `push.mail` | **유망 — 아직 미확인** | `fromUser`/`toUser`가 UID이고 `contentsArr`가 본문. §6.2 계정 연결이 기다리던 인게임 메시지 경로일 가능성이 높다. 수집 계정으로 메일을 받으면서 캡처해 확인한다. **2026-08-01: `re-capture.pcapng`에 `push.mail`이 0건이다** — 인수인계가 이 캡처에 메일 수신이 있다고 적은 것은 사실이 아니었다. 여전히 "메일이 도착하는 순간"을 찍어야 한다 **2026-09-27: 확인됨 — 메일이 도착하는 순간 서버가 푸시한다.** 게임이 켜진 채로 전투가 끝나자 A팀 Black Gold 리포트(type 147)가 21:53 `push.mail`로 수집 계정에 들어왔다 — 인박스 목록(`chat.get.system.mails`)은 한 번도 요청되지 않았다. **type 147만 승격(파서 black_gold_report `normalize_pushed`)**, 나머지(플레이어 간 메일 포함)는 저널에 raw로만 남는다. 푸시 사본과 인박스 사본은 같은 키로 합쳐진다 |
| `get.new.user.info` | **승격 완료 (판정 2026-08-11 · 파서 1.1.0, 2026-08-12)** | **전투력 6분할이 여기 있다.** `buildingPower`(건물)·`sciencePower`(테크)·`armyPower`(부대)·`heroPower`(영웅)·`modCarPower`(개조차)·`petPower`(펫), 그리고 `power`(총합)·`playerMaxPower`. 로컬 저널 최근 400행에서 **서로 다른 플레이어 97명, 여섯 필드가 97/97 전원 존재**, 타입 전부 `int`. **20명 표본에서 여섯 합 == `power`가 20/20 정확히 일치**(오차 0) — 즉 총 전투력의 완전한 분해다. `get.user.info.multi`(프로필 열기)에는 이 숫자가 **없다**: 그쪽은 `power`·`maxPower`·`maxHeroId`·`migratePower`·`mainBuildingLevel`뿐이다. 저널엔 최근 2,176건이 디코드돼 있으나 판정 시점엔 컴포넌트를 차트가 읽는 테이블에 쓰는 파서가 없어 Supabase에 한 건도 없었다 — 재캡처 불필요. **1.1.0이 여섯 행을 `player_component_power_snapshots`로 승격했다**: `heroPower`/`petPower`는 기존 `hero_power_total`/`pet_power_total`(0018이 보드 45/79와의 등치를 고정), 나머지 넷은 0109의 신규 등록 행. 백필은 머지 후 수집기에서 `renormalize → retry-outbox --already-sent → sync` |
| `dragon.assign.player.info` | **승격 완료 (2026-09-27 · 파서 1.0.0, 0178)** | Black Gold 참가 신청. 게임 내부 이름이 `dragon`이라 영어 이름으로는 검색되지 않았다. 신청 여부와 상관없이 연맹원 **전원**(71명)이 온다. `teamIndex` 1=A, 2=B(없으면 무소속), `state` 1=선발, 2=교체, 0=미배정 — 09-27 화면 기준 팀마다 state 1이 정확히 20명(선발 정원). `timeIndexRecord`("2;3")는 신청한 시간대로 보이나 **미확인**, `battleWillingness`/`battleWillingness2`는 의미 모름 — 둘 다 wire 값 그대로 저장 |
| `dragon.battle.history` | **승격 완료 (2026-09-27 · 파서 1.0.0, 0178)** | 팀별 결과 25건, 2026-04-19부터. `battleTime`=전투 **종료** 시각, `state` 2=승/3=패(25건 모두 점수 비교와 일치), `userNum`=실제 입장 인원(오늘 B팀 21명). **`enemyAllianceId`는 우리 연맹 id다**(가진 24건 전부) — 상대 id로 쓰지 않는다. 팀 `score`는 선수 점수 합이 아니다(382,529 vs 4,978,293) |
| `chat.get.system.mails` | **승격 완료 — type 147만 (2026-09-27 · 파서 1.0.0, 0178)** | Black Gold 전투 리포트 메일. `contentsLocal`(JSON 문자열)의 `obj.scoreInfo`에 **양 진영** 참가자 전원의 uid·점수·세부 5종(kill/occupy/firstOccupy/collect/escort, 합=score)이 있다 — 실제 참가자 명단 자체. ~~참가자에게만 오므로 수집 계정이 속한 팀의 리포트만 보인다~~ **틀렸다(2026-09-27 정정): 연맹 메일이라 전 멤버가 양 팀 리포트를 다 받는다.** 빠지는 이유는 인박스가 최신순 20개씩 페이지로 로드되기 때문 — 오래된 리포트는 스크롤해서 그 페이지를 불러와야 수집된다. 캡처가 머신 전체라 같은 PC의 다른 계정(09-16 WonderingDuck)이 메일함을 열어도 들어온다 → 수신자마다 메일 uid가 달라서 키는 리포트 내용으로 잡는다. type 148은 개인 보상 메일, 나머지 타입은 무시 |
| `dragon.activity.info` | **승격 완료 (2026-09-27 · 파서 1.0.0)** | 로그인·이벤트 창 열 때마다 온다. 전투가 끝난 팀에만 `resultInfo`(양측 score·userNum·result 1=승/2=패)가 붙는다 → `black_money_battle_snapshots`에 history와 같은 모양으로(result→state 2/3) 기록. 09-27 B팀은 history와 전 컬럼 일치. A팀 결과는 **이것으로만** 들어왔다(아무도 history를 다시 안 열었다). 우리 연맹 = 두 팀 매치업 모두에 나오는 연맹. `vsInfoArr`는 history와 달리 상대의 **진짜** allianceId를 준다 |
| `init` | **승격 완료 (2026-10-02 · 파서 1.0.0, 0205)** | 로그인 응답. **로그인한 그 계정 하나**의 전체 상태라 다른 명령과 성격이 다르다. 캡처가 머신 전체라 같은 PC에서 로그인한 계정은 다 들어온다(본계정 WonderingDuck 23회, 수집 계정 39회). live.db의 62건 전부에서: `user.uid`(숫자 문자열)·`user.serverId`가 계정, `items[]`는 `itemId`(숫자 문자열, 로그인 안에서 유일)→`count`(int), `building_new[]`는 매번 53개·`bId` 유일·`lv` int(`pId`는 부지라 중복), `heroEquips[]`는 `heroId`가 장착 안 된 장비에서 빠진다(5,927 중 5,335), `heroIntensifys`·`modCarEquipArr`는 항상 int 쌍. `science_new[]`(연구 트리)도 항상 `{itemId, level}` int 쌍, 136~248개. 62/62 파싱. **`account_state_snapshots`는 캐릭터를 클레임한 본인과 관리자만 읽는다**(다른 멤버·임원은 못 본다), `raw`는 파서가 읽는 부분만 — 연동 계정 이름·메일·구매 기록은 저널 밖으로 안 나간다 |
| `al.fight.act.info` · `al.fight.act.member.score` | **승격 완료 — Furnace Fury (2026-10-03 · 파서 1.0.0, 0212)** | member.score만 승격: `alInfo`(보드 주인 연맹) + `memberScores`(출전 멤버 uid·score) → `furnace_fury_scores`, 읽은 게임일이 전투일. 사용자가 준 날짜(09-08·15·22·29)와 대조: 보드가 정확히 09-15·22·29에 잡혔고, 09-29의 23행 = 그 전투 `fightMember` 23, `crashtc` 3 = 센터 3개 파괴. 09-08은 저널 이전이라 타이핑. `al.fight.act.info`(상대 연맹·결과·MVP)는 **아직 승격 안 함** |
| `get.declare.war.info` | **승격 완료 — 시즌 연맹전 시각 (2026-12-22 · 파서 1.0.0, 0420)** | 이름과 달리 도시 선전포고가 아니라 **시즌 연맹전**(Furnace Fury, 소울 스톤 쟁탈전)의 최근 한 판이다: `readyTime`·`startTime`·`endTime` 밀리초 UTC. 로그인마다 `init` 1초 안에 오고, 전쟁 **전에도** 온다. 맥 아이폰 저널 284건 전부에 `startTime`이 있고, 같은 때 읽은 `al.fight.act.info` 네 건과 시작·종료가 모두 같다. 시즌 사이에는 마지막 전쟁을 계속 보내므로(09-29 전쟁이 11-12까지) 14일 넘은 것은 버린다. 이름도 연맹도 없다: 이름은 시즌으로, 연맹은 1분 안의 `init`으로, 없으면 `avoidWarInfo.updateAvoidTime`(연맹이 전쟁 회피 시간을 정한 순간, 밀리초)으로 가린다. 저널에서 세 연맹의 값이 서로 다르고 계정을 오가도 그대로였다 |
| `domain.al.his` · `domain.al.war.result` · `domain.al.war.member.score.his` | **승격 — Furnace Fury(소울 스톤 쟁탈전) 기록 화면 (2026-12-11 · 파서 1.0.0, 0388)** | 연맹 › 쟁탈전 기록. `domain.al.his` `warHis` = 보는 연맹의 이번 시즌 전투(최신순, 자기 쪽이 `vsInfo[0]`), `domain.al.war.result` `array` = 시즌 그룹(570·571·579·580) 전체 최근 전투 10건/페이지(승자가 먼저). 항목: `readyTime`·`startTime`·`endTime` **밀리초** UTC, `t` = 결판 시각(KO 순간, 아니면 종료+3초), `ko` 1 = KO(없으면 시간 종료), `seasonChangeScore` = `vsInfo[0]`의 시즌 점수 증감(부호가 화면마다 반대), 양쪽 `isAtk`(1 공격·2 수비)·`isWin`·`fightMember`·`alScore`(멤버 점수 합이 **아님**: 12-08 CBFW 94,250,663 vs 보드 합 814,992,540)·`crashtc`(파괴한 센터)·`placeAssemble`(가져간 시즌 점수)·`allianceSeasonScore`·`changeRank`. `createtc`·`occupy` 뜻 미정 → raw. 12-11 대조: CBFW 12-08 전투 04:00–05:00 UTC, 04:34:12 ESH가 세 번째 센터로 KO, CBFW 50명 출전 — 그날 04:34:48 `al.fight.act.member.score` 보드와 **uid 50명·점수 모두 같음** → Furnace Fury = 쟁탈전. 시작 시각 04:00·13:00·22:00 UTC 세 슬롯(12-08 결과 목록). `t`는 두 화면이 5 ms 다르다 → 키에서 뺌. `domain.al.war.member.score.his` = 지난 전투의 멤버 보드(`al.fight.act.member.score`와 같은 모양) — **응답에 어느 전투인지 없다**, 요청의 `flag`(= 전투 `startTime` ms)·`allianceId`가 말한다 → 응답 `_id`가 요청 `_id`와 같으므로 저널의 `request_observations`와 짝지음(`request_log.with_request`, 60초 창). 행은 `furnace_fury_scores`에 **전투의 게임일**로, 당일 보드와 같은 키 공간. 전투 행은 `furnace_fury_wars`(한 전투에 쪽마다 한 행). 화면을 열 때만 온다. `domain.al.set.avoid.time`(시간대 설정 쓰기)은 범위 밖 |
| `get.challenge.act.info` · `get.challenge.act.member.info` | **기각(Bio-mutant 아님) — MutaBeast Hunt (2026-10-03)** | `activityId` 96003 = 게임 테이블상 **MutaBeast Hunt**(타입 33). Bio-Mutant는 111401/66008(타입 210). Bio-Mutant가 열린 10-02엔 이 명령이 한 번도 안 잡혔다. Bio-Mutant 멤버별 참가 데이터는 아직 없음 → 타이핑 |
| `user.get.act.boss.rank` | **유망 — Ice Pit의 Tundra Titan 피해 랭킹으로 추정** | `_id` 107, 서버 전체 상위 50(우리 멤버 48), `score`=누적 피해, `realTime.maxDmg`. 문자열 키워드 `ice` 187회. 개인 귀속이라 참가 판정 가능. **2026-10-04/05 클라이언트 테이블 조사(`scripts/game_lookup.py`, 463개 전부):** Tundra Titan = 현지화 키 `570001`, `aps_monster` 행 `950001`~`950006`. Arctic Ice Pit = `571001`, `activity_panel` 41101(0212와 일치). **`icecave_info` 20행이 구덩이 전부**: 레벨 1/2/3 × 그룹 1/2이고, `monster_id`가 레벨·그룹마다 950001·950004 / 950002·950005 / 950003·950006으로 갈린다 — Titan 6행의 정체가 이것이다. 각 행에 `xy`(예: 1001 = `704|377`꼴), `durability` 2,900,000, `icecave_fish_group`도 있다. 구덩이 id는 `1001`~`1006`·`1101`~`1106`·`2001`~`2003`·`2101`~`2103`·`3001`·`3101`. **`_id` 107은 여기 어디에도 없다.** (처음에 「boss 테이블이 아예 없다」고 적었는데 **틀렸다** — `--list`로 보면 `challenge_boss`·`alliance_boss_property`·`new_allianceboss`·`new_eden_pve_boss_box`·`exploit_rank`·`wastelandking_rank`가 있다. 맞는 사실은 **그 테이블들 중 어느 것도 107행을 갖고 있지 않다**는 것이다 — 463개 `--id 107` 스윕에 하나도 안 걸렸다.) `new_allianceboss`는 열어봤다: **1행뿐**(id=1, Frankenstein, `monsterId` 320012, 피해량 구간별 보상)이라 107이 아니다. `challenge_boss`·`alliance_boss_property`는 아직 안 열어봤다. 참고로 이 클라이언트의 몬스터 id는 **6자리**다(프랭키 320012, Titan 950001~950006, Rot Titan 13xxxx) — 107은 몬스터 id의 형태가 아니다(추론). 그러니 `_id`는 클라이언트가 모르는 **서버 쪽 랭킹 목록 id**로 본다. 다음: 저널의 페이로드에서 `_id` 외 필드를 구덩이 id·`monster_id`(950001~950006)·`xy`와 맞춰본다. 그래도 안 되면 다음 시즌 3주차 화면 대조 |
| `alliance.declare.war.get` | **승격 — 도시 선전포고 시각 (2026-12-22 · 파서 1.0.0, 0421)** | 도시 선전포고 목록(서버 전체, 로그인마다 두 번). 맥 아이폰 저널 562건, 선전포고 10건(uuid 기준). `aId`·`alAbbr` = **선전포고한 쪽**, `content` = **도시 id**, `st` = 공격 시작, `et` = 끝(항상 `st` + 12시간, 설정 `alliance_declare_war.k4` = 12), 밀리초 UTC. 근거: `get.world.news.info`의 점령 소식(`atkAbbr`·`content`·`time`)과 대조할 수 있는 6건이 모두 같은 연맹·같은 도시이고 점령은 `st` 뒤 1~44분(CBFW 84는 11-12 02:00 → 02:01:23, `world.get.all.alliance.city.info`에도 그날부터 84가 CBFW). 나머지 4건은 그 뒤 소식이 안 잡혀 대조 못 함. 시각은 연맹마다 다르다(02:00·11:00·12:00·17:00·20:00·20:35). 전쟁 전에 온다(최대 이틀 이상). `anno` = 선전포고 글(우리 것에서만 봄). `state`·`type`은 늘 0이라 뜻 미정. `alliance_event_times`에 `city_war`로, 슬롯 = 도시 id(레벨·좌표는 게임 테이블 `worldcity`). 남의 연맹 선전포고도 같이 오므로(우리 것은 10건 중 2건) 줄은 모두 남기고 보드에는 `is_own` 연맹 것만 올린다. **아직 모름:** 방어하는 쪽(응답에 없다), 취소된 선전포고의 모양 → 취소해도 보드에 남는다 |
| `get.ghost.king.activity.info` | **승격** — 오니 킹 전투 시각 (2026-12-26 · 파서 1.0.0, 0446) | 로그인할 때마다 온다(화면을 안 열어도 됨). `battleStartTime`·`battleEndTime`(밀리초, 30분)은 대통령이 시간을 고르기 전에는 둘 다 0, 이벤트가 없는 주에는 필드가 없다(`success`만). `result`는 이기면 0→1. 서버를 말하지 않으므로 읽은 계정의 서버로 적는다. 12-26 저널: 579 = 12-27 09:00–09:30 UTC, 580 = 0/0 |
| `hero.event.info.get` | **승격** — 활동 `70005`(연맹 듀얼)만 (2026-12-23 · 파서 1.0.0, 0423) | 듀얼 화면을 열 때마다 온다. `eventList[].vsAllianceInfo`에 두 연맹의 `{allianceId, serverId, abbr, alName}`, `fightStartTime`·`fightEndTime`이 킬데이(12-26 02:00 ~ 12-27 02:00 UTC). 12-21~23 저널: 580 ↔ 566(50번 모두), 579 ↔ 583(6번), 629 ↔ 622(6번); 지난주 580 ↔ 575, 그 전주 580 ↔ 568은 `al.battle.rank.info`의 상대와 같다. 어느 쪽이 읽은 계정인지 응답이 말하지 않아 **편마다 한 줄**. 내 점수(`userScore`)는 읽을 때마다 바뀌므로 키에 넣지 않는다. → `duel_matchups`. 같은 명령의 다른 활동(100004 등)은 여기서 아무것도 쓰지 않는다 |
| `push.new.alliance.declare.war` | **보류 — 새 선전포고 알림 (2026-12-22)** | `declareWar` = `alliance.declare.war.get`의 항목과 같은 객체(11-11 ES_1 uuid가 양쪽에 있음), `declareUid` = 선전포고한 사람. 두 건 모두 그 사람의 태그가 `alAbbr`와 같다(ES_1은 전날 연맹 id까지, LMJN은 2분 전 행군) → `aId`는 선전포고한 쪽. 바깥 `type`은 두 건 다 1이라 취소·변경도 이 명령으로 오는지 모른다. 로그인마다 오는 위 명령으로 충분해 급하지 않다 |
| `get.fortress.activity.info` | **보류 — 요새전, 시각은 여기 없다 (2026-12-22)** | `startTime`(수 02:00)·`battleTime`=`signUpET`(금 02:00)·`rewardST`(토 02:00)·`rewardET`(일 02:00)는 **서버 공통 주간 일정**이다: 579·580·629가 같은 주에 같은 값. 전투 시각이 아니라 게임일 경계다. `alInfo.declareArr[].timeArr`는 시각이 아니라 **시간 칸 번호 목록**: 로그인 설정 `world_fortress_activity.k6` = `1;7;11;12;15`(02:00 UTC부터 몇 시간 뒤)이라 칸 0~4 = 03·09·13·14·17시. CBFW는 늘 [2,3,4]인데 실제는 10-16에 두 요새 다 13:00, 12-11에 48번 14:00·41번 13:00 → 고른 후보이지 배정된 시각이 아니다. 배정된 시각은 `get.server.world.info`에 있다 |
| `get.server.world.info` | **유망 — 요새전의 배정된 시각 (2026-12-22)** | `allianceFortressInfo.content`(base64 protobuf, 요새 8개 반복): 1 = 요새 id, 2·3·10 = 점령 연맹 태그·id·이름, 4·5 = 전투 시작·끝(밀리초 UTC), 11 = 시간 칸(0이면 빠짐). 시각이 있는 914개 전부 칸 0~4 = 금 03·09·13·14·17시, 길이 2시간(설정 `k7` = 7200). 점령 보상 메일(type 143)이 시작 30분 뒤에 온다: 12-11 41번 칸 2, 48번 칸 3 → 48번 메일 14:30:05. 배정 전에는 4번이 -1. **전투 전에는 점령 연맹이 비어 있어**(12-11 15:22에 44번 17:00) 우리 요새인지는 `get.fortress.activity.info`의 `declareArr`와 요새 id로 맞춰야 한다. 저널에는 금 02:00~13:00 UTC 로그인이 없어 우리 시각이 전투 전에 오는 것을 아직 못 봤다 |
| `user.get.act.boss.march` | **기각 — 연맹 시각이 아니다 (2026-12-22)** | 374건의 `actStart`가 모두 02·08·14·20시 UTC 정각, 길이 3시간. 12-11 20:00 창은 579·580·629가 같다. 연맹 필드도 없다 → 하루 네 번 열리는 서버 보스이고 연맹이 고르는 시각이 아니다. `monsterId`는 요일을 따른다: 421601 일·월·화, 421602 수·목, 421603 금·토. 어느 이벤트인지 이름은 미확정(맥에 게임 테이블이 없다; Windows에서 `game_lookup.py --id 421601`) |
| `get.group.ice.cave.occupy.info` · `get.server.ice.cave.info` | **참고 — Ice Pit 점유** | `caveId`·`allianceId`·점유자 `uid`. 연맹 단위 결과라 멤버 참가 근거는 아니다 |
| `get.wander.dmg.rank` | **유망 — SvS 선발 지표 Warfiend 피해 랭킹** | 상위 99, 우리 멤버 30. SvS 공격/수비 선정 지표 중 하나 |
| `monster.siege.activity.info` | **보류 — Zombie Siege, 연맹 단위만** | `phase`/`passPhase`/`allKill`/`allRank`. 멤버 목록 없음 — 멤버별 점수는 아래 `rank.get` type 17에 있다 |
| `rank.get` | **승격 — type 17(Zombie Siege 개인 랭킹)만 (2026-12-10 · 파서 1.0.0, 0383)** | 한 명령 뒤에 여러 보드가 있고 응답의 `type`이 어느 것인지 말한다. **17** = 시즈 개인 랭킹 `rankArr` {uid, name, abbr, score, rank, power, serverId}: 서버 전체 참가자(12-10 402명, CBFW 전원). 12-10 아이폰 계정 행이 게임 화면과 정확히 같았다(16:11 514,833점 91위, 16:23 962,379점 23위). 11-05 시즈에도 89→187→350명 보드가 있다. 화면을 열 때만 온다. **18** = 시즈 연맹 랭킹(`selfRank`/`selfScore`/`rankList`), **14** = `score` 없는 미확인 보드 — 둘 다 저장 안 함 |
| `push.battle.round.batch` | **승격 — Zombie Siege 라운드만 (2026-12-21 · 파서 1.0.0, 0415)** | 전투 스트림. 라운드마다 protobuf 한 덩어리(`battle_report`가 읽는 unit/march/pair 구조). 12-10 시즈(배치 1,542, 라운드 41,739, 도시 84)에서 판정: 라운드 26 = 웨이브(march kind 26) 대 도시(kind 7, 주인 uid), 라운드 7 = 플레이어 행군(kind 1) 대 웨이브. 행군 필드 5가 **3이면 도시 주인의 수비 부대**(19,661건 모두 주인), **없으면 증원**(8,790건 모두 남). 웨이브 uuid `>> 24`는 웨이브마다 하나씩 오르는 번호(23개 웨이브 모두 연속), 번호의 기준은 시즈 시작 시각(`siegeST`, 라운드 90.2초)으로 SQL이 맞춘다(23개 중 22개 일치). 웨이브가 0이 되면(protobuf가 0을 빼서 필드 2 없음) 막은 것, 수비 부대가 5% 아래로 떨어지고 웨이브가 남으면 무너진 것(5% 아래로 간 뒤 막은 웨이브는 한 번도 없었다, 막은 웨이브의 최저는 5.8%): 84개 도시 중 83개는 무너진 뒤에 다시 막은 웨이브가 없어 「N까지 막고 N+1에 무너짐」으로 읽히고, 27개는 끝이 안 보여 N이 하한이다. 저장은 배치마다 웨이브 하나당 한 행(`siege_wave_sightings`, 12-10 기준 21,084행). PvP·다른 몬스터 라운드(6/38 등)는 저장 안 함 — 전투 보고 파이프라인(§15)은 여전히 없음. `push.battle.round.group`에는 12-10 시즈 라운드가 없었다 |
| `push.alliance.attacker.add` | **참고 (2026-12-12)** | `{uid, expire}` — 연맹원을 친 적의 uid, 1시간 표시(`expire` = 푸시 + 3,600,000 ms). 12-05 킬데이에 3,222건, 전부 02:00–다음날 01:59 UTC. **누가 맞았는지는 없다** → 공격 알림은 행군(`world_attack_marches`, 0397)을 읽는다 |
| `get.world.attacker.info` | **참고 (2026-12-12)** | `arr[]` of `{uid, p, bId}` — 표시된 적의 도시(`p` = y*1000+x, `bId` 400000 = 도시). 적이 어디 있는지일 뿐 누구를 쳤는지는 없다 |
| `push.alliance.march.create` · `push.alliance.march.refresh` | **승격 (2026-12-10 · 파서 1.0.0, 0386; 1.0.1 월정액 초 단위, 0390)** | 연맹 집결과 거기 합류하는 행군. `leaderMarch`·`members[]`마다 주인(`ownerUid`/`ownerName`/`abbr`), `startId`→`targetPos`, `startTime`→`endTime`, `target`(6 = 합류), `status`, `monthCardEndTime`(**초**; 1.0.0은 밀리초로 읽어 1970년을 넣었다 — 0390이 고침. 2026-10-13부터 누구 것이든 0), `armyBytes`. `armyBytes`는 protobuf: 2 = 아레나 형식 부대(영웅 5명·별·레벨·전투력), 1 = 메타(1 = 전투 유닛 = 병력 × 병사당 계수, 8 = 병사당 계수, 4 = 주인 uid 문자열). 같은 날 시즈 전투와 겹친 부대는 유닛·계수가 같았다(비율 중앙값 1.00). **합류 행군은 도착하면 다시 쓰인다**: status 1(이동 중)은 자기 도시 → 리더 도시와 출발·도착 시각, status 7(도착)은 출발지가 리더 도시·시작이 도착 시각·끝이 0. 그래서 status 1만 도시 위치와 행군 속도의 근거 — 11~12월 합류 7,214건에서 칸당 0.81~0.86초. 증원(type 0, target 3)은 같은 계정이 칸당 1.11초로 합류의 약 1.35배. 6주에 refresh 12,420건이 같은 행군을 반복하므로 원시 행군 항목 해시로 상태마다 한 행. 시즈 시뮬레이터(0385)의 멤버 부대·도시·속도 자동 채우기가 읽는다(`siege_member_lineups`). 0390부터 같은 읽기가 행군 uuid마다 [출발, 마지막으로 보인 때] 구간이 겹치는 최대 수를 낸다(동시에 나간 부대의 하한 — 10월 이후 CBFW 최대 4, 4를 넘은 사람 없음); 4면 그때 월정액. |
| `get.kingdom.act.score.info` · `get.king.info` · `get.history.king.record` | **보류 — Capital Clash** | 수집 계정 자기 점수(`selfRank`, `stageArr`)뿐. 멤버별 기여는 `get.kingdom.act.score.rank`(아래)에 있다 |
| `get.kingdom.act.score.rank` | **승격 (2026-10-18 · 파서 1.0.0, 0287)** | Capital Clash 개인 랭킹: `rankList` {uid, name, abbr, score, rank, power}. 2026-10-17 전투(14:00~15:20 UTC)에서 14:05·14:29·14:34·15:03에 읽혔다. **서버군 전체 상위 100명이다 — 연맹 멤버가 아니다**(한 보드에 5개 연맹, 우리는 31→39명). 100위 밖은 보드에 없으므로 "없음"은 불참의 증거가 아니다. 마지막 읽기가 종료 17분 전이라 **최종 순위는 못 봤다.** 점수는 이벤트 안에서 늘기만 해서 멤버당 최댓값을 쓴다 → `capital_clash_scores` |
| `push.world.point.update` (`type: "relocate"`) | **승격 (2026-10-18 · 파서 1.0.0, 0287)** | 도시 이동. `points`는 base64 protobuf: 바깥 `1`=도착 지점 id, `3`=플레이어(`1` uid, `7` 연맹 id, `14` 이름, `15` 연맹 약자). 10-17에 36건(+전 37). 전투 중 이동은 전부 한 구역(y 475~514, x 476~510 — id를 `y*1000+x`로 읽은 **추정**)에 떨어졌고 한 건(554487)만 밖이다. 우리 연맹이 수도를 먹은 뒤 이동은 다른 구역(y 381~398). 수집 계정에 푸시된 것만 보이므로 **하한이다.** 나머지 `type`(change·remove·foldUp·create)은 타일 갱신이라 안 쓴다 → `player_relocations` |
| 리포트 메일 본문 (`scoutContent` · `battleContent`) | **원본 적재 (2026-10-02 · 0206) — 해석 진행 중** | 스카우트는 메일 type 8. 전투: **72 = 플레이어 대 플레이어 전부**(APC 전투·타워 공격·타워 방어 모두 72로 확인, 09-27 타워 #9039 전투 14건), 109 = **몬스터전**(확인: 10-01 22:34:24 EDT Frankie/Bio-mutant 랠리 리포트가 109, 6초 뒤 도착. 2,002건으로 대부분), 126 = **Dark Syndicate 약탈 리포트**(사용자 확인, 상대 플레이어·타 서버 포함), 157 = **Capital Clash 전투 리포트**(사용자 확인: 09-19 10:00~11:59 EDT 수도 쟁탈전, 220건 전부 그 두 시간. 본문에 위치·상대 이름이 얕은 디코드로는 안 보인다 — 참가자 귀속 가능 여부는 디코더 다음 단계), 93 = 정시 6건(09-24 02:00·06:00·10:00·11:00, 09-25 10:00·11:00) → **미정**(사용자도 모름), **Zombie Siege는 아니다**(10-01 10:00 Zombie Siege 시간대엔 93이 없고 109만 47건). 109 안에서 Frankie와 다른 몬스터전을 가르는 필드는 아직 못 찾음. 본문은 base64 protobuf, 스키마 없음. 인박스 페이지(`chat.get.system.mails`)나 `push.mail`로 **본문째** 오고, 리포트를 열어도 새로 오는 건 없다. 저널에 3,317건(스카우트 39). 라벨 붙인 스크린샷(10-02 APC 전투 vs 1OOT)으로 확인된 것: `#2` = 전투 시각 epoch ms(화면 시각은 **기기 시간 EDT**, `#2`가 화면보다 18초 이름), `#4.3` = 좌표 `y*1000+x`(화면 x는 1 작다), `#5.2`/`#5.3` = 양측 플레이어(uid 문자열·이름·서버·연맹 약칭/이름), `#5.4`/`#5.5` = 양측 전투 블록(아군 병력 8870·중상 1774·경상 7096, HP 2,772,255 / 적 HP 6,998,579), `#5.8` = 버프 표(35000·40001대 ID + float, 미확인). 적 병력 10766·잔여 9687·전투력 손실·라운드별 HP는 아직 못 찾음. 서버 시간은 UTC−2 **1.1.0 (2026-12-11):** 긴 메일은 `contentsLocal` 대신 `contentsArr`(한 JSON을 5,000자씩 자른 문자열 배열)로 온다 — 이어 붙여 읽는다. 1.0.0은 이걸 버려서 맥 저널의 PvP(72) 79건 중 68건(10-25 뒤 전부)이 빠졌다 |
| `init` → `activity[]` (이벤트 일정) | **승격 완료 (2026-10-02 · 파서 1.0.0, 0208)** | 로그인마다 서버의 이벤트 일정 58~70개: `id`(숫자 문자열), `startTime`/`endTime` ms, `needMainCityLevel`, 이벤트별 시간 필드(신청·전투 창, `icecave_opentime` 등). 62/62 로그인에 있고 타입 일정. **이름은 없다** — `name`이 있어도 또 다른 id. 이름은 `event_names`에 사람이 넣는다(임원·관리자). 개인 필드(`exchangeRecord` 구매, `taskList`/`taskConfigStr` 진행, `finish`/`finishTime`)는 빼고 저장. 식별된 것: 41101 = Ice Pit(`icecave_opentime`), 700001 = 시즌 3(10-11 종료) 추정, 80002 = 신청·전투 창 있음 → SvS 추정 |
| `exchange.info` · `user.get.shop.info` | **승격 완료 (2026-10-03 · 파서 1.0.0, 0215)** | `exchange.info` = 이 계정에 보이는 팩 전부(441개): `dollar` 가격, `gold_doller` 포함 루비, `item` "id;qty|…" 내용, `resource`(15 = 루비), `percent` 게임 주장 가치, `start`/`end` ms. `reward`는 모든 팩이 105100 — 의미 없음. `user.get.shop.info` = 상점 타입 하나씩(`type`): `goods`/`goods_num`/`currency` "kind;id"("1;15" = 루비)/`currency_num`/`discount`. 타입 1~3이 루비 상점, 2·3은 할인. 계정 필드(`bought`, 구매 횟수, `chooseRecord`)는 빼고 키를 만든다. 가치 매기기는 game-data.md 6 |
| `get.battlepass.info` · `get.season.battlepass.info` · `growth.plan.info` · `get.month.detect.card` · `get.week.card.info` · `get.season.week.card.info` · `multi.choice.gift.info` · `get.custom.package.activity.info` · `get.month.pay.act.info` | **승격 완료 (2026-11-19 · shop_offers 파서 1.0.0, 0337)** | 팩을 **파는 화면**들이 로그인 때 묻는 응답. `exchange.info`는 계정의 팩 표 전체(423개)라 어느 것이 이 서버에서 팔리는지, 패스가 무엇을 주는지 없다 — 이 응답들이 팩 id(`exchangeId` · `extExchangeId` · `seriesExchangeIds` · `packageIds` · `exchange_id` · `exchangeIds` · `gifts[].exchangeId` · `para2`/`para3`)를 짚고, 패스는 레벨별 보상(`stateInfo[].specialReward`/`middleReward`, `stageInfo[].specialReward`, `scoreRewardArr[].payReward`)도 준다. 2026-11-19 카탈로그 대조: 짚인 id는 전부 그 화면 타입의 팩이고(배틀패스 107개 중 8, 주간 패스 16개 중 8, 시즌 주간 카드 7개 중 1, 레이더 카드 2개 중 1) 안 짚인 형제는 다른 서버·다른 단계 것. **추론(미관측)**: 두 팩짜리 패스에서 싼 팩 = middle 트랙(소거법), 비싼 팩이 middle도 주는지 모름(special만 계산 → 하한), `get.month.pay.act.info`의 `para2`/`para3`는 "여기서 팖"만 기록하고 내용물은 안 쓴다. 계정 진행(레벨·수령 상태·과제)은 키에서 뺀다. 키에 캡처 **날짜**가 들어가 하루 한 줄 — 안 써지기 시작한 날이 판매가 끝난 날. `custom.daily.package.preview`의 `customPackages`는 단계가 아니라 고를 수 있는 영웅 조각 행이라 데일리 패키지 4단계는 못 가린다(임원 선택 유지) |
| `get.dragon.battle.times` | **보류** | 세 시간대(03:00/12:00/21:00 UTC 준비). activity.info의 timeInfo와 중복이라 쓰지 않는다 |
| `world.get.new` 타입 29 (`luckyCat`) | **승격 완료 (2026-11-10 · 파서 1.5.0, 0315)** | 시즌 사이트: 떠다니는 등불(Seek Divine Treasures)과 점등 뒤 드러나는 자리. 클라이언트 WorldLuckyCatStatueObject를 시즌마다 다른 모습으로 쓴다. `f101`: f1 uuid, f2 catId(`lucky_cats` 키, 스폰 때 고정 — 11xx 고철, 12xx 지장상, 13xx 여우상, 14xx 달마상, **15xx Large Treasure Spot**), f3 만료 ms(한 배치가 같은 값), f4 공개 시각, f5 지속 초(3600), f7 참가자 uid `;` 연결, f8 상태(3 미점등 · 0 점등 · 1 공개 중 · 2 열림). 게임이 보여주는 좌표는 디코더 타일보다 (x-1, y-1) — 운영자가 붙여넣은 공유 링크 2건으로 확인, 뷰 `season_sites_live`의 `game_x/game_y`. Plunder 모드 핀 + 디스코드 `treasure_spots` 이벤트(시즌 4 동안만) |
| `world.get.new` 타입 21 (dispatch mission, "shadow mission") | **승격 완료 (2026-08 · 파서 1.3.0, 0254) · f7 읽기 (2026-12-14 · 0400, 뷰만)** | 영웅 파견 미션. `f101`: f1 uuid, f2 mission id(`aps_dispatch_tasks` 키 → `game_dispatch_missions`: 색 2 파랑·3 보라·4 금, `steal_maxtimes`, 약탈 보상), f3 주인 uid, f4 연맹 id, f5/f6 시작·종료 ms(시작한 미션에만), **f7 = 플레이어 uid 반복 필드, 약탈한 사람으로 읽음**. 커밋된 580 뷰포트(2026-08-20 22:24 UTC) 163개 중 미시작 125 · 진행 중 17 · 종료 21. **종료한 미션도 지도에 남는다**(종료 1분~614분 뒤 모두 서 있음), f7은 **종료한 미션에만**(21개 중 4개: 1·1·1·3명, 진행 중 17개는 0). 운영자 확인(12-14): 약탈은 미션이 끝난 뒤 가능. → `dispatch_missions_live`가 종료 뒤에도 남기고 `plunderers`(f7 개수)·`last_seen_at`을 준다; 지도 Missions 탭은 종료·책 있음·남은 약탈 > 0만. **확인 안 됨**: 운영 데이터에서 f7 개수가 `steal_max`를 넘는 일이 없는지(넘으면 f7은 약탈자가 아니다), 주인이 수령하기 전 종료 미션이 얼마나 남는지 |
| `world.get.new` 도시의 연맹 (필드 3.7 · 3.15) | **승격 완료 (2026-11-18 · 파서 1.7.0, 0334)** | 클라이언트 `net/proto/worldpointinfo`의 `BuildInfo`가 7번 `allianceId`, 15번 `alAbbr`(11번은 `protectEndTime` = 쉴드 끝이라지만 값은 실제보다 며칠 늦다, 2026-12-26 확인 — 켜짐/꺼짐만 쓴다, 0444)로 선언. 로스터와 대조: 연맹 id 1,033/1,037 일치(나머지 4명은 로스터 뒤에 탈퇴·이동), 태그 1,076/1,076. 연맹이 없으면 둘 다 없다. `world_city_snapshots.in_alliance`/`alliance_id`/`alliance_code`, `map_atlas`가 이 연맹으로 색칠, 지도 목격이 `player_server_moves`에 들어간다. 같은 파서에서 미션의 `server_id`를 소유자 uid 서버가 아닌 지도 서버로 고침 |
| `world.get.new` 도시의 기지 스킨 (필드 3.23) | **승격 완료 (2026-12-24 · 파서 1.9.0, 0428)** | 반복 필드 `{1: 클라이언트 decoration id, 2: 종류, 3: 끝 시각 ms}`. 종류 1 = 기지 스킨, 3 = 칭호(버림) — 다른 종류는 못 봄. 안 끝나는 것은 int64 최댓값 → `skin_end_at` null. 필드가 없으면 HQ 타워. 12-22~24 저널의 기지 10,139개 중 1,369개가 스킨, 둘 이상은 없음; 게임 화면 한 장의 기지 넷(스킨 둘, 없음 둘)과 일치. 이름·그림은 `dw-collector game-skins` |
| `push.world.march.world.get.new` | **승격 완료 (2026-11-18 · world_trucks 파서 1.2.0, 0334; 2026-12-11 월정액 테두리·차량 → player_pass_sightings 1.0.0, 0391; 2026-12-11 행군 속도 → player_march_speeds 1.0.0, 0394; 2026-12-12 도시를 노린 행군 → world_attack_marches 1.0.0, 0397)** | 카메라가 보는 지도의 행군 목록(`marchInfos`, `serverId`). `push.world.march.new`와 같은 행군 객체이고, 그쪽은 수집 계정 서버(580)만 온다. 11-19 밤 566–586 트럭(type 15) 구간 1,065개. 트럭 구간만 `world_truck_snapshots`에, 키는 `push.world.march.new`와 같은 이름공간이라 두 푸시로 본 같은 구간은 한 행. **월정액(12-11):** 행군마다 주인의 프로필 테두리(`headSkinId`/`headSkinET`, ms)와 차량(`skinId`/`skinExpireTime`, ms)이 온다. 테두리 20002 "월간 카드 전속"과 차량 40016 "복수"는 월정액과 같이 끝난다(본계정 init `golloesMonthCard.endTime`·테두리·차량 모두 12-23 02:00; 8월 로스터 픽스처의 테두리 착용자 17명 전원 `headSkinET` = `monthCardEndTime`×1000). 그래서 트럭이 아닌 행군도 이 둘이 보이면 `player_pass_sightings`에 한 행(주인·근거·종료일당 하나) → `player_month_cards`. 12-11 CBFW 91명 중 24명이 이렇게 월정액 진행 중(테두리 16, 차량 14). **행군 속도(12-11, 0394):** 행군마다 `speed`(초당 칸)가 온다. 자기 행군(type 0)과 집결 참가(type 1) 중 이동 중(status 1)인 것을 `player_march_speeds`에 구간당 한 행(키는 주인·`uuid`, 두 푸시 공통). 12-10 시즈에서 집에서 나가는 증원 중앙값 0.636, 불러들인 귀환 0.468, 전멸 귀환은 누구든 0.9(95건 중 93). type 1 구간의 `ownerFormationUuid`는 집결 목록(`alliance_march_snapshots.march_uuid`)과 이어져 부대 슬롯의 영웅을 알려 준다. 시즈 밖 속도가 시즈 안과 같은지는 아직 확인 못 함. **도시를 노린 행군(12-12, 0397):** `targetUuid`가 도시 타일의 객체 id(`world_city_snapshots.raw` `"100"`)와 같다 — 12-05 킬데이에 아래 세 종류 462건 **전부** 지도에서 본 도시와 맞았다(좌표는 칸 오프셋이 제각각이라 안 씀). (type 0, target 11) = **공격**(391건, 전부 병력 있음, 처음 보인 뒤 중앙값 6초에 닿음 — 하이브 옆으로 텔레포트해 오므로 '오는 중'이 아니라 '맞는 중'), (4, 17) = **정찰**(68건, `armyWeight` 0), (1, 12) = **집결**(status 6으로 모이는 동안 보이고 `endTime`이 출발 시각, 매번 180초 앞) — 뜻은 이 성질에서 추론, 라벨 화면으로 확인 안 함. 그날 WKD(585)가 CBFW 29명을 315번 공격. 행군마다 처음 본 한 행(키 = uuid·주인·대상·종류). DB가 킬데이(토 02:00–일 02:00 UTC)에 연맹원을 Discord에서 태그한다 — `runbooks/attack-alerts.md` |

`rank.get.by.range`를 확정하는 방법은 **라벨 붙인 캡처**다: 랭킹 탭을 하나씩,
어떤 탭인지 적으면서 열고 화면의 숫자를 payload 값과 대조하면 type↔지표 대응이
확정된다.

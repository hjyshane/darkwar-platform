# 보존 정책 — 우리 사람은 3개월, 나머지는 7일

작성 2026-08-05. 마이그레이션 0070.

**아무것도 스케줄되어 있지 않다.** 이 문서를 읽고 숫자를 확인한 뒤에 켜는 것이
의도된 순서다. 삭제는 이 스키마가 되돌릴 수 없는 유일한 연산이다.

## 왜 하는가 — 크기가 아니라 증가율

전체 데이터는 약 47,000행이고 무료 티어는 500MB다. 지금 당장 공간 문제는 없다.

문제는 기울기다. 연맹 **9개**를 훑은 결과가 `alliance_member_snapshots` 13,875행이다.
162개를 매일 돌면 하루 약 15,000행이 붙고, 그 대부분은 다른 연맹 사람들의 일주일 전
전투력이다 — 아무도 다시 묻지 않을 값이다.

## "우리 사람"의 정의

**우리 연맹 멤버 스냅샷에 한 번이라도 나온 사람.** `public.own_player_ids`.

"현재 멤버"가 아니다. 탈퇴 기록이 바로 지켜야 할 히스토리이고, 0067이 탈퇴를 이
스냅샷들에서 파생한다. 현재 멤버로 정의하면 누가 탈퇴한 지 일주일 뒤에 **탈퇴했다는
증거 자체가 사라진다.**

## 손대지 않는 것

| 대상 | 이유 |
|---|---|
| `players`, `alliances` | 작고, 히스토리가 아니라 정체성이다. 삭제하면 `player_ranks`·`player_contributions`로 cascade — **사람이 정한 등급은 어떤 캡처로도 복원할 수 없다** |
| `player_names` | 개명한 플레이어를 다시 찾는 유일한 수단. 캡처 수와 무관하게 늘지 않는다 |
| 점수 관련 전부 | `rank_periods`가 점수 근거 행을 고정한다. `CLAUDE.md`: 과거 점수는 덮어쓰지 않는다 |
| `player_squad_power_snapshots` (0317) | 트럭 호송 부대의 1~4부대 투력. 투력의 **변화**가 목적이라 트럭 행(0302: 트럭당 최신 1건)처럼 지우지 않는다. 같은 부대는 하루 한 행(멱등 키)이라 작다 — 로컬 저널 5주 분량이 부대 조합 241개. 커지면 그때 창을 정한다 |

스냅샷 테이블에는 점수 테이블에서 오는 외래키가 **없다**(0070 작성 전 확인). 그래서
스냅샷을 지워도 점수가 고아가 되지 않는다.

## 대상과 창

| 테이블 | 우리 | 남 |
|---|---|---|
| `player_snapshots` | 3개월 | 7일 |
| `player_component_power_snapshots` | 3개월 | 7일 |
| `player_detail_snapshots` | 3개월 | 7일 |
| `alliance_member_snapshots` | 3개월 (우리 연맹 행 전체) | 7일 |
| `alliance_snapshots` | 3개월 (전부) | — |
| `arena_snapshots` | 우리 멤버가 있는 보드는 안 지움 | 7일 |
| `alliance_march_snapshots` (0443) | 7일 전부, 30일까지 사람마다 시간당 1행, 나이와 무관하게 최신 20행 | 같음 |
| `player_march_speeds` (0443) | 7일, 그리고 사람마다 자기 행군·집결 참여 각각 최신 50행 | 같음 |
| `dispatch_mission_snapshots` (0443) | 14일 | 같음 |
| `data_change_notifications` (0451) | 1일 — 열린 화면에 "다시 읽어라"고 알리는 신호뿐 | 같음 |
| `activity_facts`, `battle_report_ingests` (0459) | 쓴 날부터 1일 — 읽는 곳이 없어 수집기가 더는 올리지 않는다. 원본은 로컬 저널과 아카이브에만 있다(아래) | 같음 |

**로컬에만 두는 테이블 (0459).** 화면, 함수, 뷰 어디서도 읽지 않는 데이터는 운영에 올리지 않는다.
목록은 `storage/journal.py`의 `LOCAL_ONLY_TABLES`다. 행은 수집기 저널에 저장되고, `archive-journal`이
날짜 파일로 옮긴다. 전투 보고서 원본은 로컬이 유일한 사본이라 `prune-journal`이 지우지 않고 남긴
개수를 알려 준다. 아직 업데이트하지 않은 수집기가 올리는 행은 하루 뒤 지워진다. 다시 올리려면 목록과
`retention_rules()`에서 빼고, 저널과 아카이브에서 지난 행을 보낸다.

**기준 (0299): 값의 이력만 지우고, 마지막 값은 남긴다.** 행은 *같은 것을 나중에 다시 읽은 행이
있을 때만* 지운다. 즉 `(플레이어, 명령)`·`(플레이어, 지표)`·플레이어·`(연맹, 멤버)`·연맹별로
가장 최근 행은 아무리 오래돼도 남는다(`world_city_snapshots`는 0256부터 이랬다). 이 기준이 없던 때는
8일 전에 마지막으로 본 플레이어나 게임이 더는 보내지 않는 값이 모든 화면에서 사라졌다 — 후보
표의 이민 파워가 읽은 지 일주일 뒤 비어 버린 것이 그 예다. 비용은 개체·값당 한 행이다. 아레나는
값이 아니라 사건(보드)이라 기존 규칙 그대로다. 이미 지워진 행은 수집기 저널에서
`backfill --command <명령> --table <테이블>`로 다시 올린다.

`alliance_snapshots`는 연맹당 스윕당 한 행이라 멤버당 한 행과 비교가 안 되게 싸다.
남의 연맹 전투력의 유일한 장기 시계열이므로 길게 둔다.

아레나는 **보드 단위**다. `arena_entries`와 `arena_entry_heroes`가 보드에서
cascade되므로, 보호를 보드 수준에서 걸어야 한다 — 그러지 않으면 오래된 보드를
지우면서 우리 멤버의 라인업까지 같이 가져간다.

## 절차

먼저 센다. 아무것도 지우지 않는다.

```sql
select * from public.retention_report();
```

숫자가 납득되면 지운다.

```sql
select * from public.retention_report(p_confirm := true);
```

창을 바꿔 보려면:

```sql
select * from public.retention_report(false, interval '6 months', interval '14 days');
```

`members.manage`가 필요하다. 없으면 리포트조차 `42501`이다.

리포트와 삭제는 **같은 술어 텍스트**를 실행한다(동적 SQL 한 벌). 두 함수로 나누면
리포트가 실제로 지워질 집합과 다른 것을 설명할 수 있다.

## 스케줄로 옮길 때

pg_cron은 이 프로젝트에서 아직 쓰지 않는다(§18.4 알림과 함께 보류). 켜기로 하면
`retention_report(true)`를 하루 한 번 부르는 것으로 충분하고, **첫 몇 번은 리포트만
찍어 로그로 남긴 뒤** 삭제로 바꾸는 편이 안전하다.

## 함정

**`is_own`은 트리거가 정한다.** 0031이 `alliance_member_snapshots.presence_redacted`
로 판정한다 — 은닉되지 않은 로스터는 우리 연맹뿐이라는 관찰이다. 테스트 픽스처에
`presence_redacted`를 명시하지 않으면 기본값 `false` 때문에 **남의 연맹이 우리 것으로
표시되고**, 그러면 보존 창이 조용히 3개월로 바뀐다. 39_retention_test가 이 실수로 5개
실패했고, 그때 틀린 것은 마이그레이션이 아니라 테스트였다.

## 디스크가 찼을 때 — 2026-10-09

호스티드 DB가 **10 GB**(디스크 허용 8 GB)였다. 이 문서의 보존 정책은 한 번도 실행된 적이
없었다. 그날 프로덕션 측정:

| 테이블 | 크기 | 행 | 정책이 지울 행 |
|---|---|---|---|
| `alliance_member_snapshots` | 3.4 GB | 2.41 M | 2.28 M (남의 연맹, 7일 초과) |
| `world_city_snapshots` | 1.7 GB | 1.34 M | 1.10 M 이하 (0256 규칙) |
| `arena_entry_heroes` | 1.5 GB | 0.90 M | 보드 1,661개에서 cascade |
| `player_component_power_snapshots` | 1.2 GB | 0.65 M | 0.69 M (7일 초과, 우리 제외) |

### 지우기 (0256, `retention_purge`)

`retention_report`는 `members.manage` JWT가 필요하고 테이블당 문장 하나라서 230만 행에서
타임아웃과 WAL 폭증을 맞는다. 0256의 `retention_purge`는 서비스 롤 전용이며 테이블당
호출당 `p_batch`(기본 20000)행만 지운다. 먼저 센다.

```sql
select * from public.retention_purge();
```

납득되면 **행이 안 나올 때까지** 반복한다(psql / `supabase db query --linked`).

```sql
select * from public.retention_purge(p_confirm := true);
```

`world_city_snapshots`는 창 안의 행과 **기지별 최신 목격 1건**을 남긴다. `latest_world_cities`
(0144)가 읽는 것이 그것이다. 운영 중 수집기가 계속 쓰므로 한 번에 몰지 말고 배치를
나눠서, 부하가 걸리면 시간대를 옮긴다(`prod-introspection-load`).

### 디스크 반환 — DELETE는 용량을 줄이지 않는다

Postgres는 비워진 페이지를 테이블 파일 안에 그대로 둔다. `pg_database_size`는 테이블을
다시 쓰기 전까지 10 GB다. 남는 데이터가 작으므로(멤버 스냅샷은 약 5%) 다시 쓰기에
필요한 여유 공간도 작다.

```sql
vacuum (full, analyze) public.alliance_member_snapshots;
vacuum (full, analyze) public.world_city_snapshots;
vacuum (full, analyze) public.player_component_power_snapshots;
vacuum (full, analyze) public.arena_entry_heroes;
vacuum (full, analyze) public.arena_entries;
```

`VACUUM FULL`은 `ACCESS EXCLUSIVE`를 잡는다. 그동안 수집기의 쓰기는 대기하므로 수집기를
멈추거나 한가한 시간에, 테이블 하나씩 한다. 끝난 뒤 `select pg_size_pretty(pg_database_size(current_database()))`.

프로비저닝된 디스크 자체는 Supabase가 자동 축소하지 않는다. 사용량이 8 GB 아래로 내려온 뒤
청구/디스크 크기를 대시보드에서 확인한다.

### 이후

`season_building_snapshots`(0.56 GB)는 출석 점수가 읽으므로 여기서 판단하지 않았다.
2026-12-11에 1.7 GB가 되어 0395가 "30일 + 건물별로 그 전 최신 1건"을 정했다(아래 맨 끝 절).

### 자동 (0258 → 0431)

**0431부터 잡이 셋이다.** 각각 자기 트랜잭션이라 하나가 실패해도 나머지는 돈다.

| 잡 | 언제 (UTC) | 하는 일 |
|---|---|---|
| `retention-tick` | 10분마다 | 최대 45초 일하고 커밋. 테이블을 1,000페이지씩 훑어 만료된 행을 지우고, 어디까지 봤는지 `internal.retention_state`에 남긴다. 한 바퀴를 끝낸 테이블은 20시간 쉰다 |
| `retention-daily` | 04:23 | 하루치 기록 한 줄 (`internal.retention_runs`) |
| `disk-high` | 04:33 | 7.5 GB를 넘으면 Discord 알림 |

**왜 바뀌었나.** 0395는 한 번의 호출에서 50라운드까지 지웠다. 호출 하나가 문장 하나라 호스티드의
`statement_timeout` 120초에 전부 취소됐고, 지운 행도 기록도 용량 알림도 함께 롤백됐다. 마지막 기록이
2026-11-10이고, 2026-12-25에 본 DB는 39 GB, 지도 기지는 1,820만 행이었다. 이제 한 걸음이 읽는
양은 만료된 행 수와 무관하게 일정하고, 걸음마다 진행이 남는다.

**규칙을 더하거나 바꿀 때 (0432).** 걸음 안에서는 해시·머지 조인이 꺼져 있으니 "더 새로운 행이 있나"의
등호 열 전부와 `captured_at`을 담은 인덱스가 있어야 한다. 타임아웃이 나면 그 테이블만 `last_error`에
`57014`가 남고 `step_pages`가 1/4로 줄며, 한 바퀴를 끝내면 원래 크기로 돌아온다.

```sql
-- 하루 기록. behind = 사흘 동안 한 바퀴를 못 끝낸 테이블이 있다.
select ran_at, pg_size_pretty(db_bytes) size, deleted, behind, over_limit
from internal.retention_runs order by ran_at desc limit 14;

-- 지금 어디까지 왔나. last_error가 있으면 그 테이블만 멈춘 것이다.
select relation, next_page, pass_started_at, pass_finished_at, deleted, step_pages, last_error
from internal.retention_state order by relation;

-- 잡 자체가 실패했나 (기록은 3일치만 남는다).
select j.jobname, d.status, d.start_time, left(d.return_message, 200)
from cron.job_run_details d join cron.job j using (jobid)
where j.jobname in ('retention-tick', 'retention-daily', 'disk-high') and d.status = 'failed'
order by d.start_time desc limit 10;
```

규칙은 `internal.retention_rules()` 한 곳에 있고 `retention_purge`(세기·수동)와 잡이 같이 읽는다.
크기 트리거가 아니라 일정이다. DELETE 뒤에도 `pg_database_size`는 `VACUUM FULL` 전까지 줄지
않는다. 비운 뒤에는 autovacuum이 빈 페이지를 새 삽입에 재사용한다. `VACUUM FULL`은 자동화하지
않는다(독점 잠금).

#### 0431·0432를 넣은 뒤 한 번 — 밀린 것 비우고 디스크 돌려받기

1. `db push`. 손으로 지울 것은 없다. 잡이 밀린 행을 나눠 지운다.
2. 위의 `retention_state`에서 **모든 테이블의 `pass_finished_at`이 채워질 때까지** 기다린다.
   하루 안에 끝날 것으로 보지만 프로덕션에서 재 본 값은 아니다.
3. 한가한 시간에 디스크를 돌려받는다. 한 줄씩, 끝난 뒤 다음 줄. `VACUUM FULL`은 그 테이블을
   잠가서 지도·아레나·시즌 화면과 수집기 쓰기가 기다린다. 기본 120초 제한에 걸리므로 psql처럼
   세션이 유지되는 연결에서 제한부터 푼다. 새 사본만큼의 여유 디스크가 필요하다.

   ```sql
   set statement_timeout = 0;
   vacuum (full, analyze) public.world_city_snapshots;
   vacuum (full, analyze) public.season_building_snapshots;
   vacuum (full, analyze) public.arena_entry_heroes;
   vacuum (full, analyze) public.arena_entries;
   ```


## 8 GB 아래로 줄이기 — 2026-11-02 (0302)

DB가 다시 허용량(8 GB)을 넘었다. 정책은 이렇다: **랭킹은 전체 서버를 유지**하되 값의 이력만 7일 뒤
지운다(0299). **지도는 기지(`world_city_snapshots`)가 24시간 + 기지별 최신 1건, 트럭과 탐색 구역(`world_truck_snapshots`, `world_viewport_snapshots`)은 개체별 최신 1건만** 남긴다 — 마지막 스캔이 보여 준 것만. 전 서버, 우리 포함.
**상점(`shop_*`)은 579·580 이외 서버**의 이력을 지우고 서버별 최신만 남긴다. 이벤트 테이블은
수집기 서버(580)의 데이터만 있어서 따로 지울 대상이 없다.

### 순서 (프로덕션, 서비스 롤)

1. **어디가 큰지 본다.** 추측하지 말고 먼저 잰다.

   ```sql
   select * from public.storage_report(30);
   select pg_size_pretty(pg_database_size(current_database()));
   ```

   `total_pretty`가 큰 순서다. 힙·인덱스·TOAST로 나뉜다. 정책 목록에 없는 테이블이 위에 있으면
   그 테이블을 먼저 판단한다(예: `season_building_snapshots`는 출석 점수가 읽는다).

2. **센다.** 아무것도 지우지 않는다.

   ```sql
   select * from public.retention_purge();
   ```

3. **지운다.** 행이 안 나올 때까지 반복한다. 호출당 테이블마다 최대 20,000행이다. 수집기가 쓰는
   중이므로 한 번에 몰지 말고, 타임아웃이 나면 `p_batch`를 줄인다.

   ```sql
   select * from public.retention_purge(p_confirm := true);
   -- 줄여서: select * from public.retention_purge(true, interval '3 months', interval '7 days', 5000);
   ```

   0431부터는 `retention-tick`이 밀린 것도 알아서 나눠 지우므로 보통은 이 단계가 필요 없다.

4. **디스크를 돌려받는다.** DELETE는 `pg_database_size`를 줄이지 않는다. 테이블을 다시 쓴다.
   `VACUUM FULL`은 `ACCESS EXCLUSIVE`라 그 테이블에 쓰는 수집기가 기다린다 — 수집기를 멈추거나
   한가한 시간에 **테이블 하나씩**, 지우기로 크게 줄어든 것부터 한다.

   ```sql
   vacuum (full, analyze) public.world_city_snapshots;
   vacuum (full, analyze) public.alliance_member_snapshots;
   ```

   다시 쓰기에는 새 사본만큼의 여유 공간이 필요하다. 남는 행이 작으면 부담이 작지만, **디스크가
   거의 찼다면 가장 작게 줄어드는 테이블부터** 하지 말고 지우기 효과가 큰 테이블부터 해서 여유를 만든다.

5. 끝나면 크기를 다시 재고 `internal.retention_runs`의 `over_limit`이 꺼졌는지 본다. 프로비저닝된
   디스크는 Supabase가 자동으로 줄이지 않으므로 사용량이 내려온 뒤 대시보드에서 확인한다.

### 되돌릴 수 없다

지운 행은 DB에서 사라진다. 수집기 저널에는 원본이 남아 있어서 `backfill`로 다시 올릴 수 있지만,
그 저널을 정리(`prune-journal`)하기 전까지만이다. 지도 이력은 어차피 다시 읽는 것이라 문제가
적지만, **처음에는 2번(세기)의 숫자가 예상과 맞는지 보고** 3번으로 간다.


### cron의 실행 기록 (0304)

`cron.job_run_details`는 실행마다 한 행이다. 1분마다 도는 알림 잡이 둘이라 하루 약 2,900행이 쌓이는데
지우는 잡이 선물 발송기 것 하나뿐이어서 2026-11-02에 **217 MB**(`public` 다음으로 큰 스키마)였다.
0304가 `cron-run-log-trim`(매일 04:41 UTC, 3일 초과 삭제)을 등록한다. 쌓인 것은 첫 실행에 지워지지만
디스크는 다시 써야 돌아온다.

```sql
delete from cron.job_run_details where start_time < now() - interval '3 days';
vacuum (full, analyze) cron.job_run_details;
```

스키마별 크기를 볼 때는 `public`만이 아니라 `cron`도 본다:

```sql
select n.nspname, pg_size_pretty(sum(pg_total_relation_size(c.oid))) as size
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r', 'm', 't') group by 1 order by sum(pg_total_relation_size(c.oid)) desc limit 10;
```


## 25 GB → 8 GB 아래로 — 2026-12-11 (0395)

`storage_report`로 잰 합이 **25.1 GB**였다. 지도 기지(`world_city_snapshots`) 15 GB·1,160만 행,
아레나(영웅·항목·보드) 약 3.5 GB, 시즌 건물 1.7 GB·141만 행. 지도는 0302 규칙(하루 + 기지별
최신)이 맞았는데 **매일 작업이 하루 10만 행까지만 지워서** 쌓이는 속도를 못 따라갔다.
아레나와 시즌 건물은 주인이 같은 날 기준을 정했다.

| 테이블 | 남기는 것 (0395) | 왜 그 예외가 있나 |
|---|---|---|
| `world_city_snapshots` | 하루 + 기지별 최신 + **수도전 시간대 전부** | 수도전 판정(0289/0290, 180일 보드)이 전투 중 도시 위치를 읽는다 |
| `arena_entries`(영웅은 따라 지워짐), `arena_snapshots` | 2주 + **플레이어별 최신 항목과 전투력 있는 최신 항목** | 시즈 시뮬레이터가 멤버의 전투력 있는 최신 아레나 덱을 쓴다(0386/0387) |
| `season_building_snapshots` | 30일 + **건물별로 30일 전의 최신 1건**(기간 시작 레벨) | 참여 보고서의 레벨 상승(0290)과 랭크의 연구소 레벨(0378)이 기간 시작 레벨을 읽는다. 손으로 정한 기간이 3~4주 |

알고 받아들인 것: Server Clash 비교(0345)의 "기지가 옮겼다·보호막이 바뀌었다"는 이제 최근
하루만 본다(전투력·킬·본부·트럭은 그대로). 30일보다 오래된 랭크 기간을 **다시 만들면** 시작
레벨을 못 찾는다 — 이미 만든 점수는 저장돼 있어 바뀌지 않는다.

### 순서 (0395가 적용된 뒤, SQL Editor)

1. **잰다.**

   ```sql
   select * from public.storage_report(10);
   select pg_size_pretty(pg_database_size(current_database()));
   ```

2. **센다.** 아무것도 지우지 않는다. 지도 1,160만 행을 훑어서 몇 분 걸릴 수 있다.

   ```sql
   select * from public.retention_purge();
   ```

   `world_city_snapshots`가 1,000만 행대, `arena_entries`·`season_building_snapshots`가 각각
   수십만~100만 행대면 예상대로다. `arena_snapshots`는 이 단계에서 적게 나온다 — 보드는 항목이
   먼저 지워진 뒤에야 비기 때문이다.

3. **지운다.** 빈 결과가 나올 때까지 같은 줄을 반복한다. 호출당 테이블마다 최대 200만 행이라
   지도는 6번쯤이다. 수집기는 계속 써도 된다(행 단위 잠금).

   ```sql
   select * from public.retention_purge(true, p_batch => 2000000);
   ```

   타임아웃이 나면 `p_batch => 500000`으로 줄인다.

4. **디스크를 돌려받는다.** 한 줄씩, 하나가 끝난 뒤 다음 줄. `VACUUM FULL`은 그 테이블을 잠가서
   그동안 지도·아레나·시즌 화면과 수집기의 그 테이블 쓰기가 기다린다(끝나면 이어진다).
   지도가 가장 오래 걸린다(15 GB 파일을 한 번 읽는다).

   ```sql
   vacuum (full, analyze) public.world_city_snapshots;
   vacuum (full, analyze) public.arena_entry_heroes;
   vacuum (full, analyze) public.arena_entries;
   vacuum (full, analyze) public.arena_snapshots;
   vacuum (full, analyze) public.season_building_snapshots;
   ```

5. 1번을 다시 돌려 줄었는지 본다. Supabase는 늘어난 디스크를 자동으로 줄이지 않으므로 사용량이
   내려온 뒤 대시보드에서 디스크 크기를 확인한다.

지운 행은 되돌릴 수 없다. 원본은 수집기 저널에만 남고, 저널도 정리(`prune-journal`)하면 사라진다.


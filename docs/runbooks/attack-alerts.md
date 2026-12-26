# 킬데이 공격 알림 (0397)

토요일 킬데이에 적이 우리 멤버 기지를 치면, 연맹 Discord 채널이 그 멤버를 **이름으로** 알리고, 사이트 계정에
Discord가 연결돼 있으면 **태그**한다. 주인 요청 2026-12-12.

## 무엇을 하나

- **데이터**: 지도가 그리는 행군(`push.world.march.new`, `push.world.march.world.get.new`)은 목표를 월드 객체 id
  (`targetUuid`)로 부른다. 도시 타일도 같은 id를 갖는다(`world_city_snapshots.raw` `"100"`). 수집기 파서
  `city_attacks` 1.0.0(world_trucks가 두 푸시 모두에서 부름)이 도시를 노린 행군을 `world_attack_marches`에
  **처음 본 때** 한 행으로 남긴다. 누구 것이든 남긴다 — 편 가르기는 DB가 명단으로 한다.

  | (type, target) | 뜻 | 12-05 킬데이 근거 |
  |---|---|---|
  | (0, 11) | 공격 | 391건, 전부 병력 있음. 처음 보인 뒤 중앙값 **6초**(최대 39초)에 닿음 — 하이브 옆으로 텔레포트해 오기 때문 |
  | (4, 17) | 정찰 | 68건, 전부 `armyWeight` 0 |
  | (1, 12) | 집결 | 모이는 동안(status 6) 보이고 `endTime` = 출발 시각, 매번 **180초** 앞 |

  세 종류 462건 **전부** 지도에서 본 도시와 id가 맞았다. 뜻은 이 성질에서 **추론** — 라벨 붙은 화면으로 확인 안 함.
  그날 WKD(585)가 CBFW 29명을 315번 공격, 259번이 첫 한 시간(02:xx UTC).

- **탐지**: `alerts-detect`(매분) 안의 `internal.detect_member_attacks()`. **킬데이만**(토 02:00 – 일 02:00 UTC).
  1. `member_attacked` 채널이 정해진 우리 연맹마다, 최신 명단의 멤버 중 지도에서 기지를 본 사람(최신 목격의 도시 id).
  2. 그 기지를 노린 행군 중 최근 15분에 잡힌 것, 우리 편 아닌 것(그 명단에 없고 그 연맹 약칭도 아님), 아직 안 알린 것.
  3. **집결**이 새로 있으면 바로 보낸다(출발까지 몇 분 있음).
     **공격**이 새로 있고 가장 새 것이 5분 안이며 그 멤버에 대해 10분 동안 말한 적 없으면 보낸다. 횟수와 누가 쳤는지를 담는다.
     **정찰**만으로는 안 보낸다(보낼 때 횟수로 같이 적음).
  4. 그 멤버 캐릭터가 Discord 연결된 계정에 붙어 있으면 태그(`internal.discord_user_id`, 0367). 없으면 이름만 — 채널의 간부가 움직일 수 있다.
- **메시지 예**: 제목 `Under attack — Nâdïnê` / `Rally incoming — Nâdïnê`, 본문
  `… was attacked 4 times, last <t:…:R>.` · `A rally on … by Leader [WKD] #585 sets off <t:…:R>.` · `Scouted 2 times.` ·
  `By: 小霖•Lin [WKD] #585 ×3, …` · `Base: #580 X:426 Y:434`. 10분 뒤 만료(`expires_at`).
- **`Base:` 좌표 (0456)**: 메시지에 담긴 가장 새 공격·집결이 닿은 칸(`target_pos`, x = pos % 1000 − 1, y = pos / 1000)을
  지도에서 마지막으로 본 기지와 견준다. 같은 서버에서 3칸 안이면 기지가 그대로 있는 것이라 **본 좌표**(정확함)를,
  아니면 그새 텔레포트한 것이라 **맞은 칸**을 적는다(기지 중심에서 3칸까지 어긋난다). 정찰은 맞은 것이 아니라 쓰지 않는다.
- **발송**: DB가 pg_net으로(`database_owned_events`에 `member_attacked`). `dw-notify`는 이 이벤트를 건너뛴다(`DATABASE_OWNED`).

**알 수 있는 한계**

- **'오는 중'이 아니라 '맞는 중'.** 공격은 보인 지 몇 초 만에 닿고, 행은 캡처 뒤 30–40초에 DB에 들어가며, 탐지는 1분마다.
  집결만 미리 알 수 있다.
- **수집기 카메라가 본 것만.** 행군은 카메라가 보는 지도(뷰포트 푸시)와 580 서버 행군(`push.world.march.new`)으로만 온다.
  킬데이엔 수집기 화면을 하이브에 두어야 한다. 8시간마다 도는 지도 스캔 매크로(BlueStacks `Pie64_3`,
  15:00Z 기준 — 토요일 07:00·15:00·23:00Z)가 그동안 카메라를 옮긴다. 토요일에 멈출지는 주인 결정.
- **기지를 지도에서 본 적이 있어야 한다.** 최신 목격의 도시 id로 맞춘다. 킬데이 아침에 하이브로 옮긴 멤버는 카메라가
  새 기지를 한 번 본 뒤부터 잡힌다(도시 id는 안정적: 3주 동안 약 6.4만 명 중 103명만 바뀜).

## 주인 몫 (머지 뒤, **순서 있음**)

1. `db push`로 **0397** 적용. 표가 먼저 있어야 새 파서의 행이 sync에서 실패하지 않는다.
2. 두 Windows PC에서 `git -C C:\darkwar-platform branch --show-current`가 `main`인지 보고 `git pull`, 그다음
   **Ingest**(새 파서)와 **Notify**(옛 `dw-notify`는 `member_attacked`를 pg_net과 **두 번** 보낸다) 재시작 —
   `collector-operations.md` §4-2 레시피. 3번 전에 끝낸다.
3. 관리자로 Settings › Notifications › **Member under attack (kill day)** 켜고 채널 고르기(예: `kill-day`). 연맹마다.
   기본 꺼짐.
4. 토요일: 수집기 화면을 하이브에 둔다. 스캔 매크로를 멈출지 정한다.
5. 첫 킬데이(2026-12-19)에 실제 메시지가 오는지, 태그가 폰 푸시로 오는지 본다.

## 확인 (한 번도 실제로 안 돌림)

pgTAP 397(44개)과 파서 단위 테스트만 통과. 저널(`C:\DW_data\live.db`)의 12-05 데이터로 종류·id 맞춤을 쟀을 뿐, 실제 Discord로는 미실행:

- 웹훅의 **사용자** 멘션이 폰 푸시를 보내는가 — 쉴드 알림(0367)과 같은 미확인.
- 위 표의 뜻(공격·정찰·집결)은 추론.
- 킬데이에 하이브가 계속 화면에 있었는지는 모른다 — 12-05에 29명이 잡힌 건 그날 카메라가 하이브 근처였다는 뜻일 뿐이다.

읽기 전용 확인(SQL 편집기):

```sql
-- 최근 킬데이에 우리 멤버 기지를 노린 행군 수, 종류별
select kind, count(*), min(captured_at), max(captured_at)
  from public.world_attack_marches
 where captured_at > now() - interval '8 days'
 group by kind;

-- 보낸 알림
select title, ping_user_id is not null as pinged, created_at, delivered_at, last_error
  from public.notification_outbox
 where event = 'member_attacked'
 order by created_at desc limit 20;
```

## 헷갈리기 쉬운 것

수도·터렛 공격은 행군 종류가 달라 알림에 안 들어온다(2026-12-26 저널: 수도·터렛 id를 노린 행군 종류가 `KINDS`에 하나도
없다). 수도전 중 수도 근처에서 울리는 알림은 **거기 세워 둔 기지**가 맞은 것이다. 주인 결정(12-26): 이 알림은 유지한다.

## 문제가 생기면

- 메시지가 없다 → ① 오늘이 킬데이인가(UTC 02:00 경계) ② 채널이 켜졌나 ③ `world_attack_marches`에 행이 들어오나
  (없으면 Ingest가 옛 코드거나 카메라가 하이브에 없다) ④ 그 멤버의 최신 `world_city_snapshots` 행에 `raw` `"100"`이 있나.
- 같은 알림이 두 번 → 옛 `dw-notify`(주인 몫 2번).
- 아군이 알림에 뜬다 → 그 사람이 최신 명단에 없고 약칭도 다르다(다른 우리 연맹 소속 등). 명단을 다시 캡처한다.

## 파일

- 파서: `services/collector/src/dw_collector/normalize/city_attacks.py`(world_trucks가 부름), 테스트
  `tests/test_normalize_city_attacks.py`, 픽스처 `protocol-fixtures/decoded/push.world.march.world.get.new/city_attacks_*.json`.
- DB(지금 탐지 함수는 `…0456_attack_alert_hit_place.sql`, 테스트 `456_…`): `supabase/migrations/20260728000397_member_attack_alerts.sql`, `supabase/tests/397_member_attack_alerts_test.sql`
  (76번 테스트의 소유 이벤트 목록도 갱신).
- `services/collector/src/dw_collector/notify/worker.py` `DATABASE_OWNED`(+ 테스트).
- 대시보드: `features/admin/NotificationsSetting.tsx` 한 줄, `packages/shared-types/src/database.types.ts`(손으로 — Docker 없음).
- 판정: `command_catalog.json`, `capture-sweep.md`(`push.alliance.attacker.add`·`get.world.attacker.info`는 참고:
  친 적만 있고 피해자는 없다).

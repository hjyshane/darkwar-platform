# 쉴드 만료 알림 (0367)

멤버가 자기 캐릭터에 켜 두면, 그 기지의 쉴드가 끝나기 전에 연맹 Discord 채널이 **그 사람을 태그**한다.
주인 요청 2026-12-04. 설계는 `docs/superpowers/specs/2026-12-04-shield-expiry-alerts-design.md`(PR 1 = 이것, PR 2 =
관리자 매칭, 아직 없음).

## 무엇을 하나

- **계정 페이지 › 계정 관리 › 쉴드 알림**: 내 캐릭터마다 켜기 체크박스, 시점 칩(3시간·1시간·30분·10분·끝날 때,
  기본 1시간·10분, 최대 4개). 캐릭터마다 "쉴드 ~까지 · 마지막 확인 N시간 전"을 보여 준다. 우리 명단에 없거나
  채널이 정해지지 않았으면 그 이유가 한 줄 뜬다.
- **Discord 연결**: 태그에는 Discord가 확인한 사용자 ID가 필요하다. Discord로 로그인한 계정은 이미 있다. 게임·이메일·
  구글 계정은 **Discord 연결** 버튼(Supabase `linkIdentity`)으로 붙인다. ID를 직접 입력받는 곳은 없다.
- **탐지**: `alerts-detect`(매분) 안의 `internal.detect_shield_alerts()`. 켜진 캐릭터마다 지도에서 마지막으로 본
  기지(`world_city_snapshots` 최신 행)의 `shield_end_at`을 보고, 최근 15분 안에 때가 된 단계 중 **가장 늦은 하나**만
  outbox에 넣는다. 키는 캐릭터·단계·종료 시각 — 쉴드를 다시 써서 종료가 바뀌면 다시 울리고, 2분 안의 흔들림은 같은
  쉴드로 본다.
- **보내지 않는 경우**: 본 순간 쉴드가 이미 꺼져 있었음, 우리 연맹 최신 명단에 없음(떠난 사람의 쉴드가 채널에 안
  올라가게), 그 연맹이 `shield_alert` 채널을 안 정함, 계정에 Discord ID 없음, 캐릭터 연결이 다른 계정으로 옮겨짐.
- **발송**: DB가 pg_net으로 보낸다(`database_owned_events`에 `shield_alert`). 메시지 `content`의 `<@ID>`와
  `allowed_mentions.users`가 그 한 사람만 연다. "10분 뒤 꺼짐"은 꺼진 뒤에는 보내지 않는다(`expires_at`).
- **테스트 보내기**: 계정 페이지 버튼. 실제 알림이 쓸 채널로 지금 태그 한 번. 계정당 10분에 한 번.
  답: queued / too_soon / no_discord / not_on_roster / no_channel / not_yours.

## 주인 몫 (머지 뒤, **순서 있음**)

1. **두 Windows PC의 `dw-notify`를 새 코드로 재시작** — `git pull` 후 `collector-operations.md` §4-2 레시피
   (`DarkWar-Notify`, 패턴 `*dw-notify*`). 옛 `dw-notify`는 `shield_alert`를 자기 것으로 알고 **pg_net과 함께 두 번
   보낸다.** 그래서 4번(채널 고르기) 전에 끝낸다. 1·2번 순서는 상관없다(새 코드는 마이그레이션 전에도 무해).
2. `db push`로 **0367** 적용.
3. Supabase 대시보드 › Authentication › Sign In / Providers › **Allow manual linking** 켜기. 꺼져 있으면 Discord 연결
   버튼이 오류를 낸다(Discord로 로그인한 사람은 상관없음). Discord 개발자 포털에는 할 일이 없다 — 콜백 주소는 로그인과 같다.
4. 관리자로 Settings › Notifications › **Shield ending** 켜고 채널 고르기. 연맹마다.
5. 자기 캐릭터로 켜고 **테스트 보내기** → 폰에 Discord 푸시가 오는지.
6. 실제 쉴드 하나가 끝나는 걸 기다려 1시간·10분 알림 확인.

## 확인 (한 번도 실제로 안 돌림)

pgTAP 367(45개)과 단위 테스트만 통과. 실제 Discord·실제 Auth로는 미실행:

- 웹훅의 **사용자** 멘션이 폰 푸시를 보내는가 — 역할 멘션도 아직 미확인(handover §3). 테스트 보내기가 첫 확인.
  그 사람이 서버에 없거나 채널을 못 보면 태그는 보여도 알림은 안 간다.
- `linkIdentity` 왕복: 버튼 → Discord 승인 → 사이트 처음 화면으로 돌아옴(로그인 버튼처럼 origin으로) → 계정 페이지에
  "Discord: 이름". 이미 다른 사이트 계정에 붙은 Discord면 Supabase가 거절하고 그 문구가 그대로 뜬다.
- 같은 쉴드가 매번 같은 epoch로 보이는가(2분 규칙으로 막아 둠).
- 시즌 맵 기지도 같은 필드를 갖는가.

**신선도가 정확도다.** 알림은 지도가 그 기지를 마지막으로 본 값이다. 우리 멤버 기지를 얼마나 자주 다시 보는지 재려면
(읽기 전용, SQL 편집기):

```sql
with latest as (
  select distinct on (game_uid) game_uid, captured_at, shield_end_at
  from public.world_city_snapshots
  where alliance_code = 'CBFW' and captured_at > now() - interval '14 days'
  order by game_uid, captured_at desc
)
select count(*) as bases,
       count(*) filter (where captured_at > now() - interval '1 hour')   as seen_1h,
       count(*) filter (where captured_at > now() - interval '6 hours')  as seen_6h,
       count(*) filter (where captured_at > now() - interval '24 hours') as seen_24h
from latest;
```

## 문제가 생기면

- 계정 페이지의 "마지막 알림 실패: …"가 outbox 행의 `last_error`다.
- 관리자: `select event, title, ping_user_id, created_at, delivered_at, expired_at, last_error from notification_outbox
  where event = 'shield_alert' order by created_at desc limit 20;`
- 같은 알림이 두 번 왔다 → 1번(옛 `dw-notify`)을 의심한다.

## 파일

- `supabase/migrations/20260728000367_shield_expiry_alerts.sql`, `supabase/tests/367_shield_expiry_alerts_test.sql`
  (76번 테스트의 소유 이벤트 목록도 갱신), 스텁 `scripts/pgtap/supabase-stub.sql`에 `auth.identities`.
- `services/collector/src/dw_collector/notify/worker.py` `DATABASE_OWNED`(+ 테스트).
- 대시보드: `features/account/ShieldAlertSetting.tsx`·`shieldAlerts.ts`, `features/admin/NotificationsSetting.tsx` 한 줄,
  9개 언어 카탈로그, 둘러보기 빌드 픽스처.

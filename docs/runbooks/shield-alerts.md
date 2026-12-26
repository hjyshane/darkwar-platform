# 쉴드 꺼짐 알림 (0367 · 0398 · 0443)

멤버가 자기 캐릭터에 켜 두면, 킬데이에 그 기지가 쉴드 없이 보일 때 연맹 Discord 채널이 **그 사람을 태그**한다.
주인 요청 2026-12-04. 처음 설계는 `docs/superpowers/specs/2026-12-04-shield-expiry-alerts-design.md`(손으로 짝짓기는 0437,
`discord-bot.md` 「Who is who」).

## 쉴드가 언제 끝나는지는 알 수 없다 (0443, 2026-12-26)

지도 타일의 쉴드 종료 시각(`shield_end_at`)은 실제보다 **며칠 늦다**. 게임이 로그인 때 각 계정에 알려 주는 진짜 종료와 우리
계정들로 견줘 보니 8개 중 8개가 38–161시간 늦었고, 늦는 양은 쉴드마다 달라 되돌릴 규칙이 없다. 10월 8일에는 정확했다.

- **믿을 수 있는 것**: 본 순간 쉴드가 있었나(`shield_end_at > captured_at`)와 언제 봤나. 그것만 화면에 쓴다.
- **하면 안 되는 것**: `shield_end_at`을 지금 시각과 비교하기, 남은 시간·끝나는 시각을 보여 주기. 같은 쉴드인지 가리는 키로는 써도 된다.
- **없앤 것**: 0367의 "끝나기 N분 전"(Discord)과 웹 푸시 `shield_ending`, 레이더의 `enemy_ending`과 ⏰의 10분 전, 시점 칩, "1시간 안에 끝남"
  필터. `shield_alerts.steps`와 `set_shield_alert`의 `p_steps`는 남아 있지만 아무도 읽지 않는다.
- 연맹이 저장한 문구의 `{ends_in}`·`{ends_at}`은 빈칸으로 나온다.

## 무엇을 하나

- **계정 페이지 › 계정 관리 › 쉴드 알림**: 내 캐릭터마다 켜기 체크박스. 캐릭터마다 "보호막 있음/없음 · N시간 전 목격"을 보여 준다.
  우리 명단에 없거나 채널이 정해지지 않았으면 그 이유가 한 줄 뜬다.
- **Discord 연결**: 태그에는 Discord가 확인한 사용자 ID가 필요하다. Discord로 로그인한 계정은 이미 있다. 게임·이메일·
  구글 계정은 **Discord 연결** 버튼(Supabase `linkIdentity`)으로 붙인다. 연결하지 않은 사람은 관리자가 Settings › Access ›
  **Discord tags**에서 정한다(0437). 본인이 연결한 Discord가 있으면 그쪽이 이긴다.
- **탐지**: 킬데이의 `internal.detect_shield_down()`(아래 0398)뿐이다.
- **보내지 않는 경우**: 우리 연맹 최신 명단에 없음(떠난 사람의 쉴드가 채널에 안
  올라가게), 그 연맹이 `shield_alert` 채널을 안 정함, 계정에 Discord ID 없음, 캐릭터 연결이 다른 계정으로 옮겨짐.
- **발송**: DB가 pg_net으로 보낸다(`database_owned_events`에 `shield_alert`). 메시지 `content`의 `<@ID>`와
  `allowed_mentions.users`가 그 한 사람만 연다.
- **테스트 보내기**: 계정 페이지 버튼. 실제 알림이 쓸 채널로 지금 태그 한 번. 계정당 10분에 한 번.
  답: queued / too_soon / no_discord / not_on_roster / no_channel / not_yours.

## 킬데이 "쉴드 꺼짐" (0398)

**왜.** 0367은 12-05~12-13 동안 실제 알림을 **한 번도** 만들지 않았다(outbox에 테스트 2건뿐, 켠 사람 5명). 그 주를
로컬 저널로 탐지기에 다시 돌려도 0건 — 고장이 아니라 때가 안 온다. 쉴드는 끝까지 가지 않고 **일찍 갈아 쓰거나
깨진다.** (지금은 이유가 하나 더 있다: 그 종료 시각 자체가 틀렸다 — 0443.) 한 멤버의 쉴드 종료 시각은 한 주에 9번, 다른 멤버는 10번 바뀌었고, 카메라 앞에서 끝난 두 개(12-13
02:10·02:11)는 끝나기 12초·76초 전에야 처음 보였다. 킬데이에 필요한 건 "곧 끝남"이 아니라 **"지금 열려 있음"**이다.

- **누가**: 쉴드 알림을 켠 캐릭터 전부(같은 설정, 따로 켜지 않는다). 계정 페이지 문구에 한 줄 추가.
- **언제**: 킬데이(토 02:00 ~ 일 02:00 UTC, `internal.is_kill_day`)에만, `alerts-detect` 매분
  `internal.detect_shield_down()`.
- **조건**: 최신 목격에 쉴드 없음(`shield_end_at` 없음, 또는 목격 시각 이전 = 깨짐) **이고 15분 안**, 그 전 7일 안에
  쉴드가 있던 목격이 있고, 그 뒤로 쉴드 없는 목격이 **두 번 이상**(타일 하나가 필드를 빠뜨리는 일이 가끔 있다).
- **기록 표 `internal.shield_last_up`**: 지도 기록은 보존 정책(0395)으로 기지별 **하루 + 최신 1건**만 남는다. 그래서
  탐지기는 킬데이가 아니어도 매분 돌며, 켠 캐릭터마다 최신 목격이 쉴드 켜짐이면 그것을 한 줄로 적어 둔다(같은 목격이면
  안 씀). 킬데이에는 지도에 남은 것과 이 표 중 **더 최근** 것을 "잃은 쉴드"로 쓴다. push 때 지도에 남은 것으로 한 번 채운다.
  Codex 리뷰(#768)로 보탬 — 목요일에 본 쉴드는 토요일엔 지도에 없다.
- **한 번만**: 키 `shield_down:<player>:<잃은 쉴드 종료 epoch>`. (±2분은 같은 쉴드로 본다.)
  캐릭터당 **10분에 한 번** — 깨고 다시 쓰는 사람이 채널을 도배하지 않게.
- **메시지**: 제목 "Shield down — 이름", 처음 열린 채 보인 때(상대 시각), 기지
  좌표, "공격해서 직접 깼다면 무시". `alarm_step = 'down'`, 30분 뒤 만료.
- 라우팅·태그·발송은 0367 그대로(`shield_alert` 채널, Discord ID, pg_net). `dw-notify`는 바꿀 것 없음.
- **한계**: 지도가 그 기지를 봐야 한다. 12-12 킬데이처럼 수집기 게임이 꺼져 있으면 아무것도 안 온다.

주인 몫: `db push`로 **0398** 적용. 그 밖엔 없다(채널·설정은 0367 것을 쓴다).

## 주인 몫 (머지 뒤, **순서 있음**)

1. **두 Windows PC의 `dw-notify`를 새 코드로 재시작** — `git pull` 후 `collector-operations.md` §4-2 레시피
   (`DarkWar-Notify`, 패턴 `*dw-notify*`). 옛 `dw-notify`는 `shield_alert`를 자기 것으로 알고 **pg_net과 함께 두 번
   보낸다.** 그래서 4번(채널 고르기) 전에 끝낸다. 1·2번 순서는 상관없다(새 코드는 마이그레이션 전에도 무해).
2. `db push`로 **0367** 적용.
3. Supabase 대시보드 › Authentication › Sign In / Providers › **Allow manual linking** 켜기. 꺼져 있으면 Discord 연결
   버튼이 오류를 낸다(Discord로 로그인한 사람은 상관없음). Discord 개발자 포털에는 할 일이 없다 — 콜백 주소는 로그인과 같다.
4. 관리자로 Settings › Operations › Discord notifications › **Shield alerts** 켜고 채널 고르기. 연맹마다.
5. 자기 캐릭터로 켜고 **테스트 보내기** → 폰에 Discord 푸시가 오는지.
6. 0443은 머지 뒤 `db push`. 사이트가 먼저 배포되므로 그 사이엔 옛 알림이 그대로 나간다 — 바로 이어서 한다.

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

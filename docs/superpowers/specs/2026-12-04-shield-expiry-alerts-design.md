# 내 쉴드 만료 알림 (디스코드 개인 태그) — 설계

상태: 주인 승인 대기 초안, 2026-12-04. 주인 요청 같은 날("게임이랑 디스코드를 연동해서
쉴드 만료 알림을 디스코드로 태그해서"). 두 안 중 ① 본인 쉴드를 골랐다. ② 관심 연맹의 쉴드
만료 알림은 이 설계에 없다(§9). 같은 날 추가 요청: 디스코드 서버 명단을 불러와 관리자가 사이트
계정과 짝짓는 경로를 본인 연결 버튼과 함께 둔다(§4.2.2–4.2.3).

마이그레이션 번호는 `supabase/migrations/20260728000NNN_*.sql`의 끝 네 자리.

## 1. 왜

멤버가 쉴드가 꺼지는 줄 모르고 자거나 일하다 기지가 털린다. 게임 안 알림만으로는 부족하다.
멤버가 자기 캐릭터에 알림을 켜 두면, 쉴드가 꺼지기 전에 연맹 디스코드 채널에서 **그 사람을
직접 태그**해 알려 준다.

성공 기준: 알림을 켠 멤버는 쉴드 종료 1시간 전과 10분 전에 폰으로 디스코드 푸시를 받는다.
알림에는 끝나는 시각(각자 시간대로 표시)과 그 쉴드를 마지막으로 본 시각이 함께 적혀 있다.

## 2. 이미 있는 것

| 조각 | 어디 | 지금 |
|---|---|---|
| 쉴드 종료 시각 | `world_city_snapshots.shield_end_at` (0262) | 맵 타일의 `protectEndTime`(필드 3.11, 클라이언트가 이름을 붙임). 초 단위 epoch이고, 화면 값과 8초 차이로 맞음을 확인했다(`protocol/worldmap.py:47`). **그 기지를 본 순간의 값**이다. 쉴드를 다시 쓰면 타이머가 이어지는 게 아니라 새로 시작하므로 값이 줄어들 수도 있다. |
| 최신 목격 조회 | 인덱스 `(game_uid, captured_at desc)` (0137) | 캐릭터 하나의 최신 행을 인덱스 한 번으로 찾는다. `x`, `y`, `map_server_id`(0318)도 같은 행에 있다. |
| 캐릭터 ↔ 사이트 계정 | `user_players` (0193) | 플레이어 하나에 계정 하나, 계정 하나에 캐릭터 여럿. 게임 로그인(0365)으로 연결이 쉬워졌다. |
| 연맹 소속 | `alliance_roster_latest` (0152), `alliances.is_own` | 소속은 언제나 여기서 읽는다(CLAUDE.md). `players.current_alliance_id`는 쓰지 않는다. |
| 디스코드 발송 | `notification_outbox` → `internal.deliver_owned_alerts` (0324), pg_cron `alerts-detect` 매분 (0131) | pg_net으로 웹훅에 POST. `expires_at`이 지난 행은 보내지 않고 버린다. 역할 태그는 `content`의 `<@&id>`와 `allowed_mentions.roles`로 한다(`internal.alert_payload`). |
| 채널 라우팅 | `internal.alert_channel(event, alliance)` (0199), 화면 `features/admin/NotificationsSetting.tsx` | 연맹마다 이벤트별 채널 이름을 정한다. 꺼져 있으면 null이 돌아오고, 그러면 아무것도 보내지 않는다. |
| 디스코드 로그인 | `LoginPage.tsx` `signInWithOAuth({provider:'discord'})` | 디스코드로 로그인한 계정은 `auth.identities`에 `provider='discord'`, `provider_id` = 디스코드 사용자 ID가 있다. **저장소 어디에서도 아직 읽지 않는다.** |

| 서버 안의 봇과 토큰 | `internal.gift_discord_feed` (0358), `runbooks/gift-codes.md` | 12-03부터 봇이 `bot` 범위로 연맹 서버에 들어와 있다(View Channel·Read Message History만). DB가 봇 토큰을 들고 pg_net으로 디스코드 REST를 부른다. 토큰은 `internal`에 있고, 그것을 돌려주는 함수는 없다. |
| 계정 ↔ 플레이어 승인 화면 | `features/admin/MembersSetting.tsx`, `members.manage` (0068) | 관리자가 계정과 캐릭터를 잇는 곳이다. 디스코드 짝짓기도 이 옆에 둔다. |

**없는 것**: 디스코드로 로그인하지 않은 계정(게임·이메일·구글)의 디스코드 ID. 로컬
`supabase/config.toml`의 `enable_manual_linking = false`다. 프로덕션 설정은 확인하지 못했다.
서버 멤버 명단을 읽는 코드도 없다.

## 3. 주인 결정 (2026-12-04)

- **기본 시점은 종료 1시간 전과 10분 전.** 각자 계정 페이지에서 바꿀 수 있다.
- **디스코드로 로그인하지 않은 사람은 계정 페이지의 "디스코드 연결" 버튼으로 연결한다**
  (Supabase manual linking). ID는 디스코드 OAuth가 확인해 주므로 직접 입력받지 않는다. 직접
  입력을 받으면 남을 태그하게 만들 수 있다.
- **기록이 오래됐어도 보낸다.** 대신 "마지막 확인 N시간 전"을 표시한다. 본인 알림이라 틀려도
  "쉴드를 확인하세요" 한 번으로 끝나고, 맞으면 기지를 지켜 준다.
- **관리자 매칭도 함께 둔다.** 연맹 역할을 가진 디스코드 서버 멤버를 불러와 관리자가 사이트 계정과
  짝짓는다. 멤버가 아무것도 하지 않아도 되고, 게임 로그인으로 만든 계정도 태그할 수 있다. 본인 연결
  버튼은 남긴다. 본인이 증명한 연결이 관리자 연결보다 우선한다(§4.2).

## 4. 설계

### 4.1 설정 표 `public.shield_alerts`

```sql
create table public.shield_alerts (
  player_id uuid primary key references public.players (player_id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  enabled boolean not null default true,
  steps int[] not null default '{60,10}',   -- 종료 몇 분 전. 0 = 꺼지는 순간
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shield_alerts_steps check (
    cardinality(steps) between 1 and 4 and 0 <= all (steps) and 1440 >= all (steps))
);
```

- 키를 `player_id` 하나로 둔다. 플레이어 하나에 계정이 하나라는 규칙(`user_players`)을 그대로 따른다.
- RLS: `select`는 자기 행만 허용한다(`user_id = auth.uid()`). 브라우저에는 insert·update·delete
  권한을 주지 않는다. 쓰기는 definer 함수 `set_shield_alert(p_player_id, p_enabled, p_steps)` 하나로만
  하고, 이 함수는 `user_players`에서 그 캐릭터가 **호출한 사람의 것인지** 확인한다. 아니면 `42501`로,
  단계가 비었거나 0–1440 밖이면 `22023`으로 거절한다(`RAISE` — 남겨야 할 쓰기가 없으니 함정이 아니다.
  메시지는 화면에 그대로 보여 준다). 단계는 중복을 빼고 늦은 것부터 정렬해 저장한다.
- 탐지기가 매 틱 `user_players`를 다시 조인한다. 그래서 캐릭터 연결이 풀리거나 다른 계정으로
  옮겨지면, 남은 설정 행이 있어도 알림이 나가지 않는다.

### 4.2 디스코드 ID: 두 경로

계정 하나의 디스코드 ID는 `internal.discord_user_id(p_user uuid) returns text` **한 곳에서만** 정한다.
우선순위는 이렇다.

1. **본인 증명**: `auth.identities`에서 `provider = 'discord'`인 행의 `provider_id`. 디스코드로
   로그인했거나 아래 연결 버튼으로 붙인 것이다. 디스코드 OAuth가 본인임을 확인했다. 여러 개면
   `last_sign_in_at`이 가장 최근인 것을 쓴다.
2. **관리자 매칭**: `public.discord_links`의 행 중 본인이 "내가 아님"이라고 하지 않은 것.

둘 다 있는데 값이 다르면 1을 쓰고, 관리자 화면에 경고를 띄운다. 값은 `~ '^[0-9]{17,20}$'` 검사를
통과한 것만 쓴다. definer 함수가 auth 스키마를 읽는 건 0199:458에 선례가 있다. 실행 권한은
service_role과 내부 함수에만 준다.

#### 4.2.1 본인 연결 버튼

계정 페이지에서 `supabase.auth.linkIdentity({ provider: 'discord', options: { redirectTo: origin } })`를
부른다. 로그인 상태여야 하고, 디스코드가 본인임을 확인한다. 연결 상태는
`supabase.auth.getUserIdentities()`로 보여 준다. 해제 버튼은 만들지 않는다. 알림을 끄면 충분하다.
그 디스코드 계정이 이미 **다른 사이트 계정**에 붙어 있으면 Supabase가 거절한다. 이때는 "이
디스코드는 다른 계정에 연결돼 있습니다. 그 계정으로 로그인해서 켜세요"를 보여 준다.

#### 4.2.2 관리자 매칭: 디스코드 명단 가져오기

디스코드에는 채널별 멤버 목록이 없다. 채널을 누가 보는지는 역할 권한으로 정해진다. 그래서
"연맹 채널 명단"은 **연맹 역할을 가진 서버 멤버**로 읽는다.

- **설정**: 연맹별 `alliance_settings`에 새 키 `discord_roster` = `{guild_id, role_id}`를 둔다.
  관리자가 디스코드 개발자 모드로 ID를 복사해 넣는다. 알려진 키 목록은 세 곳(제약,
  `save_alliance_setting`, `freeze_alliance_settings`, 0342 주석)에 있으니 같이 고친다.
- **토큰**: 0358이 저장한 봇 토큰(`internal.gift_discord_feed.bot_token`)을 쓴다. 이 토큰의 두 번째
  사용처가 되므로 `internal.discord_bot_token()` 함수 하나로만 읽는다. 나중에 토큰을 일반 표로
  옮길 때 바꿀 곳이 하나로 줄어든다. 토큰을 돌려주는 공개 함수는 만들지 않는다. 봇은 이미
  `bot` 범위로 연맹 서버에 들어와 있다(12-03). 멤버 목록에는 채널 권한이 필요 없고, 인텐트만 있으면 된다.
- **요청**: 관리자가 "디스코드에서 불러오기"를 누르면 `request_discord_member_pull()`
  (`members.manage`, 지금 연맹)이 pg_net으로 `GET /api/v10/guilds/<guild>/members?limit=1000&after=<id>`를
  `Authorization: Bot …`과 함께 보낸다. 선물 피드처럼 비동기로 처리한다. 다음 `alerts-detect` 틱에
  `net._http_response`를 읽고, 1,000명이 꽉 차 있으면 다음 쪽을 요청한다. 상태(`requested`/`done`/
  `failed`, 인원, 오류)는 `internal.discord_member_pulls`에 두고 화면이 읽는다.
- **저장**: 응답에서 **그 역할을 가진 사람만** `public.discord_members(alliance_id, discord_user_id,
  username, global_name, nick, fetched_at)`에 넣는다. 그 연맹의 이전 행은 같은 트랜잭션에서
  바꾼다. 아바타·가입일 같은 나머지 필드는 버린다. 응답 원문(서버 전체의 이름)은
  `net._http_response`에 몇 시간 남는다. 선물 피드와 같은 한계다.
- **오류**: 401이면 토큰 문제, 404면 서버 ID 문제다. 403이면 "Server Members Intent를 켜거나 봇
  권한을 확인하세요"를 보여 준다. 인텐트가 꺼졌을 때의 정확한 응답 코드는 확인하지 못했다.
- **RLS**: `discord_members`는 `members.manage`와 0194 방식 `alliance_scope`로만 읽는다. 쓰기는
  함수만 한다. 음성 pgTAP 테스트를 쓴다.

#### 4.2.3 관리자 매칭: 짝짓기

화면은 Settings › Members 아래 `DiscordLinksSetting.tsx`다. 플레이어 연결을 승인하는
`MembersSetting.tsx` 옆이다.

- `discord_link_board()`(definer, `members.manage`, 지금 연맹)는 지금 연맹의 사이트 계정마다 한 행을
  돌려준다. 담는 것: 계정 이름(MembersSetting과 같은 출처), 캐릭터 이름들, 현재 연결(본인·관리자·
  없음, 관리자 연결이면 누가 언제 했는지), "내가 아님" 표시, **제안**.
- **제안은 정확히 같은 이름만** 한다. 서버 닉네임, `global_name`, `username` 순으로 본다. 앞에 붙은
  연맹 태그(`[TAG]`, `(TAG)`, `TAG |`)와 공백·대소문자를 떼고, 같은 규칙으로 정리한 캐릭터 이름과
  비교한다. 양쪽 모두 후보가 하나뿐일 때만 제안한다. 비슷한 이름(편집 거리) 매칭은 하지 않는다.
  비슷한 이름 둘은 곧바로 잘못된 태그가 된다.
- 짝이 없는 디스코드 멤버 목록도 함께 보여 준다. 누가 사이트에 가입하지 않았는지 보인다.
- 버튼은 셋이다. 한 줄씩 **연결**, 제안이 있는 것을 한꺼번에 처리하는 **정확히 일치 N개 연결**
  (확인 창), **연결 끊기**. 직접 고를 때는 그 연맹의 `discord_members`에서 검색한다.
- `link_discord_member(p_user, p_discord_user_id)`는 다음 조건을 모두 확인한다. `members.manage` 권한,
  그 계정이 지금 연맹 소속(0193 역할 기준), 그 ID가 지금 연맹 명단에 있음, 다른 계정에 이미 연결돼
  있지 않음, 그 계정이 "내가 아님"이라고 한 바로 그 ID가 아님. 하나라도 어긋나면 상태 값을 돌려준다.

```sql
create table public.discord_links (
  user_id uuid primary key references auth.users (id) on delete cascade,
  discord_user_id text not null unique check (discord_user_id ~ '^[0-9]{17,20}$'),
  linked_by uuid references auth.users (id),
  linked_at timestamptz not null default now(),
  disputed_at timestamptz   -- 본인이 "내가 아님"이라고 함
);
```

- RLS: 본인은 자기 행을 읽고, `members.manage`는 자기 연맹 계정의 행을 읽는다. 쓰기는 함수만 한다.
- **"내가 아님"**: 본인이 계정 페이지에서 누르면 `dispute_discord_link()`가 `disputed_at`을 채운다.
  리졸버는 그 행을 무시하고, 관리자 화면에 표시가 뜬다. 관리자가 **다른** ID로 다시 연결하면 표시가
  지워진다. 같은 ID로는 다시 연결할 수 없다.
- 관리자 연결의 표시 이름은 `my_discord_link()`(definer, 자기 행만)가 `discord_members`에서 읽어 준다.
  일반 멤버는 `discord_members`를 읽을 수 없다.

### 4.3 탐지 `internal.detect_shield_alerts()`

`alerts-detect` 매분 틱에 함수 하나를 더한다(0131처럼 cron을 unschedule한 뒤 다시 schedule).
켜진 설정마다 다음을 한다.

1. **최신 목격**: 그 캐릭터 `game_uid`의 `world_city_snapshots` 최신 행 하나(`lateral … limit 1`).
   `shield_end_at > now()`이고 `shield_end_at > captured_at`(본 순간에 쉴드가 켜져 있었음)일 때만
   대상으로 삼는다.
2. **연맹**: 그 플레이어가 들어 있는 `alliance_roster_latest`의 우리 연맹(`is_own`).
   **명단에 없으면 보내지 않는다.** 그래야 떠난 사람의 쉴드가 연맹 채널에 올라가지 않는다.
3. **채널**: `internal.alert_channel('shield_alert', 연맹)`. null이면 보내지 않는다.
4. **디스코드 ID**: `internal.discord_user_id(user_id)`. 없으면 보내지 않는다. 아무도 태그하지
   않는 알림은 채널 소음일 뿐이다. 계정 페이지가 "디스코드 연결 안 됨"을 경고한다(§4.6).
5. **때가 된 단계**: 단계 `m`마다 `fire_at = shield_end_at - m분`. `fire_at`이 `(now-15분, now]`
   안에 있는 단계 중 **`fire_at`이 가장 늦은 하나만** 보낸다. 쉴드를 처음 본 게 종료 5분 전이면
   60분·10분 알림을 둘 다 보내지 않고 10분 알림 하나만 보낸다(문구는 `<t:…:R>`이라 실제 남은
   시간이 표시된다).
6. **한 번만**: 키는 `shield_alert:<player_id>:<m>:<shield_end epoch>`, `on conflict do nothing`.
   쉴드를 다시 써서 종료 시각이 바뀌면 키가 달라지므로 새 시각에 다시 울린다. 0323의 지터 규칙도
   같이 쓴다. 같은 플레이어·단계에 `anchor_at`이 2분 안인 행이 이미 있으면 보내지 않는다.
   같은 쉴드는 매번 같은 epoch 값으로 보일 것으로 예상하지만 확인하지 않았기 때문이다(§8).
7. **유효 기간**: `expires_at = least(fire_at + 15분, shield_end_at)`. 단 `m = 0`이면
   `fire_at + 15분`이다. "10분 뒤 꺼짐"을 꺼진 뒤에 보내지 않기 위해서다.

outbox 행에는 `event='shield_alert'`, `anchor_at = shield_end_at`, `alarm_step = m::text`,
새 열 `ping_user_id`, `player_id`(외래 키 없음. `schedule_event_id`와 같은 이유로 기록이 원본보다
오래 남는다)를 채운다. outbox에는 연맹 열이 없다. 연맹은 3단계에서 고른 채널로만
갈린다(0199의 다른 생산자와 같다).

### 4.4 문구

다른 알람(0323)처럼 영어로 쓰고, 시각은 디스코드 타임스탬프로 넣어 각자의 시간대로 보이게 한다.

```
content:  <@123456789012345678> Shield ending — {캐릭터 이름}
embed:    title        Shield ending — {캐릭터 이름}
          description  {이름}'s shield ends <t:END:F> (<t:END:R>).
                       Base: #{map_server} X:{x} Y:{y}
                       Last seen <t:CAPTURED:R>. If you have shielded again since then, ignore this.
```

`content`는 태그 뒤에 제목을 그대로 붙인다(푸시 알림에 보이는 한 줄). `m = 0`이면 제목이
"Shield down — {이름}"이고, 테스트는 "Test: shield alert — {이름}"이다. 이름은 디스코드 마크다운 문자를
이스케이프한다. 이름과 좌표는 탐지할 때 그 행에서 읽어 둔다. 기지를 한 번도 못 봤으면 "Last seen" 대신
"Not seen on the map yet."이다.

### 4.5 발송: 개인 태그

- `internal.alert_payload(title, body, ping_role_id, ping_user_id)` 4인자판을 만든다. 사용자가
  있으면 `content`에 `<@id>`를 넣고 `allowed_mentions = {parse: [], users: [id]}`로 그 한 사람만
  연다. 역할과 사용자를 둘 다 받으면 둘 다 연다. 3인자판은 4인자판에 null을 넘기는 껍데기로
  남겨서 0324 테스트를 그대로 둔다.
- `internal.next_alerts`는 `o.ping_user_id`를 넘기도록 다시 정의한다.
- `internal.database_owned_events()`에 `'shield_alert'`를 더한다.
- 디스코드는 웹훅 메시지의 사용자 멘션도 `allowed_mentions.users`에 있으면 알림을 보낸다. 단 그
  사람이 **그 서버에 있고 채널을 볼 수 있어야** 한다. 이 경로는 실제로 시험한 적이 없다. 테스트
  버튼(§4.6)이 첫 확인이다.

### 4.6 화면

- **Settings › Notifications**(`NotificationsSetting.tsx`): 이벤트 `shield_alert` "Shield ending"
  한 줄을 더한다. 기본은 꺼짐이다. 관리자가 채널을 정하기 전에는 아무것도 나가지 않는다.
- **계정 페이지 › 쉴드 알림**(`features/account/ShieldAlertSetting.tsx`, `GameSignInSetting.tsx`와
  같은 모양):
  - 맨 위에 디스코드 상태를 보여 준다(§4.2). 경우는 셋이다.
    - "@이름 (본인 연결)"
    - "@이름 (관리자가 연결)"과 **내가 아님** 버튼
    - "연결 안 됨"과 **디스코드 연결** 버튼
  - 내 캐릭터마다 한 줄: 켜기 체크박스, 단계 칩(3시간·1시간·30분·10분·꺼질 때, 기본 1시간·10분).
    "쉴드 ~까지 · 마지막 확인 N시간 전" 또는 "쉴드 기록 없음"을 함께 보여 준다.
  - 경고는 사람이 고칠 수 있는 것만 한 줄씩 보여 준다. "디스코드 연결 안 됨",
    "연맹이 이 알림 채널을 아직 정하지 않음", "우리 연맹 명단에 없음".
  - **테스트 보내기**: `send_shield_alert_test(p_player_id)`가 지금 시각으로 한 줄을 넣는다.
    키 `shield_alert_test:<user_id>:<10분 구간>`으로 10분에 한 번까지다. 상태 값
    (`queued`/`too_soon`/`no_channel`/`no_discord`/`not_on_roster`/`not_yours`)을 돌려준다. 제한에 걸려도
    `RAISE`하지 않는다(CLAUDE.md 함정).
  - 마지막 전송 시각과 오류(`delivered_at`/`last_error`)를 보여 준다. definer 함수
    `my_shield_alerts()`가 내 캐릭터의 outbox 행에서만 읽는다.
- 읽기는 `my_shield_alerts()` 하나로 한다. 캐릭터 하나에 한 행(사람을 세는 화면 규칙)이다.
  새 문구는 9개 언어 카탈로그에 넣는다.

## 5. 정해 둔 것 (대안을 버린 이유)

- **채널 태그를 쓰고 DM은 쓰지 않는다.** 슬래시 명령 Worker는 자격 증명을 들고 있지 않다
  (`runbooks/discord-bot.md`). 하지만 0358부터 **DB가 봇 토큰을 들고 있다**
  (`internal.gift_discord_feed`, 12-03 연맹 서버에서 가동). 그러니 DM도 기술적으로는 된다. 그래도
  채널 태그를 고른 이유는 셋이다. 웹훅 경로(만료·재시도·전송 기록)가 이미 있다. DM은 사람마다 DM
  채널을 여는 요청이 하나 더 필요하다. 서버 멤버의 DM을 막아 둔 사람에게는 아무 말 없이 실패한다.
- **간부가 남의 캐릭터에 켜지 않는다.** 태그는 받는 사람의 동의가 요점이다. 본인만 켠다.
  관리자 매칭(§4.2.2–4.2.3)은 **누구를 태그할지만** 정한다. 알림을 켜는 건 여전히 본인이다.
- **쉴드 시각이 채널에 보이는 것.** 같은 정보가 이미 멤버에게 지도(`map_atlas`, 0262)로 보인다.
  새로 드러나는 건 "이 사람이 알림을 켰다" 정도다. 채널에 연맹 밖 사람이 있다면 관리자가 채널을
  고를 때 판단할 일이다.
- **자동으로 쉴드를 쓰지 않는다.** 쉴드 사용은 ADR-0003 허용 목록에 없다. 넣으려면 그 목록에 대한
  리뷰가 필요하다. 이 설계는 알림만 한다.

## 6. 주인 몫 (머지 뒤, 순서 있음)

1. `db push`로 이번 마이그레이션을 적용한다. 번호는 푸시하는 순간 `origin/main` 기준으로 정한다
   (지금이면 0367).
2. Supabase 대시보드 › Authentication › Sign In / Providers › **Allow manual linking**을 켠다.
   디스코드 개발자 포털에는 할 일이 없다. 콜백 주소는 로그인용과 같다.
3. 관리자로 Settings › Notifications › Shield ending에서 채널을 고른다. 연맹마다 한다.
4. 자기 캐릭터로 켜고 **테스트 보내기**를 누른다. 폰에 푸시가 오는지 본다.
5. 실제 쉴드 하나가 끝나는 걸 기다려 1시간·10분 알림을 확인한다.

관리자 매칭(PR 2, §10) 뒤에는 다음을 한다.

6. Developer Portal › 앱 › Bot › **Server Members Intent**를 켠다. 100개 서버 미만 봇은 스위치만
   켜면 된다. 0358 때 Message Content Intent를 켠 것과 같은 화면이다.
7. 관리자로 Settings에 서버 ID와 연맹 역할 ID를 넣는다. 연맹마다 한다.
8. Settings › Members › 디스코드에서 **불러오기**를 누르고, 정확히 일치하는 짝부터 연결한다.
9. 관리자 연결로만 디스코드가 붙은 계정 하나로 테스트 보내기를 해서, 그 사람이 태그되는지 본다.

## 7. 시험

- pgTAP(새 번호), 음성 테스트 먼저:
  - 다른 사용자는 내 `shield_alerts` 행을 못 읽는다.
  - 내 것이 아닌 캐릭터에 `set_shield_alert`를 부르면 `42501`로 거절된다(행도 안 생긴다).
  - anon과 authenticated는 `internal.*`를 못 부른다.
- 탐지:
  - 60·10분 단계가 제때 한 번씩 울린다.
  - 같은 틱을 두 번 돌려도 행은 하나다.
  - 종료 시각이 바뀌면 새로 울리고, 2분 안에서 흔들리면 다시 울리지 않는다.
  - 처음 본 게 5분 전이면 10분 단계 하나만 울린다.
  - 본 순간 이미 꺼져 있던 쉴드는 울리지 않는다.
  - 명단에 없거나, 채널이 없거나, 디스코드 ID가 없으면 행을 만들지 않는다.
  - 연결이 다른 계정으로 옮겨지면 울리지 않는다.
- 발송: 사용자 하나만 연 `allowed_mentions`, 본문의 `@everyone`은 아무도 부르지 않는다, 3인자판은
  예전과 같은 결과를 낸다.
- **함정**: 명단 픽스처는 배치마다 `captured_at`을 하나로 둔다(CLAUDE.md). null을 기대하는
  단언을 쓰지 않는다(행이 사라져도 통과해 버린다). 행 수를 단언한다.
- **pgTAP 스텁에 `auth.identities`가 없다**(`scripts/pgtap/supabase-stub.sql`에는 `auth.users`만
  있다). `id`, `user_id`, `provider`, `provider_id`, `identity_data`, `last_sign_in_at`을 넣고,
  스텁 머리말에 근사임을 적는다. CI는 진짜 스키마로 돈다.
- 대시보드 단위 테스트: 단계 칩, 경고 문구 우선순위, 연결 버튼이 오류 문구를 그대로 보여 주는지.
- 관리자 매칭(PR 2):
  - **음성 테스트 먼저**:
    - 일반 멤버는 `discord_members`와 남의 `discord_links`를 읽지 못한다.
    - A 연맹 관리자는 B 연맹의 명단과 계정을 보지도 잇지도 못한다.
    - `members.manage`가 없으면 불러오기와 연결 RPC가 거절된다.
  - 리졸버:
    - 본인 연결이 관리자 연결보다 우선한다.
    - "내가 아님"으로 표시된 행은 무시된다.
    - 디스코드 ID 하나는 계정 하나에만 연결된다.
    - 표시된 같은 ID로 다시 연결하면 거절된다.
  - 응답 해석은 pg_net 없이 시험한다(0358의 `gift_discord_ingest`처럼 순수 함수로 나눈다):
    - 역할로 거른다.
    - 1,000명이 꽉 차면 다음 쪽을 요청한다.
    - 401·403·404의 문구.
    - 연맹의 이전 명단이 한 번에 바뀐다.
  - 이름 정리 함수: `[CBFW] Name`, `(ACE) name`, `CBFW | Name`, 앞뒤 공백, 대소문자.
  - 제안: 양쪽 모두 후보가 하나일 때만 나온다. 동명이인이 있으면 나오지 않는다.

## 8. 모르는 것

| 항목 | 왜 중요한가 | 어떻게 가리나 |
|---|---|---|
| 우리 멤버 기지를 얼마나 자주 다시 보나 | 알림 정확도 전체가 여기에 달렸다 | 아래 쿼리. 계정 페이지의 "마지막 확인"이 사람마다 보여 준다 |
| 웹훅의 사용자 멘션이 실제로 폰 푸시를 보내나 | 역할 멘션도 아직 미확인이다(handover §3) | 테스트 보내기 |
| 같은 쉴드가 매번 같은 epoch로 보이나 | 아니면 중복 알림이 난다 | 2분 지터 규칙으로 막아 두고, 실데이터로 확인 |
| 시즌 4(Sealed Island) 맵의 기지도 같은 필드를 가지나 | 시즌 맵에 기지가 따로 있으면 그쪽 쉴드는 다른 값일 수 있다 | 시즌 맵 타일의 3.11 확인 |
| 프로덕션의 manual linking 상태 | 꺼져 있으면 연결 버튼이 오류를 낸다 | 주인 몫 2번 |
| 서버 닉네임이 게임 이름과 얼마나 같나 | 다르면 제안이 줄고 손으로 짝짓는 일이 는다 | 첫 불러오기의 "정확히 일치 N개" |
| Server Members Intent가 꺼졌을 때 디스코드의 응답 | 오류 문구가 정확한지 | 인텐트를 켜기 전에 한 번 불러와 본다 |
| CBFW와 ACE가 같은 디스코드 서버를 쓰나 | 설정은 연맹별이라 어느 쪽이든 동작한다. 같은 서버면 역할로만 갈린다 | 주인에게 묻는다 |

신선도 측정(읽기 전용, SQL 편집기):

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
       count(*) filter (where captured_at > now() - interval '24 hours') as seen_24h,
       count(*) filter (where shield_end_at > now())                     as shielded_as_of_sighting
from latest;
```

## 9. 이 설계에 없는 것

- **② 관심 연맹 쉴드 만료 알림.** 적 기지는 우리 화면이 지나갈 때만 읽힌다. 맵 스윕은 주인 결정으로
  보류 중이다(11-18). 그래서 만료 직전의 값이 낡아 있을 가능성이 크고, 오경보는 공격 판단을
  흐린다. 하려면 연맹 단위 간부 목록, 역할 태그, "마지막 확인" 필수 표시가 필요하다. 개인
  즐겨찾기(`favourites`, 0022)는 비공개라 공용 채널 알림의 근거로 쓰지 않는다.
- DM, 간부가 대신 켜기, 쉴드 자동 사용(§5).

## 10. 만들 순서 (PR 둘)

PR은 둘로 나눈다. 각각 따로 머지하고 따로 배포할 수 있다. 리졸버(§4.2)가 둘 사이의 이음매다.
PR 1은 본인 연결만 읽고, PR 2가 거기에 관리자 연결을 더한다. 마이그레이션 번호는 각자 푸시하는
순간 `origin/main` 기준으로 정한다.

**PR 1: 쉴드 알림과 본인 연결**

1. 마이그레이션:
   - §4.1 표와 RPC 셋
   - outbox 열 둘, `alert_payload` 4인자판, `next_alerts`, `database_owned_events`
   - `discord_user_id`(본인 증명만), `detect_shield_alerts`, `alerts-detect` 재등록
   - 스킬 `new-migration`을 따른다.
2. pgTAP과 스텁 `auth.identities`. 맥에서 `pnpm db:test:local`로 전체를 돌린다.
3. 대시보드: `NotificationsSetting` 한 줄, `ShieldAlertSetting.tsx`, 디스코드 연결 버튼,
   9개 언어 카탈로그, 테스트.
4. `supabase/config.toml` `enable_manual_linking = true`(로컬도 프로덕션과 맞춘다).
5. `docs/runbooks/shield-alerts.md`(§6, §8)와 handover §2·§3 줄.

**PR 2: 관리자 매칭**

1. 마이그레이션:
   - `discord_roster` 설정 키(세 곳)와 `discord_bot_token()`
   - `discord_members`, `discord_links`, `discord_member_pulls`
   - 불러오기·응답 해석·짝짓기 판·연결·끊기·내가 아님 RPC
   - `discord_user_id`에 관리자 연결 추가, 불러오기 응답 읽기를 `alerts-detect` 틱에 추가
2. pgTAP(§7 관리자 매칭).
3. 대시보드:
   - `DiscordLinksSetting.tsx`
   - 서버·역할 ID 입력
   - 계정 페이지의 "관리자가 연결"과 내가 아님 버튼
   - 9개 언어 카탈로그
4. 런북에 §6의 6–9번을 더하고, `gift-codes.md`에 "이 토큰의 두 번째 사용처" 한 줄을 넣는다.
   토큰을 바꾸면 두 기능이 같이 바뀐다.

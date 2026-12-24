# 웹 푸시: 공격·쉴드 알림 (0418), 메시지함·공지 푸시 (0419)

Discord를 못 쓰는 멤버도 자기 폰·PC로 공격·쉴드 알림을 받는다. 무료, 전화번호 없음. 주인 요청 2026-12-22.

## 무엇을 하나

- **켜기**: 계정 페이지 › 계정 관리 › 「이 기기로 알림 받기」. 기기마다 따로. 아이폰은 iOS 16.4 이상에서 홈 화면에
  추가한 앱에서만 되므로(어느 브라우저로 추가하든 된다 — Edge는 주인이 확인), 브라우저 탭에는 버튼 대신 추가 방법이 나온다.
- **안내 카드** (`PushIntro.tsx`, 12-22): 로그인한 멤버 중 이 브라우저에서 안 켰고 지켜볼 기지가 있는 사람에게 한 번. 폰에서는
  그 폰의 그림(안드로이드·아이폰), PC에서는 둘 다. 「다시 보지 않기」는 미리 체크돼 있고, 풀고 닫으면 다음에 브라우저를 열 때 다시
  나온다. 기기마다 기억한다(`dw-push-intro`). 첫 방문 안내가 끝나기 전, 계정 페이지, 알림을 거부한 브라우저에는 안 나온다.
- **누구의 기지**: 그 계정에 연결되고 우리 연맹 최신 명단에 있는 캐릭터. Discord 연결도 채널 설정도 필요 없다.
- **언제**: `push-alerts` cron이 매분 `internal.push_tick()`.

| 종류 | 요일 | 조건 | 원본 규칙 |
|---|---|---|---|
| `rally` | 매일 | 아직 출발 안 한 집결. 바로 | 0397 |
| `attack` | 매일 | 새 공격, 가장 새 것이 5분 안, 캐릭터당 10분에 한 번. 정찰은 제외 | 0397 |
| `shield_ending` | 킬데이 | 쉴드 알림(0367)에서 고른 시점, 없으면 60·10분 전. **끝나는 시각이 킬데이면** 시작 전에도 나간다 | 0367 |
| `shield_down` | 킬데이 | 쉴드가 있던 기지가 두 번 쉴드 없이 보임 | 0398 |

  공격·집결은 매일(주인 결정 12-22). Discord 공격 알림(0397)은 킬데이만 그대로다. 평일 쉴드는 일부러 뺐다 — 안 쓰는 게
  보통이라 알림을 끄게 만든다. 원본 규칙을 바꾸면 0418의 탐지기도 같이 본다 — 일부러 따로 둔 사본이다.
- **발송**: `push_tick`이 보낼 것이 있으면 Edge Function `push`를 부른다 → `push_claim`(최대 100건씩) → 암호화·서명해 푸시
  서버로 → `push_settle`. 실패는 1분 뒤 다시, 최대 3번. 404·410은 기기가 사라진 것이라 지운다.
- **문구**: 서버는 사실만 보낸다. 페이지가 멤버 언어의 문구를 브라우저 캐시에 두고 `push-sw.js`가 채워 그린다.

## 적 기지 알림 (0423)

Kill day radar(`#/kill-day`)에서 멤버가 ☆로 표시한 기지만, 그 멤버에게만. 종류 스위치는 `enemy` 하나다.

| 종류 | 조건 |
|---|---|
| `enemy_ending` | 쉴드가 10분 안에 끝남(끝나는 시각이 킬데이 안). 마지막 목격이 한 시간 안일 때만 |
| `enemy_down` | 쉴드가 있던 기지가 쉴드 없이 보임. 필드가 아예 없으면 두 번째 목격에 |
| `enemy_moved` | 킬데이 중 위치가 바뀜. 맞고 날아간 것과 텔레포트를 구별하지 못한다 |

- 자체 cron `kill-day-radar`(매분)가 탐지하고 발송은 같은 길이다. 함수 `push`는 다시 배포하지 않는다.
- 늦기는 맵 스캔 간격만큼 늦는다. 스캔이 없으면 알림도 없다.
- 배포 뒤 사이트를 한 번도 안 연 기기는 새 종류를 「Dark War dashboard / 기지 이름」으로만 그린다.

## 메시지함과 사람이 보내는 푸시 (0419)

게임 안 메시지는 폰 알림이 없어서 만든 것. 주인 요청 2026-12-22.

- **메시지함** `#/messages` (오른쪽 위 ⋯ › 「메시지」, 안 읽은 수. 새 메시지가 있으면 화면 맨 위에도 뜬다). 받은·보낸 메시지를 **30일** 보관하고 지운다(`push_tick`).
  보낸 사람과 받은 사람만 읽는다 — 다른 임원·관리자에게 보여 주는 화면도 API도 없다(DB를 직접 여는 주인은 볼 수 있다).
- **쓰기**는 `push.send`(기본 officer·admin; 관리 화면에서 역할별로 바꾼다): 연맹 전체, 등급(R1–R5), 이름으로 고른 멤버.
  **사이트 전체 소식**(새 기능 홍보)은 admin만. 받은 사람은 보낸 사람에게 **답장**만 할 수 있다. 제목 80자, 본문 300자,
  링크는 이 사이트의 페이지만.
- **메시지함과 푸시는 따로다.** 계정이 있으면 알림을 안 켰어도 메시지함에 들어간다. 계정이 없는 멤버에게는 못 보낸다.
- **공지·가이드**: 편집 화면의 「멤버 폰으로도 알리기」. 기본은 꺼짐. 같은 글은 계정당 한 번. 푸시가 실패해도 글은 올라가 있다.
- **두 연맹에 있는 사람**: 푸시 주소에 `?alliance=`이 붙고, 사이트가 그 연맹으로 바꾼 뒤 연다(`lib/allianceLink.ts`).
- **Gift Center 키 만료**: 0379와 같은 기준으로 만료마다 한 번. Discord로 알렸는지와 무관하다.
- **멤버가 끄기**: 계정 페이지에서 종류별(기지·적 기지·키·공지와 가이드·메시지·소식). 푸시만 막고 메시지함에는 그대로 들어간다.
- **옛 서비스 워커.** 0419 배포 뒤 사이트를 한 번도 안 연 기기는 새 종류를 모르고 「Under attack」으로 그린다. 한 번 열면 고쳐진다.
  배포 직후에 전체 발송을 하지 않는 게 좋다.

- **두 인원수**: 「연맹 전체」는 지금 보고 있는 연맹의 소속 계정과 명단에 캐릭터가 있는 계정. 「사이트 전체」는 모든 연맹의
  계정과 community 계정까지. 역할이 viewer뿐이고 소속도 없는 계정은 둘 다 빠진다.

**적용**(12-22 끝남): 머지 → 0419 적용. 함수 `push`는 다시 배포하지 않아도 된다. 적용 전에는 메시지 링크·푸시 칸·종류별 스위치가 안 보인다.

## 주인 몫 (0418, 끝남)

1. 머지. 0418 적용 전에는 계정 페이지에 이 칸이 안 보인다.
2. `db push`로 **0418** 적용. DB 포트(5432·6543)가 막힌 네트워크에서는 멈춘다 — SQL Editor에 `begin;` + 파일 +
   `supabase_migrations.schema_migrations`에 버전 insert + `commit;`으로 넣는다(12-22에 이렇게 함).
3. `supabase functions deploy push --use-api`(Docker 없이). 비밀 값은 필요 없다 — 서명 키는 첫 호출에 스스로 만들어 `internal.push_config`에 둔다.
   이 전에 켜면 "서버에 알림이 아직 준비되지 않았어요"가 나온다.
4. 안드로이드와 아이폰에서 켜고 **테스트 보내기**. 아이폰은 홈 화면 앱에서 로그인이 되는지도 본다.

서명 키를 지우거나 바꾸면 **모든 기기가 다시 켜야 한다.** 브라우저가 그 키에 묶여 있다.

## 한계

- 감지는 Discord 알림과 같다: 수집기 카메라가 봐야 하고(평일에 하이브를 안 비추면 공격을 놓친다), 단일 공격은 "맞는 중"이다(`attack-alerts.md`).
- 무음·방해금지는 못 뚫는다. Google 서비스가 없는 안드로이드(중국 등)는 안 될 수 있다.
- 테스트 알림은 안드로이드·아이폰에 왔다(12-22, 주인 보고). 진짜 공격·쉴드로 나간 적은 아직 없다.

## 안 올 때 (읽기 전용)

```sql
-- 기기: 마지막 성공과 오류
select user_id, split_part(endpoint, '/', 3) as service, created_at, last_ok_at, last_error
  from internal.push_subscriptions order by created_at desc;

-- 최근 알림과 전달 상태
select m.kind, m.data ->> 'name' as name, m.created_at, d.attempts, d.sent_at, d.last_error
  from internal.push_messages m
  left join internal.push_deliveries d using (message_id)
 order by m.message_id desc limit 30;
```

- `attempts` 0 → 함수가 안 불렸다: `push_config.function_url`이 비었거나(3번) Edge Functions › push › Logs.
- `sent_at`이 있는데 안 뜬다 → 폰의 알림 설정·방해금지.
- 401·403 → 서명 거절. 키가 바뀐 뒤 다시 켜지 않은 기기다.

## 파일

`supabase/migrations/20260728000423_kill_day_radar.sql` · `supabase/tests/423_kill_day_radar_test.sql` · `apps/dashboard/src/features/killDay/` ·
`supabase/migrations/20260728000419_messages.sql` · `supabase/tests/419_messages_test.sql` · `apps/dashboard/src/features/messages/` ·
`supabase/migrations/20260728000418_web_push.sql` · `supabase/tests/418_web_push_test.sql` ·
`supabase/functions/push/` · `apps/dashboard/public/push-sw.js`, `manifest-ios.webmanifest` ·
`apps/dashboard/src/features/account/{push.ts,PushAlertSetting.tsx,PushKeeper.tsx}` · `src/lib/iosManifest.ts`

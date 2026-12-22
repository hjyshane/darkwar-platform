# 웹 푸시: 공격·쉴드 알림 (0418)

Discord를 못 쓰는 멤버도 자기 폰·PC로 공격·쉴드 알림을 받는다. 무료, 전화번호 없음. 주인 요청 2026-12-22.

## 무엇을 하나

- **켜기**: 계정 페이지 › 계정 관리 › 「이 기기로 알림 받기」. 기기마다 따로. 아이폰은 iOS 16.4 이상에서 홈 화면에
  추가한 앱에서만 되므로, Safari 탭에는 버튼 대신 추가 방법이 나온다.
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

## 주인 몫 (순서 있음)

1. 머지. 0418 적용 전에는 계정 페이지에 이 칸이 안 보인다.
2. `db push`로 **0418** 적용.
3. `supabase functions deploy push`. 비밀 값은 필요 없다 — 서명 키는 첫 호출에 스스로 만들어 `internal.push_config`에 둔다.
   이 전에 켜면 "서버에 알림이 아직 준비되지 않았어요"가 나온다.
4. 안드로이드와 아이폰에서 켜고 **테스트 보내기**. 아이폰은 홈 화면 앱에서 로그인이 되는지도 본다.

서명 키를 지우거나 바꾸면 **모든 기기가 다시 켜야 한다.** 브라우저가 그 키에 묶여 있다.

## 한계

- 감지는 Discord 알림과 같다: 수집기 카메라가 봐야 하고(평일에 하이브를 안 비추면 공격을 놓친다), 단일 공격은 "맞는 중"이다(`attack-alerts.md`).
- 무음·방해금지는 못 뚫는다. Google 서비스가 없는 안드로이드(중국 등)는 안 될 수 있다.
- 실제 푸시 서버로 보낸 적은 아직 없다.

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

`supabase/migrations/20260728000418_web_push.sql` · `supabase/tests/418_web_push_test.sql` ·
`supabase/functions/push/` · `apps/dashboard/public/push-sw.js`, `manifest-ios.webmanifest` ·
`apps/dashboard/src/features/account/{push.ts,PushAlertSetting.tsx,PushKeeper.tsx}` · `src/lib/iosManifest.ts`

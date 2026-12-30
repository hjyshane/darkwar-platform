# 게임으로 로그인 (0365)

계정 없는 사람이 Dark War 게임으로 스토어 로그인 QR을 스캔해 계정을 만들고, 이후 같은 방법으로 로그인한다. 주인 요청 2026-12-04.

## 무엇을 하나

- **로그인 화면**: "게임으로 로그인"이 맨 위(2026-12-30부터, 전에는 접혀 있었다), 비밀번호 폼은 그 아래, **계정 만들기** 화면: "게임으로"가 이메일보다 먼저.
- **로그인 상태 유지**(#702): 로그인 화면에서는 이메일 폼의 체크박스를 따른다(Discord·Google과 같은 상자). 계정 만들기 화면에서는 게임 패널에 자기 체크박스가 있다. 선택은 `verifyOtp`로 세션이 쓰이기 직전에 기록된다.
- QR을 스캔하면 Edge Function `game-login`이 스토어(`getuser.php`)에 직접 물어 게임 UID를 확인한다. 브라우저는 QR만 그리고 기다린다.
  - 캐릭터에 계정이 없으면 → **계정 생성**. 우리 연맹(`alliances.is_own`, 지금 CBFW·ACE) 최신 명단 배치에 있으면 **코드 없이 member**, 캐릭터 자동 연결(`claim_player`와 같은 줄). 명단에 없고 캐릭터가 지금 **580 서버**에 있으면(스토어 응답의 `belongSid`) **community**로 만들고 캐릭터를 연결한다(0461). 둘 다 아니거나 서버를 읽지 못하면 거절하고 계정을 만들지 않는다.
    - 명단에 없을 때 만든 계정은 나중에 명단에 올라도 다시 로그인할 때 **member로 자동 승격되지 않는다**(코드로). 0461 전에 만들어져 아직 `viewer`인 게임 계정만 580에서 다시 스캔하면 community가 된다. 로그인마다 명단으로 권한을 주면, 간부가 사이트에서 뺀 사람이 명단이 갱신되기 전에 게임으로 다시 들어온다.
  - 게임 로그인이 켜진 계정이 있으면 → 그 계정으로 로그인.
  - 그 캐릭터가 이메일·Google·Discord 계정의 **주 캐릭터**(`app_users.player_id`)면 → 켜지 않았어도 그 계정으로 로그인하고, 그때 켜진 것으로 기록(0403, 주인 결정 2026-12-18: 기존 계정 사용자가 게임 스캔으로 바로 들어오게). 주인이 계정 페이지에서 **끄면** 끈 기록(`internal.game_login_opt_outs`)이 남아 다음 스캔도 거절된다.
  - 주 캐릭터가 아닌 캐릭터가 다른 계정에 연결돼 있는데 그 계정이 게임 로그인을 **안 켰으면** → 거절, "평소 방법으로 로그인해서 계정 페이지에서 켜세요" 안내(주인 결정 2026-12-04: 공유 농장 캐릭터가 남의 계정 전체를 열면 안 된다).
- **스캔한 토큰은 그 캐릭터의 Gift Center 키**이기도 해서, 키가 있던 연맹과 명단 연맹에 저장된다. 게임으로 다시 로그인하면 **만료된 키가 새로 바뀐다**(0358 트리거가 진행 중인 코드를 큐에 넣음).
- **계정 페이지 › 내 계정 관리 › 게임으로 로그인**: 내 캐릭터마다 체크박스. 주 캐릭터는 끄지 않았으면 켜진 것으로 보인다(0403). 켜는 데 스캔은 필요 없다(계정 주인의 동의가 요점이고, 스캔은 로그인할 때 한다). 게임이 만든 계정은 그 캐릭터를 끌 수 없다(다른 로그인 수단이 없음).
- **계정 페이지 › 캐릭터 추가 (0458)**: 로그인한 채로 다른 캐릭터로 QR을 스캔하면 그 캐릭터가 이 계정에 붙고, 스캔한 토큰이 그 캐릭터의 키가 된다. 멤버 이상만, **우리 연맹 최신 명단에 있는 캐릭터만**(관리자 자신의 캐릭터는 예외). 다른 계정이 가진 캐릭터는 거절 — 옮기는 건 관리자가 한다. 역할이나 소속은 주지 않는다. 추가한 캐릭터로 게임 로그인하는 것은 **꺼진 채로** 시작하고, 스캔이 확인을 대신하므로 주인이 아래 체크박스에서 바로 켤 수 있다.
- **게임으로 인증 (0466)**: 이메일·Google·Discord로 만들었고 아직 자리가 없는 계정은 로그인 화면에서 QR부터 본다(가입 코드는 접혀 있다). 스캔 한 번으로 가입 때와 같은 규칙이 적용된다: 우리 명단이면 member, 아니면 580에서 community, 둘 다 아니면 거절. **간부가 뺀 계정은 스캔으로 돌아오지 못한다**(감사 기록의 마지막 줄이 `app_users.removed`; 스스로 나간 계정은 된다). 그 계정의 주 캐릭터도 마찬가지라, 새로 가입하거나 다른 계정에서 인증해도 거절되고 간부의 가입 코드가 있어야 한다. `viewer` 행이 있는 계정은 community까지만 된다.
- **설정 › Access › Merge accounts (관리자만, 0404)**: 0403 전에 게임으로 로그인해 계정이 둘이 된 사람을 합친다. 게임이 만든 계정 → 남길 계정(이메일·Google·Discord, 아직 승인 대기 중인 계정도 됨)으로 게임 로그인·캐릭터·클레임·연맹 소속(**높은 역할**)·즐겨찾기·읽음·플랜·실드 알림·댓글이 옮겨 가고, 게임 계정은 닫힌다(되돌릴 수 없음). 닫힌 계정은 auth에 빈 껍데기로 남는다(`internal.merged_accounts`): 대기 명단에 안 뜨고 다시 접근권을 줄 수 없다. 가이드·공지·하이브/무역전 플랜·카탈로그 같은 **공유 콘텐츠의 작성자 도장**(`created_by`·`updated_by`)은 옮기지 않는다 — 그 표들의 트리거가 되돌리거나 관리자 이름으로 덮어써서. 그 계정에 로그인해 있던 브라우저는 접근권 없음으로 보이고, 로그아웃 뒤 게임으로 다시 스캔하면 남긴 계정으로 들어간다.
- 게임이 만든 계정: 이메일은 `game-<uid>-<무작위>@game.cbfw.us` 자리표시자(0461 전 계정은 다음 로그인 때 이 꼴로 바뀐다) — 메일은 절대 안 보낸다. `game.cbfw.us`에는 메일 서버(MX)가 없고 그래도 된다: Supabase Auth는 관리자 API로 사용자를 만들거나 로그인 링크를 낼 때 **주소 형식만** 본다(`supabase/auth` `internal/api/mail.go`의 `validateEmail` → `checkmail.ValidateFormat`, 12-04 소스 확인). MX 검사는 메일을 실제로 보낼 때만 돈다. 이 형식 검사는 함수 테스트가 같은 정규식으로 고정한다. 헤더·로그인 화면에는 캐릭터 이름을 보여 준다(`app_metadata.made_by_game`, 서비스 키만 씀).

## 비밀번호와 이메일 (0461)

- 새로 만든 계정은 `#/welcome`으로 간다: 비밀번호, 이메일, 둘 다, 또는 건너뛰기. 같은 칸이 계정 페이지에도 있다.
- **게임 UID + 비밀번호**: 로그인 화면의 이메일 칸에 UID를 넣어도 된다. 함수가 서버에서 계정을 찾아 로그인하고 세션만 돌려준다. 실패 문구는 하나뿐이고, 시도 횟수 제한은 `game_login_password_account`에 있다.
- **이메일 추가**: 새 주소로 8자리 코드를 보내고, 로그인한 그 계정에 코드를 넣어야 주소가 바뀐다. 자리표시자 주소인 계정만 쓴다. 진짜 주소가 있으면 Auth의 보통 절차다.
- 메일은 Resend로 보낸다. 함수 비밀 값 `RESEND_API_KEY`가 있어야 한다. 없으면 "지금은 안 된다"고만 나오고 나머지는 다 된다. 보내는 이는 `GAME_LOGIN_MAIL_FROM`(기본 `CBFW <noreply@cbfw.us>`).
- 함수는 0461보다 **나중에** 배포한다. 새 함수는 옛 DB에서 돌지 않는다.
- **`belongSid`가 서버 이전 뒤의 현재 서버인지는 아직 확인되지 않았다.** 이전한 캐릭터로 한 번 스캔해 봐야 안다.

## 안전장치

- **티켓**: 로그인할 수 있는 건 함수가 스토어에서 받아 `internal.game_login_tickets`에 넣은 토큰뿐, 6분 안에, 한 번. 옛 Gift Center 링크(같은 종류의 토큰)로는 로그인 못 한다.
- VN 계정이 글로벌 QR을 스캔하면 스토어가 VN 쪽 토큰으로 넘긴다 — 같은 시계로 이어지고, 다른 스토어로만(돌 수 없음).
- 함수용 SQL(`game_login_issue/ticket/move/resolve/attach`, 0458의 `game_login_add`)는 **service_role만** 실행. anon·authenticated는 못 부른다(pgTAP 365 음성 테스트).
- **새 로그인 알림(0449)**: 스캔으로 기존 계정이 열릴 때마다 그 계정의 메시지함에 한 통, 알림을 켠 기기에 푸시. 토픽이 없어 끌 수 없다(로그인한 사람이 끌 수 있으면 소용없다). 거절된 스캔과 새로 만든 계정은 알리지 않는다. 티켓 표의 트리거라 함수 재배포는 필요 없다.
- **캐릭터 추가**는 함수가 요청의 세션을 Auth에 물어(`auth.getUser`) 누구 계정인지 정한다. 본문의 계정 ID는 받지 않는다. 0458을 `db push`한 뒤 `supabase functions deploy game-login`을 해야 동작한다.
- 스토어 요청은 분당 60 티켓까지.
- 명단은 다른 곳과 같이 `alliance_roster_latest`에서 읽는다. 함수가 부를 때 로그인한 사람이 없어 `current_app_role()`은 viewer지만, 이 definer 함수들은 postgres로 돌고 뷰의 `or public.is_service_request()`(0152)가 그걸 들여보낸다.

## 주인 몫 (머지 뒤, 순서 있음)

1. `supabase db push`로 **0365** 적용.
2. `supabase functions deploy game-login` — `supabase/config.toml`의 `[functions.game-login] verify_jwt = false`가 따라간다(로그인 전 호출이고, publishable 키는 JWT가 아니다). 비밀 값은 필요 없다: `SUPABASE_URL`·서비스 키는 런타임이 넣는다(옛 `SUPABASE_SERVICE_ROLE_KEY`, 없으면 `SUPABASE_SECRET_KEYS`의 `default`).
3. (선택, 보통 필요 없음) 다른 도메인을 쓰려면 `supabase secrets set GAME_LOGIN_EMAIL_DOMAIN=...`. 형식에 안 맞는 값이면 기본값으로 돌아간다.
4. 대시보드는 머지하면 deploy 잡이 배포한다. **함수 배포 전에 머지하면** 게임 로그인 버튼이 "Could not get a QR from the store: …" 오류만 낸다(다른 로그인은 영향 없음).

## 확인 (한 번도 실제로 안 돌림)

로컬 스택이 없어 Edge Function은 **실제 스토어·실제 Auth로 한 번도 안 돌렸다.** 단위 테스트(스토어·DB를 흉내)와 pgTAP 365만 통과. 배포 뒤:

1. 시크릿 창에서 로그인 화면 › 게임으로 로그인 › 로그인 QR 보기 → QR이 나오는지(함수 → `getindex.php`).
2. 계정 없는 부캐로 스캔 → 로그인되고 member, 캐릭터 연결, Gift codes 페이지에서 그 캐릭터 키가 저장됐는지.
3. 로그아웃 → 같은 캐릭터로 다시 → 같은 계정으로 들어오는지.
4. 이메일 계정에 연결된 **부캐**로 스캔 → 거절 문구 → 그 계정으로 로그인해 체크박스를 켜고 다시 → 들어오는지.
4-1. (0403) 이메일·Google·Discord 계정의 **주 캐릭터**로 스캔 → 새 계정 없이 그 계정으로 바로 들어오는지. 계정 페이지에서 끄고 다시 스캔 → 거절되는지.
4-2. (0404) 설정 › Access › Merge accounts에서 게임이 만든 계정 하나를 그 사람의 다른 계정으로 합치기 → 결과 줄("Moved 1 character, …") → Members에서 남긴 계정의 역할·캐릭터 확인, 게임 계정은 목록·대기 명단에서 사라졌는지 → 그 캐릭터로 다시 스캔 → 남긴 계정으로 들어오는지.
5. 실패하면 Supabase 대시보드 › Edge Functions › game-login › Logs.

## 파일

- `supabase/migrations/20260728000365_game_sign_in.sql`, `supabase/tests/365_game_sign_in_test.sql`
- `supabase/migrations/20260728000403_game_sign_in_main_character.sql`, `supabase/tests/403_game_sign_in_main_character_test.sql` — 주 캐릭터 자동 로그인과 끈 기록
- `supabase/migrations/20260728000404_merge_game_account.sql`, `supabase/tests/404_merge_game_account_test.sql`, 대시보드 `features/admin/MergeAccountsSetting.tsx` — 관리자의 계정 합치기
- `supabase/migrations/20260728000461_community_game_sign_up.sql`, `supabase/tests/461_community_game_sign_up_test.sql`, `supabase/functions/game-login/account.ts` — community 가입, UID 로그인, 이메일 추가
- `supabase/migrations/20260728000466_verify_with_game.sql`, `supabase/tests/466_verify_with_game_test.sql` — 자리 없는 계정의 게임 인증. `db push` 뒤에 함수를 다시 배포해야 동작한다
- `supabase/functions/game-login/` — `store.ts`(스토어 응답 해석, 대시보드 `storeQr.ts`의 쌍둥이), `login.ts`(흐름, 의존성 주입), `index.ts`(Deno·Auth admin), 테스트는 CI web 잡에서 `node --experimental-strip-types --test`.
- 대시보드: `features/auth/GameSignIn.tsx`·`gameLogin.ts`, `features/account/GameSignInSetting.tsx`, `GiftKeyQr.tsx`의 `StoreQr`(QR 화면을 Gift Center 키와 공유).

# 런북: 쿠폰 코드를 연맹원에게 일괄 적용 (Gift codes)

간부가 코드를 넣고, 연맹원 전원(또는 고른 사람)에게 적용 요청을 쌓으면, 수집기 PC의
작업자가 한 건씩 천천히 보낸다. Vantera의 Gift codes 화면에서 아이디어를 가져왔다
(그들의 데이터나 코드는 쓰지 않는다 — `docs/vantera-research.md`).

**상태: 대시보드, DB, 작업자, 호출기(`gift/official.py`)까지 있다. 아직 실제 연맹원에게는 보낸 적 없다.**
호출기는 `DW_GIFT_REDEEMER=official`일 때만 켜진다. 2026-10-09에 틀린 코드 한 번으로만 확인했다:
`GET https://giftcenter.darkwar-survival.com/code.php?uid=<id>&code=<code>` + 헤더 `Usertoken: <id>`
(헤더가 없으면 `{"code":10018,"message":"params error"}`). 답은 `errorCode`: ok 성공, E004 없는 코드,
E005 만료, E006 이미 받음, E007 한도, E009 `in cd`(잠시 후 재시도), E001-3/E008 시스템 오류.
성공(`ok`)과 E007의 실제 모양은 아직 못 봤다 - 첫 실제 코드로 한 사람에게 먼저 보내고 `result`를 확인한다.

## 어떻게 되는 건가

- 이 게임에는 **게임 안 코드 입력창이 없다.** 공식 웹 Gift Center
  (`darkwar-survival.com/giftCenter/`)에서 **플레이어 ID로 로그인**하고 코드를 넣으면,
  보상이 그 플레이어의 게임 우편으로 온다. 그래서 "연맹 전원에게 적용"은 게임 프로토콜이
  아니라 **이 웹 페이지를 UID 목록으로 반복해서 부르는 일**이다. 새 게임 계정은 필요 없고,
  UID는 연맹 명단에 이미 있다.
- 로그인 페이지에 슬라이더 같은 보안 확인은 **뜨지 않는다**(2026-10-09 사용자 확인). 그런 확인이
  생기면 이 기능은 자동으로 못 한다 — 우회하지 않는다.

## 만든 것

| 조각 | 위치 | 하는 일 |
|---|---|---|
| DB (0251) | `supabase/migrations/…000251_gift_codes.sql` | `gift_codes`(전역), `gift_code_claims`(코드 x 플레이어 작업 큐 겸 기록), `gift_claim_exclusions`(제외). 권한 `giftcodes.manage`(간부·관리자 기본) |
| RPC | 같은 파일 | `add_gift_code`, `enqueue_gift_claims`, `cancel_gift_claims`, `set_gift_exclusion`, `set_gift_code_status`; 화면용 읽기 `gift_code_progress`(코드당 한 줄), `gift_member_status`(사람당 한 줄) |
| 작업자 | `services/collector/src/dw_collector/gift/` | `dw-gift`. 큐에서 한 건씩 집어(`status=eq.queued` 조건부 PATCH) 호출기로 보내고 결과를 기록 |
| 화면 | `apps/dashboard/src/features/giftCodes/` | `#/gift-codes`(Alliance 아래, 간부만) |

- **기본 대상은 연맹 전원, 제외 가능.** 제외한 사람은 간부가 손으로 골라도 적용되지 않는다.
- **자동 적용(새 코드가 생기면 자동으로)은 일부러 안 넣었다.** 버튼을 눌러야 큐에 쌓인다.
- 읽기는 코드당 한 줄, 사람당 한 줄이라 PostgREST의 1,000행 한계가 사람을 떨어뜨리지 못한다.

## 작업자의 안전장치 (`gift/worker.py`)

다른 사이트에 연맹원의 ID로 요청을 보내는 일이라 느리고, 멈출 수 있게 만들었다.

- **속도**: 요청마다 쉰다(`DW_GIFT_MIN_INTERVAL_SECONDS`, 기본 6초). 한꺼번에 보내지 않는다.
- **회로 차단**: 답이 아닌 결과(`retry`, 예외)가 5번 이어지면 15분 쉰다.
- **정지**: 호출기가 `stop`(보안 확인이 떴다, 거절당했다 등)을 돌려주면 **그 건을 시도 횟수에
  넣지 않고 되돌린 채** 멈춘다. 사람이 보고 다시 켜야 한다.
- **정지 스위치 파일**: `DW_GIFT_KILL_SWITCH_FILE`이 가리키는 파일이 있으면 매 요청 전에 멈춘다.
- 죽은 코드(만료/무효)는 코드를 은퇴시키고 기다리던 모든 건을 취소한다.
- 작업 중 죽어서 `running`으로 남은 건은 10분 뒤 큐로 돌아온다. 최악은 같은 건이 두 번
  나가는 것이고, 페이지는 "이미 받음"으로 답한다.

## 켜기 전에 남은 일 (순서대로)

1. **DB 적용**: `supabase db push --linked --workdir C:\darkwar-platform`은 운영 DB 쓰기라
   **직접 실행해야 한다**(분류기가 막는다). 적용 전에는 새 탭이 보이지 않는다(권한이 없으니).
   적용 후 `Hosted default grants` 함정이 있으므로 새 표들이 `select`만 열려 있는지 확인한다.
2. ~~Gift Center의 요청 모양 확인~~ (끝: 위 참고)
   원래 절차:: 사용자가 자기 브라우저에서 **틀린 코드로** 한 번 시도하고,
   개발자 도구 Network의 요청 두 개(로그인, 코드 사용)를 `Copy as cURL`로 복사한다. UID와
   토큰은 가린다. 틀린 코드는 아무것도 소모하지 않고 오류 응답의 모양까지 한 번에 보여 준다.
3. ~~호출기 작성~~ (끝: `gift/official.py`)
   원래 절차: (`gift/redeemer.py`의 `Redeemer`): 응답을 `done / already / expired /
   invalid / retry / stop` 중 하나로 옮기고, 원문은 `result`에 그대로 남긴다. 이름을
   `DW_GIFT_REDEEMER`로 연결한다.
4. **한 사람에게 먼저**: 본인 UID와 쓰지 않은 코드 하나로 한 건만 보내서 우편이 오는지 본다.
   그다음 한 연맹원, 그다음 전원.
5. ~~코드 찾기(스캔)~~ (끝: 0370, 공식 사이트 뉴스. 아래 「0370」)
   원래 절차: 공개 사이트에서 새 코드를 주기적으로 읽어 `gift_codes`에 `source='scan'`으로 넣는 별도 작업.

## 확인 못 한 것

- 공식 페이지의 약관이 자동 호출을 허용하는지. **본문은 읽지 못했다**(사용자가 읽고 "괜찮다"고
  했다). 위반이면 계정이 아니라 **IP 차단이나 UID 제재** 위험이다.
- 응답 모양, 속도 제한, 하루 사용 한도.
- 대시보드 화면은 개발용 미리보기(가짜 데이터)로만 봤다. **진짜 DB에 붙여 본 적 없다.**
- pgTAP 26개는 통과했지만 CI의 `db` 잡이 생성 타입(손으로 맞춘 `database.types.ts`)을 비교한다.
  틀리면 그 잡이 출력하는 diff를 그대로 옮긴다.

## PC 없이 보내기: 데이터베이스가 직접 (0252)

`dw-gift`는 PC가 꺼지면 멈춘다. 0252는 같은 일을 Postgres가 한다 (`pg_cron` 5초마다 +
`pg_net`로 `code.php` GET). 대시보드에서 적용을 누르면 PC와 상관없이 큐가 처리된다.
Edge Function도, 저장할 키도 필요 없다 - 0130(Discord 알림)과 같은 방식이다.

- **기본은 꺼짐.** 아무것도 예약되지 않고 아무것도 보내지 않는다. 켜는 것은 사람이 한다. 대시보드 Gift codes 화면 위쪽의 **Sender 패널 "Turn on" 버튼**(간부), 또는 SQL:
  `supabase db query --linked "select internal.set_gift_runner(true)"`
  끄기: `select internal.set_gift_runner(false)` (cron 작업도 같이 사라진다).
- **규칙은 `dw-gift`와 같다**: 요청 사이 5초, 답이 아닌 결과(`retry`)가 5번 이어지면 15분 쉼,
  차단/보안 확인/비 JSON 답(`stop`)이면 **스스로 꺼지고** 이유를 `internal.gift_runner.halted_reason`에
  남긴다. 죽은 코드는 은퇴시키고 기다리던 건을 취소한다. 답 원문은 `result`에 그대로.
- **상태 보기**: `select * from internal.gift_runner;` / 최근 결과는 `gift_code_claims.result`.
- **`dw-gift`와 같이 돌리지 않는다.** 한 건이 두 번 나가지는 않지만 속도가 두 배가 된다. 이쪽을
  켜면 PC의 `dw-gift`는 끈다.
- 시험하지 못한 것: pgTAP은 `pg_net` 없이 돌아서 **분류와 정산은 시험했지만 실제 HTTP 호출은
  못 했다.** Gift Center가 Supabase(클라우드) IP의 요청을 받아 주는지도 모른다. 그래서 **본인 UID +
  쓰지 않은 코드 한 건**으로 먼저 켜 보고, `gift_code_claims.result`에 `errorCode: "ok"`가 오는지,
  `halted_reason`이 비어 있는지 본다. 막히면(`stop`) 스스로 꺼진다.

## 0253: 켜기/끄기 오류와 코드 삭제

- 0252의 Sender 켜기/끄기가 호스팅 DB에서 `UPDATE requires a WHERE clause`로 실패했다. Supabase는 API 세션에
  `pg_safeupdate`를 올려 WHERE 없는 UPDATE/DELETE를 거부한다. pgTAP 하니스와 CI에는 이 확장이 없어서 통과했다.
  0253이 모든 러너 UPDATE에 `where singleton`을 붙이고, 테스트 254가 소스에서 이를 검사한다.
  **교훈: 한 행짜리 상태 표를 갱신하는 함수도 `where`를 쓴다.**
- 코드 삭제: 코드 행의 `Delete`(확인 창). 이 연맹의 요청 기록을 지우고, 다른 연맹에 요청이 남아 있지 않을 때만
  코드 자체를 지운다(코드는 전역이라 한 연맹이 다른 연맹의 기록을 지우면 안 된다).

## 0255: 연맹원이 아닌 사람 (저장한 플레이어 ID)

간부가 플레이어 ID를 직접 저장해 두면 연맹원처럼 코드를 적용할 수 있다 (친구, 부캐, 다른 연맹).

- 화면: Members 위 "Add players by ID". 여러 개를 붙여 넣을 수 있다(공백/쉼표/줄바꿈). 하나만 넣으면 이름(라벨)도
  붙일 수 있다. ID는 10~18자리 숫자만 받고, 아닌 것은 그대로 되돌려 보여 준다.
- 저장한 ID는 멤버 표 맨 아래에 "saved ID"로 나오고 `Remove` 버튼이 있다. 고르기 단추에는 "Saved IDs" 묶음이 생긴다.
- "Claim for everyone"과 "Claim … selected"가 연맹원과 저장 ID를 함께 다룬다. "Leave out"도 똑같이 적용된다.
- 이미 연맹 명단에 있거나 이미 저장된 ID는 건너뛴다. 연맹(화면에 보이는 연맹)마다 따로 저장된다.
- **ID가 틀리면** Gift Center가 `10018`을 답한다. 지금은 재시도로 처리해서 4번(5분, 10분, 20분 간격) 시도한 뒤
  `failed`가 된다. 오타가 많으면 이 부분을 바꿀 가치가 있다.

## 0271/0272: 2026-10-10부터 플레이어별 키(uuid)가 필요하다

2026-10-10에 Gift Center의 `code.php`가 **모든** 요청에 `{"code":10006,"message":"system fail"}`을 주기 시작했다
(페이지 자체는 "token expired"라 부르는 코드). 확인한 사실:

- 통과하는 요청은 `code.php?uid=<id>&code=<code>&uuid=<그 플레이어의 키>&fromkoc=` + 헤더 `Usertoken: <id>`.
- `uuid`가 없거나, **임의의 UUID거나, 다른 플레이어의 UUID면** 똑같이 10006. 헤더가 없어도 10006.
- 이 uuid는 게임이 캡처하는 어떤 메시지에도 없다(저장소의 라이브 저널 220만 건에서 검색, 없음).
  `getcodeuser.php`도 주지 않는다. 즉 UID로 uuid를 **찾을 수 없고**, 플레이어가 받은 Gift Center 링크
  (주소의 `uuid=` 부분)에서 가져와야 한다.
- 그래서: 10006은 이제 **러너를 멈춘다**(0271). 건별 재시도로 시도 횟수를 허비하지 않는다.
- `gift_player_keys`(0272)에 플레이어별 키를 저장한다. 키 열은 API에서 읽을 수 없다(열 단위 권한),
  보낼 때만 DB가 쓴다. 키가 없는 플레이어의 대기 건은 `failed`("no key saved for this player")가 되고,
  키를 저장한 뒤 Claim을 다시 누르면 새로 큐에 들어간다.
- 화면: 멤버 표의 **Key** 열(`Add key`), 그리고 "Add players by ID"에 `UID 키` 한 줄씩 붙여 넣을 수 있다.
- PC의 `dw-gift`는 은퇴: 키를 모르므로 시작하지 않는다. DB 발신기(Sender)만 쓴다.

## 0273: 연맹원이 본인 키를 직접 저장 (내 계정 → Manage account → Gift Center key)

키(uuid)는 그 플레이어의 스토어 로그인 토큰이라, **다른 사람의 것을 모아 저장하지 않는다.**
대신 연맹원이 대시보드에 로그인해 본인 캐릭터의 키만 저장하게 했다.

- `my_gift_keys()`: 내 캐릭터별로 키가 저장돼 있는지(키 값은 돌려주지 않는다).
- `save_my_gift_key(game_uid, uuid)`: **내 계정에 연결된 캐릭터**만 된다(`user_players`). 아니면 42501.
- `remove_my_gift_key(game_uid)`: 키를 지우고 그 캐릭터의 대기 건을 취소한다.
- 화면: 링크 전체나 키만 붙여 넣는다. 링크의 `uuid=`를 뽑고, 서로 다른 UUID가 둘 이상이면 거절(추측하지 않는다).
  동의 체크 후에만 저장 버튼이 켜진다. 입력창은 password 형이고 저장하면 비운다.
- 키는 API로 읽을 수 없고(`gift_player_keys`는 열 단위 권한), 보낼 때만 DB가 쓴다.
- ~~만료되면 그 캐릭터의 요청이 10006으로 Sender를 멈추게 한다 (0271).~~ 0357부터 그 사람만 멈춘다 (아래).

## 0357: 게임 QR로 키 연결, 만료된 키는 그 사람만 멈춘다

2026-12-02 결정: Vantera 방식으로 간다 (`docs/vantera-gap-plan.md` 6-4의 "서버는 키를 갖지 않는다"를 뒤집음).
사용자 판단: 이 키는 스토어/선물용 세션이지 게임 로그인이 아니다(게임 로그인은 이메일 확인이 필요하다).
남는 위험은 스토어 결제 시작뿐이고, 키는 지금처럼 API로 읽을 수 없다.

**공식 스토어의 QR 로그인** (pay.darkwar-survival.com 번들 `assets_v2026-12-2`에서 읽음, 캡차 없음, 서명 없음):

1. `POST https://pay.darkwar-survival.com/getindex.php` 본문 `{}` → `{ token }`
2. QR 그림 = `token` 문자열 그대로. 게임의 설정 › 스캔으로 찍는다(휴대폰 카메라 아님).
3. `GET https://pay.darkwar-survival.com/getuser.php?uuid=<token>` 2초마다, 최대 5분.
   `code < 0` 아직, `code 0` 로그인됨(`result.token` = 게임 UID, `result.uuid` = 키, `name`, `belongSid`, `level`),
   그 밖은 거절(만료로 표시).
4. 그 `token`이 곧 `code.php`의 `uuid` 키다.

스토어는 CORS `Access-Control-Allow-Origin: *`라서 **연맹원 브라우저에서 바로** 돈다. 서버에 새로 도는 것은 없다:
`features/account/storeQr.ts`(파싱, 순수) + `GiftKeyQr.tsx`(QR 표시, 폴링) → 기존 `save_my_gift_key`(0273)로 저장.
스캔한 캐릭터가 이 대시보드 계정에 연결돼 있지 않으면 저장하지 않고 그렇게 말한다(DB도 42501로 거절).
QR 그리는 `qrcode`는 QR을 열 때만 불러온다(따로 10 kB gzip 조각).

**확인 못 한 것**: 실제 스캔 한 번. 2026-12-02에 curl로 `getindex.php`를 부르니 JSON이 아닌 답이 왔다(브라우저가 아니라서인지
모름 — 그 뒤 탐색은 멈췄다). 브라우저에서 실패하면 화면이 "Could not get a QR from the store: …"라고 말하고, 붙여 넣기는 그대로 있다.

**만료 (0357)**: 스토어 로그인은 약 1주일(Vantera 기준, 우리는 아직 재지 않음).

- `gift_player_keys.expired_at`: Gift Center가 그 키로 10006을 주면 기록, 새 키를 저장하면 지운다.
- `gift_classify`: 10006 → `key_expired` (10020/10022는 여전히 `stop`).
- `gift_apply_answer('key_expired')`: 그 건은 시도로 세지 않고 큐로 되돌리고, 키에 만료 표시, Sender는 계속 간다.
  **단, 하루 안에 저장한 키가 10006이면 Sender를 끈다** — 새 키가 거절되는 건 키 만료가 아니라 2026-10-10처럼
  Gift Center가 요청 모양을 바꾼 것이다. `halted_reason`에 "less than a day ago"가 남는다.
  (0406부터: 한 사람의 키 거절로는 끄지 않는다. 다른 두 사람이 연달아 거절될 때만 끈다 — 아래 0406.)
- `gift_send_next`: 만료된 키의 건은 보내지 않는다. 그 사람의 건은 `queued`로 기다리고, 새 키를 저장하면
  **Claim을 다시 누르지 않아도** 나간다.
- 화면: 내 계정의 Gift Center key 목록에 "key expired {date}: link again", 간부 Gift codes 표의 Key 열에 `expired · Replace`.
- PC의 `dw-gift`(은퇴)는 여전히 10006을 stop으로 다룬다. 다시 쓸 일이 생기면 맞춘다.

**배포 순서**: `supabase db push --linked --workdir C:\darkwar-platform`(직접) → PR 머지(대시보드 배포).
화면은 새 열이 없어도 깨지지 않지만(없으면 만료 아님으로 보임), Sender의 10006 처리는 push 뒤에만 바뀐다.

**아직 안 한 것 (Vantera에 있는 것)**: 스토어 일일 보상
(`gettask_new.php`/`sendtask_new.php`, `getday7_new.php` 등이 번들에 있다), 만료 전날 알림, 간부용 QR(저장 ID).
새 코드 자동 발견과 자동 Claim은 0358 (아래).

## 0358: 공식 Discord에서 코드 찾기, 자동 Claim

코드는 공식 Discord에 먼저(때로는 거기에만) 올라온다. 공식 사이트 번들에는 Gift Center 코드 목록이 없다
(**12-06 정정: 사이트 뉴스에는 매주 코드가 있다 — 0370**)
(`code.php`는 사용만, 뉴스는 `getsite.php`). 우리 봇은 공식 서버에 들어갈 수 없지만, 코드 채널이 공지 채널이라
**Follow**로 우리 서버 채널에 복사된다. 우리 봇은 슬래시 명령만 받는 Worker라 메시지를 못 듣는다 → **Postgres가
읽는다** (Sender와 같은 방식): pg_cron 1분마다 `internal.gift_discord_tick()`, 약 10분마다 pg_net으로
`GET https://discord.com/api/v10/channels/<id>/messages?after=<마지막 id>` (헤더 `Authorization: Bot <token>`).

- `internal.gift_discord_feed`(한 행): 채널 id, **봇 토큰(비밀)**, 어디까지 읽었는지, 마지막 오류, 멈춘 이유. `internal`은
  API에 노출되지 않고 토큰을 돌려주는 함수는 없다.
- `internal.gift_extract_codes(text)`: 글에서 코드 모양 단어. 강조(`` `CODE` ``, `**CODE**`), "code/코드/兑换码/礼包码/コード…"가
  있는 줄의 단어, 코드 하나뿐인 줄. 링크와 Discord 태그는 먼저 지운다. 대문자거나 숫자가 섞인 4~32자만. 임베드(제목·설명·필드)도
  읽는다. **실제 공지 글로 아직 맞춰 보지 않았다** — 틀린 후보는 요청 1번(E004)으로 은퇴하니 비용은 작다. 한 번 읽을 때 새 코드 최대 20개.
- 새 코드는 `gift_codes.source='discord'`, `note='Discord message <id>'`.
- 401 → 멈춤(토큰), 403 → 멈춤(채널 권한), 404 → 멈춤(채널 id). 글이 모두 빈 채로 오면 `last_error`에
  "Message Content Intent를 켜라"가 남는다.

**자동 Claim (`gift_auto_claim`, 연맹별, 기본 꺼짐)**: 켜면
- 새 코드(출처 무관: Discord, 간부 추가)가 들어오는 순간 **키가 있는 모든 사람**(제외한 사람 빼고, 만료된 키 포함 — 그 건은
  새 키를 기다린다)에게 큐에 들어간다. 키 없는 사람은 넣지 않는다.
- 키가 저장되면(QR, 붙여 넣기, 간부) 그 사람에게 **지금 살아 있는 코드 전부**가 들어간다 ("사용 가능한 코드 지금 모두 받기").
- 켜는 순간에도 지금 살아 있는 코드가 전원에게 들어간다.
- 따로 "한 키로 먼저 시험"하는 단계는 없다: Sender가 한 번에 한 건씩 보내고, 죽은 코드는 첫 답(E004/E005)에서
  나머지 대기 건을 모두 취소한다(0252). 틀린 코드의 비용은 여전히 요청 1번.

**설정 (한 번, 사람이 한다)**
1. 공식 Dark War Discord의 코드 채널에서 **Follow** → 우리 서버의 채널 하나 선택 (그 서버에서 Manage Webhooks 권한 필요).
   **전용 채널을 권한다** (예: `#gift-codes`, 쓰기 막음). 2026-12-02 현재 연맹 서버는 `#general`이 따라가고 있다. 거기서도
   동작은 한다 — Follow로 복사된 글(플래그 `IS_CROSSPOST`)만 읽고 연맹원의 대화는 코드로 읽지 않는다 — 하지만 봇이
   일반 대화 전체를 읽을 권한을 갖게 되고, 그 답이 pg_net 응답 표(`net._http_response`, 몇 시간 보관)에 잠시 남으며,
   10분에 50개를 넘는 대화가 오가면 읽기가 밀린다. 전용 채널이면 봇은 그 채널만 본다. 한 공지 채널은 여러 채널로 Follow할 수 있다.
2. 우리 봇을 `bot` 범위로 우리 서버에 초대한다. 슬래시 명령(`applications.commands`)만으로 들어와 있으면 봇 사용자가 없다.
   - Developer Portal(discord.com/developers/applications) → 우리 앱 → **OAuth2 → URL Generator** → Scopes: `bot`,
     `applications.commands` → Bot Permissions: **View Channels**, **Read Message History**, **Manage Webhooks** → 아래 URL을 열고 연맹 서버 선택 → 승인.
     (서버의 Manage Server 권한 필요.) 직접 만들면:
     `https://discord.com/oauth2/authorize?client_id=<앱 ID>&scope=bot%20applications.commands&permissions=536937472`
     (536937472 = View Channel 1024 + Read Message History 65536 + Manage Webhooks 536870912. 그 이상은 주지 않는다.
     Manage Webhooks는 0411부터: 설정에서 고른 채널에 봇이 웹훅을 만든다 — `discord-bot.md` «서버 읽기». 코드 읽기만
     쓰는 서버라면 66560으로 충분하다.)
   - 그 채널이 일부 역할에만 보이면: 채널 설정 → 권한 → 봇(또는 봇 역할) 추가 → View Channel, Read Message History 허용.
     전용 채널이면 `@everyone`은 보기만, 봇도 보기만.
3. Discord Developer Portal → 앱 → Bot → **Message Content Intent** 켜기 (100개 서버 미만 봇은 스위치만).
   봇 토큰도 여기서(Reset Token). `register` 스크립트에 쓰던 그 토큰이다.
4. 채널 id(개발자 모드 → 채널 우클릭 → ID 복사)와 봇 토큰을 저장 — 운영 DB 쓰기라 직접:
   `supabase db query --linked --workdir C:\darkwar-platform "select internal.set_gift_discord_feed('<채널 id>', '<봇 토큰>')"`
   이것이 피드를 켠다. 새 채널은 최신 글 50개부터 읽는다(지난 코드는 대부분 E005로 은퇴). 토큰은 SQL 문 안에 들어가므로
   쿼리 로그에 남을 수 있다 — 걱정되면 저장 후 토큰을 재발급하고 같은 명령을 다시 한다(채널이 같으면 읽은 위치는 유지).
5. 대시보드 Gift codes 화면: **Discord codes** 줄에 "last read … / N codes found"가 보이는지, **Auto-claim**을 켤지 결정.
   Sender가 켜져 있어야 실제로 보낸다.

화면(간부): Sender 아래 **Auto-claim**(켜기/끄기), **Discord codes**(상태, 켜기/끄기 — 채널·토큰 저장 전에는 버튼이 꺼짐).
권한은 `giftcodes.manage`. 피드 켜기/끄기는 전역(공식 채널은 하나), 자동 Claim은 연맹별.

**2026-12-03 실제 설정**: `#general`이 공식 코드 채널을 따라간다. 첫 읽기 04:40Z, 오류 없음, 코드 0개 — 최신 50개 메시지 중
Follow로 복사된 공식 코드 글이 없었다(Follow는 지난 글을 복사하지 않는다). `#general`은 대화가 10분에 50개를 넘으면 읽기가 밀리니
전용 채널이 낫다.

## 0359: 0358 리뷰 수정 (#693이 수정 전에 머지·push됨)

- 빈 글(Message Content Intent 꺼짐)이면 읽은 위치를 넘기지 않는다 → intent를 켜면 같은 글을 다시 읽어 코드를 찾는다.
- `set_gift_discord_feed`가 공중에 있는 읽기(이전 채널·토큰으로 보낸 것)를 버린다.
- 마이그레이션이 한 번 읽은 위치를 지워 최신 글을 다시 읽게 한다(이미 찾은 코드는 건너뜀).
- CSP `connect-src`에 `https://darkwar-survival.com https://*.darkwar-survival.com`. 0357의 QR 연결이 배포 CSP에 막혀 있었다
  (로컬 미리보기와 테스트는 `_headers`를 읽지 않아 몰랐다). 와일드카드는 일부러: 스토어가 호스트를 옮겨 온 적이 있고(giftcenter., pay.)
  모두 게임 운영사 것이다.

## QR 링크 주소와 간부용 QR 추가 (마이그레이션 없음)

- **연맹원 링크**: `https://cbfw.us/#/account/gift-key` — 내 계정 › Manage account 탭을 열고 Gift Center key 칸으로 내려간다.
  Gift codes 화면 Members 위에 이 주소와 **Copy link** 버튼이 있다(Discord에 붙여 넣기용). `#/account/plans`와 함께 이 둘만 주소가 있다.
- **간부: 계정을 스캔해서 추가** (Gift codes › Members › "Add an account by scanning"): 다른 서버의 부캐 등 어떤 계정이든 그 계정으로 QR을
  스캔하면 UID·이름·키가 한 번에 들어온다 → 저장한 ID(`gift_extra_players`, 이름은 스토어 이름 40자까지) + 키(`set_gift_player_keys`).
  기프트 코드 전용: 저장한 ID는 대시보드 다른 곳에 나오지 않는다. 이미 명단에 있으면 키만 저장. 자동 Claim이 켜져 있으면 저장 순간 살아 있는
  코드가 모두 들어간다(0358 트리거). ID를 손으로 넣는 "Add players by ID"는 그대로 있다.

## 0360: 자동 수령을 사람별로 (Members 표의 Auto 열)

- `gift_auto_claim_players`: 연맹 × 플레이어, 행이 있으면 자동 수령 동의. 키보다 오래 간다(키 연결 전에 체크해 둘 수 있고, 키를 바꿔도 유지).
- 새 코드(어디서 왔든)는 **키가 있고, 제외되지 않았고, (연맹 Auto-claim 스위치가 켜졌거나 그 사람이 Auto 체크)** 인 사람에게 큐에 들어간다.
  스위치는 "키 있는 전원", 체크는 "이 사람만". 둘 다 꺼져 있으면 Claim 버튼을 눌렀을 때만.
- 체크하는 순간 지금 살아 있는 코드가 그 사람에게 들어간다(키가 있으면). 체크 후 키를 저장해도 0358 트리거로 들어간다.
- `set_gift_auto_claim_player(uid, on)`, 권한 `giftcodes.manage`. 표에서 Leave out 된 사람은 체크 칸이 꺼진다.
- 배포: `db push`(0360) 필요.

## 0361: 베트남(VN) 스토어 계정

- 베트남은 따로 빌드된 앱(Dark War: Survival VN)과 따로 웹 스토어 `store-vn.darkwar-survival.com`이 있다(2026-12-03 공개 번들
  `assets_2026-12-3`에서 확인). QR 로그인은 글로벌과 같은 방식(`getindex.php` → token, `getuser.php?uuid=` 폴링)이고 그 호스트에서 돈다.
  CORS `*`, CSP는 `*.darkwar-survival.com`으로 이미 열려 있다. VN 계정은 **VN 스토어의 QR**을 찍어야 한다.
- VN 스토어의 기프트 코드 메뉴는 **글로벌 Gift Center**(`darkwar-survival.com/giftCenter/`)로 간다 → 코드는 같은 `code.php`로 보낸다.
- **확인 안 됨**: Gift Center가 VN 스토어 키를 받는지. 그래서 VN 키가 10006을 받으면 **그 사람 키만** 만료 표시하고 Sender는 계속 간다
  (`last_error`: "the Gift Center refused this VN-store key"). 글로벌 키는 0357 규칙 그대로(하루 안에 저장한 키가 10006이면 Sender 정지).
  처음 VN 키로 코드 하나를 보내 보고 `gift_code_claims.result`를 볼 것.
- `gift_player_keys.store`('global'|'vn'). `set_gift_player_keys(uids, uuids, stores)`, `save_my_gift_key(uid, uuid, store)` — store를 안 주면 global.
- 화면: QR 버튼 아래 접힌 칸의 **"Account from the VN store"** 체크(2026-12-30부터. VN 계정이 글로벌 QR을 스캔하면 저절로 넘어가므로 안 될 때만 쓴다). 간부 표 Key 열에 `saved (VN)`, 내 계정에 `· VN`.

## 0362: 선택한 사람 전체에 Auto / Leave out

- Members 표의 선택(직접, All, 랭크 버튼 — 모두 같은 선택)에 **Claim / Auto on / Auto off / Leave out** 버튼. 제외된 사람은 선택되지 않는다.
- `set_gift_auto_claim_players(uids, on)`: 한 번에 체크/해제, 켜면 키 있는 사람에게 지금 살아 있는 코드 큐잉.
- `set_gift_exclusions(uids, out)`: 한 번에 제외(기다리던 건 취소)/복귀. 화면의 Leave out은 확인 창을 띄운다. 복귀는 행의 체크로.
- 배포: `db push`(0361, 0362).

## 어드민: 연맹별 탭 (ACE, CBFW) — 마이그레이션 없음

- 어드민이고 우리 연맹이 둘 이상이면 Gift codes 화면 위에 연맹 탭. 탭마다 명단·키·Auto·Leave out·자동 Claim 스위치가 그 연맹 것.
  사이트 전체의 연맹 선택(헤더)은 건드리지 않는다 — 기프트 코드 화면만.
- 방법: 기프트 호출마다 `x-alliance-id` 헤더에 탭의 연맹을 실어 보낸다(`data.ts` `setGiftAlliance`). `fetchWithAlliance`는 요청이 이미
  헤더를 가지고 있으면 덮어쓰지 않는다. DB(0193 `active_alliance()`)가 어드민에게만 아무 연맹이나 허용하므로 권한은 그대로.
- Sender(발신기)와 Discord 피드는 원래 전역이라 탭과 무관.

## 0363: 초대 링크 — 로그인 없이 멤버가 직접 키 연결

- 간부: Gift codes › **Invite links**에서 링크 생성(라벨, 7/14/30일). 링크는 **만든 직후 한 번만** 보인다 — DB에는 비밀값의
  SHA-256만 남는다(`gift_invites.secret_hash`, API로 못 읽음). 표에서 사용 수·상태 확인, **Withdraw**로 회수.
  어드민 탭이 있으면 링크는 그 탭의 연맹 것.
- 멤버: `https://cbfw.us/#/gift-invite/<64 hex>`를 로그인 없이 연다 → 스토어 QR을 게임으로 스캔 → "Checking with the store…" →
  "Linked {이름}". 폰에서는 **Open in Dark War on this phone**(스토어의 `darkwarapp://login` 딥 링크)으로 같은 폰의 게임을 연다.
  돌아오면 주소의 `?qr=…&qrstore=…`로 같은 QR 폴링을 이어간다.
- 브라우저가 보낸 "플레이어 P, 키 K"는 **그대로 믿지 않는다**. `internal.gift_invite_tick`(pg_cron `gift-invite-verify`, 5초,
  할 일이 있을 때만 예약되고 없으면 스스로 해제)이 pg_net으로 그 스토어의 `getuser.php?uuid=K`를 직접 묻고, 답이 `code 0`이고
  `result.token = P`일 때만 저장. 아니면 `refused`와 이유. 2분 안에 답이 없으면 refused. 그래서 링크로 남의 키를 덮어쓸 수 없다.
  저장 직전에 링크를 **다시** 확인한다: 스캔이 기다리는 사이 링크가 회수·만료·사용 한도 도달이면 저장하지 않는다(초대 행을 잠가서
  동시에 두 스캔이 마지막 1회를 나눠 갖지 못한다).
- 저장: 연맹 명단(`alliance_roster_latest`)에 없는 사람이면 저장된 ID(`gift_extra_players`)로 추가, 키는 `gift_player_keys`에
  upsert(store 포함, 만료 표시 해제). **Auto는 켜지 않는다** — 간부가 Members 표에서 체크.
- 제한: 링크당 1시간에 200 스캔. 같은 스캔이 대기 중이면 같은 id를 돌려준다.
- anon 함수 3개(`gift_invite_info`, `submit_gift_invite_scan`, `gift_invite_scan_status`)는 57·990 테스트에 검토된 예외로 등록.
- 배포: `db push`(0363). 머지 후 링크 하나 만들어 실제 폰/PC로 한 번 연결해 볼 것 — 스토어가 서버 쪽 `getuser.php` 확인에
  같은 답을 주는지, 폰 딥 링크 복귀가 되는지는 아직 실제로 돌려 본 적 없다.

## Members 표: Key 열 대신 사람별 Claim (마이그레이션 없음)

- 2026-12-04 주인 결정: 표의 **Key 열(`Add key` / `saved` / `expired · Replace`)을 없앴다.** 키는 플레이어가 직접
  (내 계정 › Gift Center key, 초대 링크) 넣거나, 간부가 위쪽의 "Add an account by scanning" / "Add players by ID"로 넣는다.
- 그 자리에 **Claim** 버튼: 누르면 지금 살아 있는 코드 목록이 팝업(`ClaimDialog`)으로 뜨고, 여러 개를 골라 그 한 사람에게만
  큐에 넣는다(`enqueue_gift_claims(code_ids, [uid])`). 이미 받았거나(received, had it) 가는 중(waiting, sending)인 코드는
  보이지만 체크할 수 없다 — DB도 failed·cancelled만 다시 넣는다(0255). 처음엔 넣을 수 있는 코드가 모두 체크돼 있다.
- 버튼이 **회색**인 경우와 이유(버튼 툴팁): 키 없음, 키 만료(그 건은 새 키를 기다릴 뿐이라), Leave out, 살아 있는 코드 없음.
  예전 Key 열이 보여 주던 VN 스토어 여부도 툴팁에 있다.

## 만료된 키 알림 (마이그레이션 없음)

- 2026-12-04 주인 요청. 키 만료는 Gift Center가 그 키로 보낸 요청에 10006을 줄 때만 기록된다(0357, `expired_at`) — 날짜로 세지 않는다.
- **플레이어**: 로그인하면 모든 페이지 맨 위에 "Gift Center key expired" 배너(`GiftKeyAlert`, 9개 언어). 만료된 캐릭터 이름과
  "Link again"(`#/account/gift-key`). 읽는 것은 계정 페이지와 같은 `my_gift_keys` 쿼리라 다시 연결하면 바로 사라진다.
  "Later"는 이 브라우저 세션 동안만 숨긴다(sessionStorage) — 다음 로그인이나 다른 키가 만료되면 다시 뜬다.
  **초대 링크로만 연결한 사람(사이트 계정 없음)은 이 배너를 못 본다** — 간부가 알려야 한다.
- **간부·어드민**: Gift codes 화면 위쪽에 "N keys have expired" 상자(Leave out 된 사람 제외, 이름 8명 + "and N more").
  어드민은 연맹 탭마다 그 연맹 것.

## 0368: 우리 다른 연맹에 있는 부계정의 키가 쓰이지 않던 것

- **증상 (2026-12-04).** CBFW 화면의 계정 페이지에서 ACE에 있는 부계정 키를 저장하면 "key saved"가 뜨지만 그 키로는
  한 번도 보내지 않았다. `save_my_gift_key`가 키를 **화면의 연맹** 아래(CBFW, 부계정)에 넣었는데 코드는 연맹별로 나간다:
  ACE는 그 부계정을 명단으로 잡지만 ACE 아래엔 키가 없고, CBFW는 명단·저장 ID 어디에도 없어 잡지 않는다.
  `my_gift_keys`도 화면 연맹에서 읽어 "saved"라고 했다. 같은 연맹 안 여러 캐릭터는 원래 됐다(각자 키, 각자 claim).
- **고침.** 키는 그 캐릭터의 코드를 보내는 연맹 아래 저장된다(`internal.gift_key_home`): 최신 명단에 그 캐릭터가 있는
  우리 연맹(주 연맹 먼저, 다음은 최근 명단) → 없으면 그 캐릭터를 저장 ID로 가진 우리 연맹(화면 연맹 먼저) → 없으면 화면 연맹.
  그 연맹 명단에 없으면(남의 연맹에 있는 농장 계정) 저장 ID에 먼저 넣는다 — 초대 링크(0363)와 같은 규칙.
  `my_gift_keys`도 같은 곳에서 읽고 `alliance_code`·`alliance_on_screen`을 준다. 계정 페이지는 화면 연맹이 아니면
  "· sent through ACE"를 붙인다. `remove_my_gift_key`는 0273부터 모든 연맹에서 지우므로 그대로.
- **claim도 키를 따라간다 (#712 Codex 리뷰).** claim은 (코드, 플레이어)당 하나이고 보내는 쪽은 claim의 연맹에서 키를 찾는다.
  그래서 쓸 수 있는 키가 없는(없음·만료) 연맹에 queued로 남은 claim은 영영 안 나가고, 키가 있는 연맹은 그 코드를 큐에 넣지도
  못한다(0360은 자기 연맹 행만 다시 큐에). 키를 저장할 때(옮긴 캐릭터가 다시 연결할 때)와 0368이 키를 옮길 때 그런 claim을
  키가 있는 연맹으로 옮긴다(`internal.gift_rehome_claims`). 끝난·실패·취소·전송 중 claim은 그대로.
- **0368이 옮기는 것.** 멤버가 자기 캐릭터로 저장한 키(`added_by`가 그 캐릭터를 가진 계정) 중 저장된 연맹의 최신 명단에도
  저장 ID에도 없는 것을 위 규칙의 연맹으로 — **그 연맹에 그 캐릭터의 키가 아직 없을 때만**, 그 캐릭터의 대기 claim(위 규칙)과 함께. 옮긴 키에는 지금 살아 있는
  코드가 그 연맹의 자동 수령 조건대로 큐에 들어간다(거기서 저장했을 때와 같다). 그대로 두는 것: 간부가 입력한 키, 초대 링크 키,
  대상 연맹에 이미 키가 있는 사본(쓰이지 않는 채로 남는다), 우리 명단·저장 ID 어디에도 없는 캐릭터의 키.
- **push 전에 세어 보기** (읽기 전용; SQL 편집기나 `supabase db query --linked`). `moves`가 0368이 옮길 수다(같은
  캐릭터의 사본 둘이 한 연맹으로 가면 최신 하나만). `listed where it is (0369)`는 남의 연맹에 있는 캐릭터(농장 계정)의
  이미 저장된 키 — 0368은 손대지 않고 0369가 그 연맹의 저장 ID로 넣는다(아래). `stays: filed under an alliance not ours`는
  우리 연맹이 아니게 된 곳에 남은 키로, 둘 다 손대지 않는다.

```sql
with member_keys as (
  -- A member's own key (added_by holds the character) that the alliance it is
  -- filed under never sends with: not on its latest roster, not a saved ID.
  select k.alliance_id, k.game_uid
    from public.gift_player_keys k
   where exists (select 1 from public.user_players up
                   join public.players p on p.player_id = up.player_id
                  where up.user_id = k.added_by and p.game_uid = k.game_uid)
     and not exists (select 1 from public.alliance_roster_latest r
                      where r.alliance_id = k.alliance_id and r.game_uid = k.game_uid)
     and not exists (select 1 from public.gift_extra_players e
                      where e.alliance_id = k.alliance_id and e.game_uid = k.game_uid)
),
homed as (
  -- Where 0368 files it: our roster that holds it (primary first), else our
  -- alliance that keeps it as a saved ID.
  select m.*,
         coalesce(
           (select r.alliance_id from public.alliance_roster_latest r
              join public.alliances a on a.alliance_id = r.alliance_id and a.is_own
             where r.game_uid = m.game_uid
             order by (r.alliance_id = public.primary_own_alliance()) desc nulls last,
                      r.captured_at desc, r.alliance_id
             limit 1),
           (select e.alliance_id from public.gift_extra_players e
              join public.alliances a on a.alliance_id = e.alliance_id and a.is_own
             where e.game_uid = m.game_uid
             order by e.created_at, e.alliance_id
             limit 1)) as home
    from member_keys m
)
select case
         when h.home is null and fa.is_own then 'listed where it is (0369)'
         when h.home is null then 'stays: filed under an alliance not ours'
         when exists (select 1 from public.gift_player_keys t
                       where t.alliance_id = h.home and t.game_uid = h.game_uid)
           then 'stays: that alliance already has a key for it'
         else 'moves'
       end as verdict,
       coalesce(fa.current_code, fa.current_name) as filed_under,
       coalesce(ha.current_code, ha.current_name) as belongs_in,
       count(*) as keys
  from homed h
  join public.alliances fa on fa.alliance_id = h.alliance_id
  left join public.alliances ha on ha.alliance_id = h.home
 group by 1, 2, 3
 order by 1, 2, 3;
```

## 0369: 남의 연맹 농장 계정의 이미 저장된 키도 쓴다

- **주인 결정 (2026-12-04).** 0368은 새로 저장하는 농장 계정(우리 명단 어디에도 없는 캐릭터)만 화면 연맹 저장 ID에 넣고, 이미
  저장된 키는 그대로 뒀다 — 그 키들은 여전히 아무도 안 보냈다. 주인이 이것도 넣기로 했다.
- **0369가 바꾸는 것** (`internal.gift_list_member_farm_keys`, push 때 한 번): 멤버가 자기 캐릭터로 저장한 키가 **우리 연맹** 아래
  있고 그 캐릭터가 우리 명단·저장 ID 어디에도 없으면, 그 연맹의 저장 ID에 넣는다(라벨은 캐릭터 이름, `added_by`는 키를 저장한
  멤버 — 간부의 Gift codes 목록에 누구 것인지 보인다). 그 캐릭터의 대기 claim 중 쓸 수 있는 키가 없는 연맹에 걸린 것은 그리로
  옮기고(0368 규칙), 지금 살아 있는 코드를 그 연맹의 자동 수령 조건대로 큐에 넣는다.
- 한 캐릭터가 우리 두 연맹에 그런 키를 가지면 **최신 키** 쪽 한 곳에만 넣는다(다른 사본은 안 쓰인 채 남음).
  그대로 두는 것: 간부가 입력한 키, 초대 링크 키(0363이 이미 넣음), 우리 연맹이 아닌 곳의 키, 우리 명단에 있거나 이미 저장 ID인
  캐릭터(0368 몫).
- 몇 개인지는 위 0368 절의 세는 쿼리에서 `listed where it is (0369)` 줄이다(0368·0369 push 전에 돌린다).

## 0370: 공식 사이트 뉴스의 주간 코드 (Website codes)

- **증상 (2026-12-05).** WEBSURPRISEII가 자동으로 안 들어와 주인이 손으로 넣었다. Discord 피드는 멀쩡했다(오류 없음) — 그 코드는
  Discord에 올라오지 않았다. 따라가는 채널의 마지막 메시지가 12-03 14:34:52Z(FROST2 공지로 보임)이고 그 뒤로 아무것도 없었다.
- **코드는 사이트 뉴스에 있다.** 공식 사이트(darkwar-survival.com › 뉴스)에 매주 토요일 "공식 홈페이지 전용 교환 코드" 글
  (WEBSURPRISEII 12-05, WEBCOUPON 11-28, WEBNEWINVITE …, 10-10부터 거의 매주). 0358의 "공식 사이트에 코드 목록이 없다"는 틀렸다 —
  Gift Center가 아니라 **뉴스**에 있다. 로그인 없이 읽힌다(브라우저 창에서 사이트 자신의 요청을 보고 확인):
  - 목록: `POST https://pay.darkwar-survival.com/getsite_new.php` `{"lang":"en","fromkoc":""}` →
    `{version_announce:[…], latest_content:[{id, title, createTime, imageUrl, like_count, dislike_count}]}` (약 50개, 본문 없음)
  - 글: `POST …/getsite.php` `{"lang":"en","id":"<글 id>","uid":"","fromkoc":"detail"}` →
    `{title, content:"…Redemption Code: WEBSURPRISEII\n\nValid Period: 12/05, 00:00–12/12, 00:00 (Server Time)…"}`
- **0370이 하는 것** (Discord 피드와 같은 방식, pg_cron + pg_net): `internal.gift_site_tick()` 1분마다. 30분마다 목록을 묻고,
  처음 보는 글을 1분에 하나씩 연다. 본문은 0358의 `gift_extract_codes`로 읽고, 새 코드는 `source='scan'`,
  `note='Official site news <글 id>'`. 자동 수령(0358·0360)은 출처와 무관하게 그대로 큐에 넣는다.
  - `internal.gift_site_posts`: 본 글 id와 결과. **7일 넘은 글은 열지 않는다**(코드는 일주일) — 처음 켤 때 50개가 아니라 1~2개만 연다.
  - **대소문자 무시**: 이미 목록에 있는 코드(다른 대소문자 포함)는 새 코드가 아니다. Discord 피드도 이제 같다(`internal.gift_code_add_found`).
    12-05에 Gift Center가 `Websurpriseii`를 WEBSURPRISEII로 받았다 — 두 번 올라가면 모두에게 claim이 두 번 나간다.
  - 403·429 → 바로 멈춤("The site refused us"). 그 밖의 실패(JSON 아님 — 앞 80자를 `last_error`에 남김, HTTP 오류, 무응답)는
    기록하고 계속, **8번 연속**이면 멈춤. 한 글이 3번 실패하면 그 글은 포기(`failed`).
- **기본은 꺼짐**(Sender처럼). 마이그레이션에서 켜면 CI·로컬 DB까지 실제 사이트에 묻고, CI 테스트가 그 답과 경주한다.
  켜기: Gift codes 화면 Sender 아래 **Website codes › Turn on**(간부, `giftcodes.manage`), 또는
  `supabase db query --linked --workdir C:\darkwar-platform "select internal.set_gift_site_feed_running(true)"`.
- **상태 보기**: 화면의 Website codes 줄("last read … / N codes found"), 또는
  `select enabled, last_polled_at, last_ok_at, last_error, halted_reason, failures, codes_found from internal.gift_site_feed;`
  `select post_id, title, posted_at, status, attempts, codes from internal.gift_site_posts order by posted_at desc limit 10;`
- **확인 못 한 것**: 사이트가 Supabase(클라우드) 주소의 요청에 답하는지(pgTAP에는 pg_net이 없다). 켠 뒤 몇 분 안에 위 두 쿼리로
  본다 — 12-05 글이 `read`이고 `codes`에 WEBSURPRISEII, `gift_codes`엔 새 줄이 **없어야** 맞다(이미 `Websurpriseii`가 있다).
  `last_error`에 HTML이 보이면 차단 페이지다. 그 경우 보낼 헤더를 바꾸기 전에 주인과 정한다.
- 배포: `db push`(0370) → PR 머지(대시보드 줄) → Turn on. 화면은 0370 전 DB에서도 깨지지 않는다(줄이 안 보일 뿐).

## 0371: Delete를 눌러도 목록에 남던 코드

- 증상(12-06 주인 보고): invalid/retired 코드에 Delete를 눌러도 목록에서 안 사라짐.
- 원인(코드로 확인, 프로덕션 데이터는 안 봄): 0253의 `delete_gift_code`는 **우리 연맹의** claim만 지우고, 코드 줄은 **어느 연맹에도** claim이 없을 때만 지운다(다른 연맹 기록 보호, 254 테스트가 못박음). 그런데 목록(`gift_code_progress`)은 `gift_codes` 전체를 보여 준다 → 다른 연맹 claim이 남은 코드는 카운트 0으로 그대로 다시 나왔다. 0360 이후 auto-claim이 켜진 연맹(한 명만 체크해도)마다 새 코드에 claim이 생기므로 흔한 경우.
- 0371: `gift_code_hidden`(연맹, 코드). Delete는 0253대로 지운 뒤 줄이 남으면 우리 연맹에서 숨김. 목록은 숨긴 코드를 빼고, auto-claim은 그 연맹에 다시 넣지 않는다. 같은 코드를 Add로 다시 넣으면 숨김이 풀리고 auto-claim 대상이면 바로 큐에 들어간다. 피드(Discord·사이트)가 같은 코드를 다시 찾아도 줄이 있으니 그대로 숨김.
- 확인: push 뒤 Delete → 목록에서 사라짐. `select * from public.gift_code_hidden;`에 (우리 연맹, 그 코드).


## 0372: 공식 상점 일일 보상 — 1단계, 읽기만

- 목적: 상점(darkwar-survival.com, 로그인 상태)의 7일 출석·임무 보상(일일/주간/업적)·멤버 센터의 주간 특권/회원 등급 패키지를
  매일 리셋 뒤 자동으로 받기. 상점 번들(assets_v2026-12-4)을 보면 버튼 하나하나가 `POST pay.darkwar-survival.com/<x>.php`
  — 헤더 `Usertoken: <uid>`, 본문 `{uid, uuid:<상점 키>, fromkoc:"", lang}`. Gift Center와 **같은 키**, 서명·캡차 없음.
  엔드포인트 지도는 메모리 `gift-sender-runs-in-postgres`(2026-12-06 절).
- **1단계는 수령하지 않는다.** 답의 값(출석 status, 임무 status 0/1/2)과 "페이지 둘러보기" 임무가 페이지 데이터 호출로
  완료되는지는 번들만으로는 추측이고, pay.darkwar-survival.com이 Supabase 주소에 답하는지도 모른다. 그래서 주인이 고른
  선수만, 하루 한 번 읽어서 답을 남긴다. 수령은 실제 답을 본 다음 마이그레이션에서.
- 한 번 실행 = 선수마다 1분에 하나씩 7개: `gettask_new`(전) → `getuser`(GET) → `getuserhome` → `getvip` → `getshop` →
  `getday7_new` → `gettask_new`(후). 전·후 임무 status를 비교하면 둘러보기 임무가 데이터 호출로 완료되는지 보인다.
  `internal.site_daily_http`가 이 다섯 이름 밖은 거부 — `send*.php`(수령), `sendshop.php`(포인트 상점 구매), 결제는 보낼 수 없다.
- 키는 남기지 않는다: 답에서 키(대소문자 무관)와 이름에 token·uuid·sign·pass·mail·phone·jwt가 든 필드 값을 `<removed>`로.
  기록은 30일.
- 매일 00:10 UTC 이후 첫 tick에 시작(상점 임무는 서버 시간 0시 갱신 — 서버 시간을 UTC로 가정, 답의 `finishtime`으로 확인).
  403·429면 바로 멈춤(이유는 `halted_reason`).
- **기본 꺼짐, 켜기는 SQL로 주인이**(멤버 키는 기프트 코드용으로 받은 것 — 멤버에게 켜는 것은 별도 결정·별도 스위치):
  ```
  supabase db query --linked --workdir C:\darkwar-platform "select internal.site_daily_add_player(<내 게임 UID>)"
  supabase db query --linked --workdir C:\darkwar-platform "select internal.set_site_daily_running(true)"
  ```
  오늘 00:10 UTC가 지났으면 1분 안에 첫 실행이 시작된다. 다시 돌리기: `select internal.site_daily_run_now();`
  끄기: `select internal.set_site_daily_running(false, 'off');` 빼기: `delete from internal.site_daily_players where game_uid = <UID>;`
- **결과 보기**(7분쯤 뒤):
  `select enabled, last_run_day, last_ok_at, last_error, halted_reason from internal.site_daily;`
  `select seq, endpoint, status, http_status, error, coalesce(answer::text, answer_text) from internal.site_daily_steps order by step_id desc limit 7;`
  보는 것: ① HTTP 200에 JSON인지(HTML이면 차단 페이지) ② 1번과 7번 `gettask_new`의 둘러보기 임무 status 변화
  ③ `getday7_new`의 `reward[].status`/`n` ④ `getvip`의 `vlevel`, `rewardWeekConfig[vlevel].status`. 이 답을 붙여 주면 2단계(수령)를 쓴다.

## 0373: 상점 일일 보상 — 대시보드 스위치, 멤버 본인 opt-in, VN 상점

- **스위치(임원)**: Gift codes 화면의 Gift sender 칸에 "Store rewards" 줄. 사이트 전체에 스위치 하나(`set_site_daily_enabled`,
  `giftcodes.manage`), 줄에는 켜짐/꺼짐·이 연맹에서 opt-in한 캐릭터 수·마지막 실행의 읽기 결과 수(모든 연맹 합계)만.
  답(answer)은 대시보드 어디에도 안 나온다 — 아래 SQL로 주인만.
- **opt-in(멤버 본인)**: 계정 페이지 Gift Center key 아래 "Store daily rewards". 자기 캐릭터만 체크/해제(`set_my_site_daily`;
  남의 캐릭터는 42501). 체크하려면 저장된 키가 만료 전이어야 함(22023 'link a working store key first'). 키가 만료돼도
  해제는 된다. 키 기본값이 멤버 동의가 아니라는 0372의 결정을 이것으로 푼다 — 읽을지는 멤버가 고른다.
- **VN 상점 키도 읽는다**: `store-vn.darkwar-survival.com/<x>.php`(VN 번들 assets_2026-12-4, 같은 호출·같은 본문).
  VN엔 `getuserhome.php`가 없어 한 번 실행이 6개. 주소는 `internal.site_daily_url(store, endpoint)`.
  `internal.site_daily_add_player(uid)`도 이제 상점 상관없이 만료 안 된 키면 받는다.
- **0372 수정 둘**: ① 목록에서 빠진(해제·키 삭제) 선수의 이미 큐에 든 읽기는 보내지 않고 `skipped`('taken off the list').
  ② 0368이 키를 다른 연맹으로 옮기면(UPDATE alliance_id) opt-in도 함께 옮겨짐(FK `on update cascade`) — 전엔 옮기기가 실패했다.
- 주인 순서: `db push`(0373) → Gift codes에서 Store rewards 켜기 → 계정 페이지에서 내 캐릭터 체크.
  결과 보기는 0372의 SQL 그대로(VN 캐릭터는 `limit 6`).

## 0374: 상점 일일 보상 — 동시에 여러 캐릭터, 15초마다, 02:10 UTC 시작

- 왜: 0372는 사이트 전체에 **1분에 요청 하나**, 캐릭터를 차례로 — 첫날(12-06) 4명이 27분, 50명이면 6시간. 수령이 붙으면 더 길다.
- 이제: 캐릭터마다 요청은 **한 번에 하나**(답을 받은 다음 tick에 다음 것), 동시에 최대 `max_parallel`(기본 10)명. tick은 15초마다
  (gift sender는 0252부터 '5 seconds'). 한 계정에는 약 15초에 요청 하나 — 7개 읽기 ≈ 2분, 4명도 ≈ 2분.
  요청 id는 `internal.site_daily_steps.request_id`(단일 행의 `inflight_*` 열은 없어짐). 오래 기다린 캐릭터부터.
- 시작은 **02:10 UTC**(`start_after_minutes` 기본 130): 상점의 하루는 02:00 UTC에 바뀐다(포인트 상점 기간 1일 02:00,
  VIP 주간 골드 월요일 02:00). 주인이 12-06에 손으로 130을 넣었고, 0374가 기본값으로 만든다(아직 10인 곳만 130으로).
- 이미 켜져 있으면 push 때 cron이 바로 15초로 바뀐다. 동시 수 조정: `update internal.site_daily set max_parallel = 5 where singleton;`
- 진행 보기(캐릭터별):
  `select game_uid::text, count(*) filter (where status = 'done') done, count(*) filter (where status in ('pending','sent')) waiting, max(done_at) from internal.site_daily_steps where run_at > now() - interval '3 hours' group by game_uid;`

## 0375: 상점 일일 보상 — 2단계, 받을 수 있는 것 수령

- 근거: 12-07(월) 02:10 UTC 첫 리셋 뒤 읽기(4명, 손으로 안 받음)와 상점 번들의 버튼 코드.
  임무 `status` 0=미완료 **1=받을 수 있음** 2=받음(번들 `{1:"can",2:"done",0:"undo"}`, 1일 때만 `sendtask_new {type:id}`).
  둘러보기 임무(`viewshop`·`viewucenter`)는 1번과 7번 읽기 사이에 0→1 — 우리 읽기가 완료시킨다.
  출석 `n`=오늘(1–7), 오늘 칸 **1=받을 수 있음** 2=받음 -1=놓침(번들: -1이면 `dtype 1` = 포인트로 보충 — 절대 안 보냄).
  멤버 센터: 패키지 **0=받을 수 있음** 1=받음(버튼이 `status === 0`일 때 켜짐). 주간은 **자기 레벨만**, 등급(4–15)은 도달한 레벨 전부.
  주간 골드: `getgoldtime === 0`이고 `ptgold > 0`일 때 `sendptgold`(인자 없음).
- **캐릭터마다 두 번째 선택**: 계정 페이지 「Store daily rewards」에서 opt-in한 캐릭터 아래 **Also claim**(기본 꺼짐,
  `set_my_site_daily_claim`; 남의 캐릭터 42501, opt-in 안 한 캐릭터 22023, 끄기는 언제나). 0373 opt-in 문구가 "아직 수령 안 함"
  이었으므로 기존 opt-in을 수령으로 바꾸지 않는다. 웹 계정 없는 부계는 SQL로:
  `update internal.site_daily_players set claim = true where game_uid = <UID>;`
- 흐름: 캐릭터의 마지막 읽기(seq 7)가 오면 그 실행의 답으로 수령을 계획 → seq 8(출석 → 임무 → 주간 → 등급 → 골드), 그 뒤 seq 9
  읽기 셋(임무·출석·멤버 센터)으로 결과 확인. 읽기와 같은 속도(캐릭터마다 하나씩, 15초). 실행마다 한 번만 계획.
  수령 본문은 `internal.site_daily_claim_body`가 검사한 값으로만 만든다 — `sendshop`·결제·`dtype 1`은 보낼 수 없다.
  `internal.site_daily_http`는 여전히 읽기 전용. 수령 도중 Also claim을 끄면 남은 seq 8·9는 `skipped`('claiming turned off').
- 임원 줄(Gift codes › Store rewards): "N characters opted in here, M claiming", 마지막 실행 "X reads done, Y rewards claimed, Z failed".
  상점이 거절한 수령(HTTP 200, `code` ≠ 0)은 failed에 센다.
- 첫 확인(push 뒤): 계정 페이지에서 Also claim 체크 → `select internal.site_daily_run_now();` → 3–4분 뒤
  `select game_uid::text, seq, endpoint, params::text, http_status, answer->>'code' code, left(answer::text, 120) from internal.site_daily_steps where seq >= 8 and run_at > now() - interval '1 hour' order by step_id;`
  `code` 0이 받은 것. seq 9의 답이 2(임무·출석)/1(멤버 센터)로 바뀌었는지 본다.
- **첫 실제 수령(12-07, 0375 push 직후 `run_now`)**: 전역 2명 × 5개(출석 1일, `login`·`viewshop`·`viewucenter`, 주간 패키지) 전부
  `code` 0 — 답 모양: 출석 `{"1": <시각>, "code": 0}`, 임무 `{"code": 0, "<id>": <시각>}`, 주간 `{"vip": 8, "code": 0, "type": "week", "status": 1}`.

## 0376: 상점 일일 보상 — 캐릭터마다 실행은 한 번에 하나

- 왜: 첫 수령 때 `run_now`가 두 번 돌아, 두 번째 실행의 읽기가 첫 실행의 수령보다 먼저 나가(캐릭터마다 낮은 step부터) 여전히
  "받을 수 있음"을 보고 같은 수령을 또 계획했다. 중복 수령은 HTTP 200에 JSON 아닌 답(`code` 0 아님) — 대시보드엔 failed로 셈.
- 이제: `site_daily_enqueue`(매일 시작·`run_now`)는 queued/sent 요청이 남은 캐릭터를 건너뛰고, `site_daily_plan_claims`는 그 캐릭터의
  다른 실행 수령이 남아 있으면 계획하지 않는다. 그러니 `run_now`를 연달아 눌러도 진행 중인 캐릭터는 그대로.
- 주의: 02:10 UTC 직전에 `run_now`를 돌려 그 실행이 02:10을 넘기면 그 캐릭터는 그날 정기 실행에서 빠진다 — 끝난 뒤 `run_now` 한 번 더.


## 0379: 키가 만료되면 Discord로 알림

- 2026-12-10 주인 요청("gift code expire되면 디스코드로 알림"). 뜻은 **멤버의 키** 만료(코드 만료가 아님). 고른 방식: 본인 태그 + 간부 목록.
  위 「만료된 키 알림」 배너는 사이트에 로그인해야 보이고, 초대 링크로만 연결한 사람은 못 봤다.
- **DB가 한다** (`alerts-detect` 매분 → `internal.detect_gift_key_expiry()`, 발송은 쉴드 알림과 같은 pg_net 경로). 이벤트 둘:
  - `gift_key_expired` — 그 캐릭터가 **Discord가 연결된 사이트 계정**에 붙어 있으면, 키의 연맹 채널에서 그 사람을 태그하고
    `#/account/gift-key` 링크를 준다. 바로(다음 분).
  - `gift_key_expired_officers` — 태그하지 못한 나머지(사이트 계정 없음 = 초대 링크 키, Discord 미연결, 위 이벤트가 꺼짐)를 연맹마다
    **한 목록**으로, 이름 옆에 이유. 마지막 만료 뒤 **15분 조용하면** 보낸다(코드 하나가 나가는 몇 분 동안 만료가 몰려서). 가장 오래된
    것이 1시간이 되면 기다리지 않는다. 30명까지 이름, 나머지는 "…and N more".
- **어떤 만료를 알리나** (`internal.gift_expired_keys_unannounced()`): 그 연맹이 아직 코드를 보내는 사람(최신 명단 또는 저장 ID), Leave out
  아님, **최근 하루** 안의 만료(켜는 순간 옛 만료가 쏟아지지 않게), VN 키가 저장 첫날 거절된 것은 빼기(0361 — 다시 연결해도 안 됨).
  만료 하나에 한 번: `internal.gift_key_expiry_notices`(연맹·UID·`expired_at`)가 기억한다. 새 키를 저장하면 `expired_at`이 지워지니
  다음 만료는 새로 알린다. 하루가 지나도록 두 이벤트가 다 꺼져 있었으면 그 만료는 조용히 넘어간다(간부 화면 상자에는 남는다).
- 만료는 **코드를 보낼 때**(0357, 10006)와, 일일 보상을 켠 캐릭터는 **매일 02:10 UTC 실행에서도**(0458) 알려진다. "만료 하루 전" 알림은 없다.
  - 0458 전에는 일일 실행이 거절을 성공으로 적었다: 죽은 로그인에도 스토어는 HTTP 200을 주고 본문에만 10006이 있다. 수령 0건인데 만료 표시도 알림도 없었다.
  - 한 실행 안에서 `getuser.php`가 `-1`이고 **또** 다른 요청이 10006일 때만 만료로 친다(12-27까지 168번 중 죽은 16번이 모두 둘 다). 10006만으로는 원인을
    모른다 — 스토어 장애가 모두의 키를 지우면 안 된다. 실행 도중에 만료되면 그날은 실패로만 남고 다음 날 표시된다.
  - 키 수명은 저장한 뒤 **7일**로 보인다(12-20 저장한 키가 7일 뒤 실행 도중 끊김). 문서로 확인된 값은 아니다.

**주인 몫 (머지 뒤, 순서 있음)**
1. **두 Windows PC `dw-notify`를 새 코드로 재시작**(`collector-operations.md` §4-2, `DarkWar-Notify`). 옛 것은 새 두 이벤트를 자기 것으로
   알고 pg_net과 **함께 보낸다**(두 번). 3번 전에 끝낸다.
2. `db push`로 0379.
3. 관리자로 Settings › Notifications(연맹마다): **Gift Center key expired**(멤버가 보는 채널, 예: `#gift-codes`)와 **Gift Center keys
   expired — for officers**(간부 채널) 켜고 채널 고르기. 둘 다 기본 꺼짐. 두 번째만 켜면 모두 간부 목록으로 간다.
4. 확인: 다음 코드가 나간 뒤
   `select event, title, ping_user_id, created_at, delivered_at, last_error from notification_outbox where event like 'gift_key_expired%' order by created_at desc limit 20;`
   그리고 `select how, count(*) from internal.gift_key_expiry_notices group by 1;`

**확인 못 한 것**: 실제 Discord로 안 보냄(pgTAP 379, 34개만). 사용자 멘션 푸시는 쉴드 알림의 테스트 보내기가 첫 확인이다.

파일: `supabase/migrations/20260728000379_gift_key_expiry_alerts.sql`, `supabase/tests/379_gift_key_expiry_alerts_test.sql`(76번의 소유 이벤트 목록도),
`notify/worker.py` `DATABASE_OWNED`(+ 테스트), `features/admin/NotificationsSetting.tsx` 두 줄.

## 0396: 상점 일일 보상 — Value Pass(특가 패스) 무료 칸 수령

- 2026-12-11 주인 요청("value pass 데일리 공짜 클레임"). **웹 상점**의 Value Pass다 — 게임 안 상점의 주간 카드 무료 상자
  (`get.week.card.info`의 `dailyFree`, 수령 `receive.week.free.reward {}`)와 다르다. 그건 ADR-0003 목록에 없고 만들지 않았다.
- 근거: 상점 번들 **assets_v2026-12-11**(이날 새로 나옴, 청크 `index-zww2kp9b.js`). 우리 답은 아직 본 적 없다.
  - 읽기 `getwarpass.php {uid, uuid, fromkoc}`(lang 없음) → `code` 0일 때만 씀. `reward[]`는 칸(tier)마다 `free`·`adv`·`sup`
    트랙 `{status, unlock, goods}`. 칸 클래스: 0 잠김, **1 받을 수 있음**, 2 받음. 하루에 무료 칸 하나가 열린다("00:00 Doomsday Time").
  - 수령 `sendwarpass.php {day, tier, uid, uuid, fromkoc, lang}` → `code` 0. 무료 칸은 status 1일 때만 `tier "free"`,
    `day` = 칸 **위치**(1부터, 페이지가 `reward[day-1]`을 그린다). Claim All은 `{day: 0, tier: "all"}`, `adv`·`sup`은 유료 트랙.
    구매는 다른 버튼(결제 페이지)이고 이 호출이 아니다.
- 하는 일: **Also claim을 켠 글로벌 상점 캐릭터만** 실행 읽기에 `getwarpass`가 붙는다(출석 읽기 뒤, seq 6 — seq 7이 여전히 마지막
  읽기). 그 답에서 무료 칸 중 status 1인 것마다 `sendwarpass {day, tier:"free"}`(seq 8), 뒤에 `getwarpass` 다시 읽기(seq 9).
  `day` 값이 자기 위치와 다른 항목은 건너뛴다. `internal.site_daily_claim_body`가 day 1–99와 `"free"`만 받는다 — `"all"`·유료 트랙·day 0은
  보낼 수 없다. 0375의 읽기 셋(임무·출석·멤버 센터)은 이제 0375 수령이 있을 때만.
- VN 상점: 같은 날 VN 번들도 `getwarpass`/`sendwarpass`를 선언하지만 쓰는 페이지가 없다 → 읽지 않는다. 페이지가 생기면 enqueue의
  `k.store = 'global'` 조건을 푼다.
- 계정 페이지 「Store daily rewards」 문구에 "Value Pass 무료 보상"을 더했다(8개 언어, 이름은 상점 자체 번역: 특가 패스, Wert-Pass …).
- 주인 몫: `db push`(0396). 수집기 재시작 없음(Python 변경 없음). 다음 02:10 UTC 정기 실행부터, 바로 보려면 `select internal.site_daily_run_now();`.
- 확인(실행 3–4분 뒤):
  `select game_uid::text, seq, endpoint, params::text, http_status, answer->>'code' code, left(coalesce(answer::text, answer_text), 300) from internal.site_daily_steps where endpoint in ('getwarpass.php', 'sendwarpass.php') and run_at > now() - interval '1 day' order by step_id;`
  보는 것: ① seq 6 `getwarpass`가 200에 JSON, `code` 0, `reward[].free.status` ② 1이던 칸마다 `sendwarpass`가 `code` 0
  ③ seq 9 `getwarpass`에서 그 칸들이 2. 그날 손으로 먼저 받았으면 수령은 없다(정상).
- **확인 못 한 것**: 실제 `getwarpass` 답(번들만 읽음), 같은 칸을 두 번 보낼 때의 답(0376에서 다른 수령은 HTTP 200·JSON 아님 → failed로 셈).

파일: `supabase/migrations/20260728000396_site_daily_value_pass.sql`, `supabase/tests/396_site_daily_value_pass_test.sql`(375·376의 읽기 수도),
`apps/dashboard/src/features/account/SiteDailySetting.tsx`와 `catalogs/*.ts`.

## 0405: 새 키 하나가 거절돼도, 다른 키가 방금 받아졌으면 Sender를 끄지 않는다

(**0406이 이 규칙을 대체했다.** 아래는 기록으로 남긴다.)

2026-12-18 16:57Z에 Sender가 "10006 … for a key saved less than a day ago"로 스스로 꺼졌다. 원인은 Gift Center가 아니라
**키 하나**였다: 579 서버 멤버가 16:57:07에 키를 저장했고, 자동 Claim이 5초 뒤 FROST15를 보내 10006을 받았다. 7분 전
(16:49–16:50)에는 다른 캐릭터의 키가 `ok`와 E006을 받았으니 요청 모양은 멀쩡했다. 그 키는 다른 저장 키의 복사본도 아니었고
그 캐릭터의 첫 키였다 — 오타, 다른 계정의 키, 또는 모르는 지역 상점의 키로 보인다(붙여넣기 칸은 키가 그 캐릭터의 것인지
확인할 수 없다; QR은 상점이 캐릭터를 알려 준다). Sender는 약 31시간 꺼져 있었다.

- `gift_apply_answer('key_expired')`: 하루 안에 저장한 global 키가 10006이어도, **다른 캐릭터의 요청이 최근 30분 안에
  `done`(ok) 또는 `already`(E006)로 끝났으면** 그 키만의 문제로 본다 — 키에 만료 표시, 건은 큐로, Sender는 계속.
  건의 `last_error`는 "the Gift Center refused this new key while taking others: link it again". 만료 표시라서 0379 알림이
  멤버에게 다시 연결하라고 알린다.
- 30분 안에 받아진 다른 키가 없을 때만 예전처럼 끈다. `halted_reason`에 "and no other key was taken in the last 30 minutes"가 붙는다.
- 같은 캐릭터의 답은 세지 않는다(방금 키를 바꿨을 수 있다). E004/E005(`invalid`/`expired`)도 세지 않는다 — Gift Center가
  키를 코드보다 먼저 확인하는지 모른다.
- **그대로인 약점**: 하루 넘은 키의 10006은 예전부터 Sender를 끄지 않으므로, Gift Center가 정말 바뀌면 오래된 키들이 하나씩 전부
  만료 표시된다(알림도 그만큼). 다른 키들에 연속으로 10006이 나면 끄는 장치는 아직 없다.
- 꺼졌을 때 먼저 볼 것: 꺼지기 직전 다른 키의 답.
  `select coalesce(c.finished_at, c.started_at, c.created_at) at, c.game_uid, c.status, left(coalesce(c.last_error, c.result::text), 60) from public.gift_code_claims c where c.result is not null order by 1 desc limit 20;`
  (`started_at`만으로 거르지 않는다 — 큐로 되돌릴 때 지워지는 경로가 있다.) 다른 키가 `ok`/E006이면 키 문제다:
  그 키가 하루를 넘기면 Sender를 켜도 안전하다(다음 10006은 그 사람만 만료).
- 주인 몫: `db push`(0405). 수집기 재시작·대시보드 변경 없음.

파일: `supabase/migrations/20260728000405_gift_fresh_key_refusal_checks_other_keys.sql`
(테스트 `405_gift_fresh_key_refusal_test.sql`은 0406에서 지웠다 — 그 규칙이 더는 없다).

## 0406: 한 사람의 키 거절은 Sender를 끄지 않는다 — 다른 사람들에게 계속 보내서 판단한다

0405는 2026-12-20에도 모두의 코드를 몇 시간 붙잡았다. 같은 579 멤버가 키를 다시 저장했고(12-20 01:46Z) 그 키도 10006.
나머지 키는 전부 받아지고 있었다. 왜 반복됐나:

- 끌 때 그 키는 만료 표시를 안 하고 건도 큐에 그대로 둔다. 큐는 오래된 건부터 보내므로 **Turn on을 누를 때마다 같은 건이
  먼저 나가 다시 10006 → 다시 꺼짐**. 키가 하루가 될 때까지 반복.
- 0405의 "30분 안에 다른 키가 받아짐"은 보낼 게 없을 때 늘 비어 있다 — 새 멤버가 키를 연결하는 바로 그때.

이제:

- **10006은 키가 새것이든 오래됐든, global이든 VN이든 그 사람 몫이다.** 키에 만료 표시(0379 알림이 다시 연결하라고 알림),
  그 건은 큐로, 다른 사람들 건은 계속 나간다. 건의 `last_error`는 새 키면 "the Gift Center refused this new key: link it again",
  아니면 "key expired: link it again".
- 다른 사람들의 답이 판단한다. `internal.gift_runner.refused_game_uid`/`refused_at`에 마지막으로 거절된 사람을 기억한다.
  - 다른 사람 키가 받아짐(`ok`/E006) → Gift Center는 멀쩡하다. 기억을 지운다.
  - **다른 사람이 바로 이어서 거절**(사이에 받아진 키 없음, 1시간 안) → Gift Center가 바뀐 것으로 본다(2026-10-10처럼).
    Sender를 끈다. `halted_reason`: "… for two different players in a row, with no key taken between …". 두 번째 사람의
    키는 만료 표시하지 않고 건도 그대로 — Turn on 뒤 그 건이 먼저 나가는 게 곧 손으로 확인하는 한 번이다.
- 1시간: 할 일 없을 때 며칠 간격으로 들어온 엉뚱한 키 두 개를 Gift Center 변화로 읽지 않으려고. 진짜 변화라면 새 코드가
  모두에게 5초 간격으로 나가니 몇 초 안에 두 사람이 연달아 거절된다.
- Sender를 켜거나 끄면 기억이 사라진다(`set_gift_runner`만 `updated_at`을 쓴다). 그래서 Turn on은 깨끗하게 시작하고 같은 건에서
  다시 꺼지는 반복이 없다.
- E004/E005는 받아짐으로도 거절로도 세지 않는다(Gift Center가 키를 코드보다 먼저 확인하는지 모른다).
- 포기한 것: Gift Center가 정말 바뀌었으면, 끄기 전에 **첫 번째 사람**의 키는 이미 만료 표시되고 알림이 간다. 그 사람은 다시
  연결하면 된다. 0405의 약점(오래된 키가 하나씩 전부 만료)은 이제 두 번째에서 멈춘다.
- 꺼졌을 때 볼 것: `halted_reason`이 "two different players"면 두 사람 다 키 문제일 수도 있다. 위 0405의 쿼리로 직전 답을 보고,
  한 사람의 요청을 손으로 확인(아무 코드나 넣어 E004가 나오는지)한 뒤 Turn on.
- 주인 몫: `db push`(0405가 아직이면 0405와 0406이 함께 올라간다). 수집기 재시작·대시보드 변경 없음.

파일: `supabase/migrations/20260728000406_gift_one_refused_key_never_stops_the_sender.sql`,
`supabase/tests/406_gift_one_refused_key_test.sql`. 테스트 357·361의 마지막 단계는 0406 규칙에 맞게 고쳤다.

## 붙여 넣은 키는 저장 전에 상점에 확인한다 (2026-12-26, 마이그레이션 없음)

- QR로 연결한 키는 상점이 누구의 로그인인지 답한 뒤에만 저장됐지만, 붙여 넣은
  키는 그대로 저장됐다. 로그인 전에 복사한 링크도 저장되고, 첫 코드에서 10006으로
  거절된 뒤 "만료"로 보였다.
- 이제 내 계정의 붙여 넣기도 `getuser.php`에 먼저 묻는다(`pastedKey.ts`). 글로벌
  상점, VN 상점 순서로 묻고, 로그인된 캐릭터가 그 칸의 캐릭터일 때만 답한 상점
  이름과 함께 저장한다. 상점이 답하지 않으면 저장하지 않고 다시 해 보라고 한다.
- 저장한 지 하루 안에 거절된 키는 "만료"가 아니라 "거절"로 보인다(계정 페이지,
  위쪽 알림, 간부의 Gift codes). 0406이 새 키를 가르는 기준과 같다. Discord 알림
  문구는 그대로 "expired"다.
- 거절된 키를 가진 사람은 붙여 넣지 말고 **게임으로 연결**의 QR을 게임 안
  스캐너(설정 › 스캔)로 찍으면 된다.

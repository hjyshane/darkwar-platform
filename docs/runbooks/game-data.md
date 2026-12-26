# 런북: 게임 클라이언트 데이터로 이름 채우기

서버는 이벤트·아이템·영웅을 **번호로만** 보낸다. 이름은 클라이언트가 자기 데이터
테이블과 현지화 파일에서 찾는다. 그 파일을 읽으면 사람이 이름을 하나씩 입력할
필요가 없다. 지금은 이벤트 이름(`event_names`, 0208)을 채운다. 같은 파일에 아이템
(`goods`)·패키지(`gift`)·연구·영웅 테이블도 있어서 계산기와 가성비 리포트도 여기서
출발한다.

사용자 결정(2026-10-02): 본인 기기의 클라이언트 파일을 읽기 전용으로 쓴다.
파일은 **레포 밖**(`C:\DW_data\gamedata\`)에만 두고 커밋하지 않는다.

## 파일이 어디 있고 어떻게 생겼나

- 위치: BlueStacks 안 `/sdcard/Android/data/com.readygo.dark.gp/files/AssetBundles/`
- `datatable_config_luatxt_*.bundle` — 설정 테이블. 안에 든 건 **Lua 바이트코드**
  (`*.bytes`)이고 실행하면 `{data = {[id] = {값...}}, index = {컬럼 = {위치, 타입}}}`를
  돌려준다. 1.250.672(2026-11-17)부터 Lua 5.4 → **5.5**(번들 이름도 `luatxt_55_*`).
- `datatable_langslice_localization_dialog_0..5.bundle` — 16개 언어의 `키=문자열`
  텍스트. 한 언어가 여섯 조각으로 나뉘어 있다. English·Korean 둘 다 있다.
- 클라이언트가 걸어둔 장치(`dw_collector/gamedata/`가 처리):
  - 번들 맨 앞에 `UnityRaw` 8바이트가 붙어 있다. 떼면 평범한 UnityFS 번들이다.
  - 바이트코드 시그니처 `\x1bLua` 뒤에 한 바이트가 끼어 있다. 그 **다음 바이트(버전)**로
    형식을 가른다(`luatable.stock_bytecode`).
    - `\x03` + `T`(5.4, 1.250.672 전): 빼면 표준 Lua 5.4다.
    - `\xa8` + `U`(5.5): 빼는 것만으로는 안 된다. 아래 "Lua 5.5 datatable".
- `files/config.db`(146MB)는 설정이 아니라 채팅·유저 캐시다. 쓸모없다.
- `AssetBundles`에 있는 건 **패치로 내려받은** 번들뿐이다(테이블 이름 a~g 일부).
  **전체 테이블(463개)은 APK 옆 설치 팩** 안 `assets/AssetBundles/datatable_*.bundle`
  34개(약 36MB)에 있다. 건물·연구·개조차·펫 업그레이드 비용과 아이템 사전은 여기서 나온다.
  순서는 **기본 → 패치**(패치가 덮어씀).
- **설치 팩이 몇 개로 나뉘는지는 빌드마다 다르다.**

  | 빌드 | 팩 | 든 것 |
  |---|---|---|
  | ~1.250.672 | `split_install_time_pack.apk`(약 2GB) 하나 | 전부 |
  | 1.250.675~(2026-12-17) | `split_install_time_scripts.apk`(약 77MB) | datatable 34개 + Lua 스크립트 |
  | | `split_install_time_resources_1/2/3.apk`(약 1GB·1GB·210MB) | 그림 번들 153·783·315개, 타워 모델(1번) |

  업데이트 뒤에는 `pm path com.readygo.dark.gp`로 이름부터 본다. 옛 이름으로 `grep`하면 아무것도
  안 나오고 명령은 빈 목록으로 "성공"한다.

## Lua 5.5 datatable (1.250.672~)

표식 `0xa8`을 빼도 표준 5.5(`lupa.lua55`)가 `bad binary format (invalid constant)`로 거부한다.
덤프 구조(헤더·varint·상수·문자열·디버그 정보)는 표준 5.5 그대로이고, 다른 건 둘이다.

1. **정렬.** 5.5는 코드 벡터와 절대 줄 정보 앞을 **청크 첫 바이트부터 센** 4바이트 경계로 채운다.
   클라이언트는 표식까지 세서 채웠으므로 표식만 빼면 모든 패딩이 1바이트 어긋난다. 그래서
   `luatable._Rewriter`가 필드 단위로 다시 쓰며 패딩을 출력 기준으로 새로 계산한다.
2. **opcode 재번호.** 명령어 하위 7비트(128값) 중 0..84가 표준 85개 opcode의 순열이고, 85..127은
   그 별칭이다(한 테이블 안에서 SETFIELD가 44와 109로 섞여 나온다). 1.250.672의 청크 3,378개에
   서로 다른 번호 116개가 쓰였다. `CLIENT_OPCODES[0xa8]`가 datatable에 필요한 16개만 옮긴다
   (그 빌드의 datatable 479개가 쓰는 12개 + 불리언·nil·초대형 테이블용 LOADFALSE·LOADTRUE·LOADNIL·
   LOADKX). **나머지 번호가 나오면 실행하지 않고 거부한다** — Lua는 바이트코드를 검증하지 않는다.

번호표는 클라이언트의 `libxlua.so`(x86_64, `split_config.x86_64.apk`의 `lib/x86_64/`)를 **정적 분석만**
해서 읽었다(실행·루팅·후킹 없음). 심볼은 동적 심볼뿐이다.

- `luaV_execute`의 디스패치 표: `.data.rel.ro`의 `R_X86_64_RELATIVE` 128개 연속(0x1bbe80), 대상
  주소는 서로 다른 85개 = 5.5의 opcode 수. 핸들러 주소 순서는 소스 순서가 아니다(컴파일러가 재배치).
- 핸들러 끝의 다음 명령 가져오기는 128바이트 표(.rodata 0x40250)를 한 번 거친다: 0..84는 그대로,
  85..127은 대표 번호. 128칸 전부 직접 디스패치와 같은 핸들러를 고른다.
- 로더(`luaU_undump`)는 표준과 같고 번호를 바꾸지 않는다. 오프셋 카운터가 표식을 센다(주 함수 앞에서 0x2a).
- 각 핸들러의 기계어로 판정했다(레지스터 `r11` = base, `[rbp-0x90]` = 상수 배열, `r14d` = 명령어):

| opcode | 클라이언트 번호 | 핸들러가 하는 일 |
|---|---|---|
| MOVE | 70, 85, 86, 87, 120 | `R[A] := R[B]`(값 8바이트 + 태그) |
| LOADI | 81, 90 | `Bx − 0xffff`를 정수로, 태그 3 |
| LOADF | 59, 91 | 같은 값을 `cvtsi2sd`로 실수로, 태그 0x13 |
| LOADK | 1, 88, 89, 121 | `K[Bx]` 복사 |
| LOADKX | 35 | 다음 명령의 Ax로 `K[Ax]`, pc + 1 |
| LOADFALSE | 16, 92 | 태그 1만 쓴다(77은 같은 일 + pc + 1이라 LFALSESKIP) |
| LOADTRUE | 27, 93 | 태그 0x11 |
| LOADNIL | 75, 94, 95, 126 | B + 1칸에 태그 0 |
| SETTABLE | 4, 106, 107, 124 | 키 = 레지스터 `R[B]`(정수면 배열 빠른 경로) |
| SETI | 32, 108 | 키 = B 바이트 자체 |
| SETFIELD | 44, 109 | 키 = `K[B]`(짧은 문자열 경로) |
| NEWTABLE | 25 | 테이블을 만들어 태그 0x45, 크기는 vB·vC(+EXTRAARG) |
| SETLIST | 63 | vB개를 vC 다음부터, 모자라면 배열을 늘림 |
| RETURN | 78 | 업밸류 닫기, 호출 후처리 |
| VARARGPREP | 34 | 가변 인자 정리 함수 호출 뒤 base 갱신 |
| EXTRAARG | 45 | 아무것도 안 하고 다음 명령 |

lupa 2.8의 `lua55`는 lua.org 5.5.0과 번호가 같다(MOVE 0 … VARARGPREP 83, EXTRAARG 84 — 컴파일해서 확인).

**다시 읽어야 할 때:** `decode`가 `marker 0x..`(표식이 바뀜) 또는 `opcode N is not one a datatable uses`
(번호가 바뀌었거나 테이블이 새 opcode를 씀)로 실패하면, 추측해서 번호를 넣지 말고 새 `libxlua.so`에서
다시 읽는다. 도구와 순서는 저장소 밖 `C:\DW_data\lua55\README.md`.

## 절차

1. 번들을 복사한다(약 21MB, 읽기만 한다).

   ```powershell
   $adb = "C:\Program Files\BlueStacks_nxt\HD-Adb.exe"
   & $adb devices
   & $adb -s emulator-5554 pull /sdcard/Android/data/com.readygo.dark.gp/files/AssetBundles/. C:\DW_data\gamedata\bundles
   ```

   기기 이름이 다르면 `devices`에 나온 것을 쓴다.

2. 확인만(쓰지 않음):

   ```powershell
   cd C:\darkwar-platform\services\collector
   uv sync --extra gamedata
   uv run dw-collector game-names --bundles C:/DW_data/gamedata/base --dry-run
   ```

   `1477 named events in the client's tables (English)` 같은 줄과 목록이 나온다.
   `--bundles`는 **폴더 하나**다. 1.250.672부터는 **기본 팩 폴더(`base`)**를 준다 — 패치
   폴더에는 `activity_panel`도 현지화 조각 대부분도 없어 `no datatable 'activity_panel'`로
   실패한다(2026-11-18: 기본 팩만 = 기본 + 패치, 1,477개 이름이 하나도 다르지 않았다).

3. 올리기(`.env`의 `SUPABASE_URL`·`SUPABASE_SECRET_KEY` 사용):

   ```powershell
   uv run dw-collector game-names --bundles C:/DW_data/gamedata/base
   ```

   `written=N unchanged=M kept-officer-names=K`. 임원이 직접 입력한 이름
   (`updated_by`가 있는 행)은 **절대 덮어쓰지 않는다.** 이 도구가 쓴 행(`updated_by`
   null, `note`에 출처 표기)은 게임이 이름을 바꾸면 다음 실행에서 갱신된다.
   `event_names`는 1,000행을 넘었다(1,443). 한 번에 읽던 옛 코드는 1,000행만 받아 나머지를
   "새 행"으로 다시 썼고, 거기 섞인 임원 이름은 덮어썼을 것이다 — 이제 페이지로 다 읽는다
   (`upload.fetch_all`). 2026-11-18 실행: `written=34 unchanged=1438 kept-officer-names=5`.

   **설명·규칙도 같이 올린다(0338, 2026-11-19).** 같은 `activity_panel` 행의 `desc_info`
   (제목 아래 한 줄)와 `story`(규칙 화면)를 현지화해 `event_names.summary`·`rules`에 일반
   텍스트로 쓴다(`<color>`·`<b>` 제거, 글자 그대로의 `\n`은 줄바꿈). 달력에서 이벤트를 누르면
   나오는 카드가 이걸 읽는다. 1,477개 중 설명 1,277개·규칙 861개. 임원이 이름을 바꾼 행도
   이 두 칸은 갱신한다(사람이 입력하는 칸이 아니다). **0338이 적용되기 전에 실행하면 없는
   컬럼을 읽다가 실패한다** — `db push` 다음에 돌린다.

   클라이언트 표에 **행 자체가 없는 번호**는 이름도 설명도 못 채운다(2026-11-19의 40401:
   서버는 11-16~11-23 일주일짜리로 보내는데 `activity_panel` 1,501행에 없다). 달력은 이런
   번호를 그리지 않고 아래 "Unidentified"에 따로 모은다.

4. 기본 팩에서 전체 테이블 꺼내기(팩을 통째로 받지 않는다). 기기의 `unzip -p`는
   파일 끝에 `unzip: invalid zip magic 00000000\n`(34바이트)을 붙여 내보내므로 잘라낸다.
   테이블이 든 팩은 1.250.675부터 `split_install_time_scripts.apk`, 그 전에는
   `split_install_time_pack.apk`다(위 표) — `grep`이 둘 다 잡는다. `P`가 비어 있으면 멈춘다.
   폴더는 버전별로 새로 만든다(2026-12-18: `C:/DW_data/gamedata/base_1.250.675`).

   ```bash
   export MSYS_NO_PATHCONV=1   # Git Bash가 /data/app/... 를 Windows 경로로 바꾸지 않게
   A="C:/Program Files/BlueStacks_nxt/HD-Adb.exe"
   P=$("$A" -s emulator-5554 shell pm path com.readygo.dark.gp | grep -E 'install_time_(pack|scripts)' | cut -d: -f2 | tr -d '\r')
   echo "pack: ${P:?no datatable pack in pm path}"
   mkdir -p C:/DW_data/gamedata/base && cd C:/DW_data/gamedata/base
   for e in $("$A" -s emulator-5554 shell "unzip -l '$P'" | awk '{print $4}' | grep -E '^assets/AssetBundles/datatable_.*\.bundle$' | tr -d '\r'); do
     "$A" -s emulator-5554 exec-out "unzip -p '$P' '$e'" > "$(basename $e)"
   done
   python -c "import glob;t=b'unzip: invalid zip magic 00000000\n';[open(f,'wb').write(d[:-len(t)]) for f in glob.glob('*.bundle') for d in [open(f,'rb').read()] if d.endswith(t)]"
   ```

   크기가 `unzip -l` 목록과 정확히 같아야 한다.

5. 아이템·자원 이름과 업그레이드 비용 올리기(0209):

   ```powershell
   uv run dw-collector game-catalog --bundles C:/DW_data/gamedata/base --bundles C:/DW_data/gamedata/bundles
   ```

   `items=1869 resources=24 steps=16106 {building, research, vehicle_part, pet}`
   (1.250.672, 2026-11-18: `items=1901 resources=24 steps=18444`, 종류 10개, `chip` 200).
   게임 데이터라 덮어쓴다(사람이 고칠 칸이 없다). 영웅 이름도 채운다(`aps_new_heroes`) —
   관리자가 입력한 이름은 그대로 두고 빈 칸과 처음 보는 영웅만 채운다(2026-10-03 대조:
   입력된 31명 전원 게임 이름과 일치). 영웅 장비 비용은 아직 없다 — 승급은 Power Core
   (`ds_equip_promote`)로 확인됐지만 레벨업 재료(`ds_equip_upgrade.stone_upgrade_cost`)가
   어떤 아이템인지 테이블에 없다.

   **개조차 칩(0311, 2026-11-08):** `car_microchip_promote`에서 `kind='chip'`을 쓴다.
   subject는 등급 번호(4 보라, 5 주황 — 초록 2·파랑 3은 한 행뿐이고 비용이 없어 강화 불가),
   level은 별 × 10 + 칸(`rank` = 별 0~10, `grade` = 칸 0~9), name은 게임이 그리는 그대로
   `"0★ 5/10"`. 비용은 아이템이 아니라 **`counter`** 타입이다: `cost_goods`(별 강화 EXP) →
   `{"type":"counter","id":"chip_exp"}`, `cost_self`(같은 칩 중복) →
   `{"type":"counter","id":"chip_duplicate:<등급>"}`. 한 행은 둘 중 하나만 든다(각 별의
   9번째 칸과 중간 몇 칸이 중복 소모; 등급당 중복 500개). 꼭대기 행(10★ 0/10)은 비용이
   없어 스텝이 아니다. 전투력은 칩마다 다르고 등급별이 아니어서(`car_microchip_attribute`)
   null로 둔다. EXP 카드는 `goods.type = 224`, `para1`이 EXP(300017=500, 300005=10,000,
   300006=30,000, 300030=60,000)이고 `game_items.counter_value`에 `{"id":"chip_exp",
   "amount":60000}`로 들어간다 — 대시보드가 "129M EXP = 2,152 × Big EXP card"를 상수 아닌
   데이터로 계산하기 위해서다. 출력에 `exp-cards=4`가 나온다.

   **시즌 건물(0311):** 새 kind가 아니다. `building` 테이블의 `building_season` 열을
   `game_upgrade_steps.game_season`에 쓴다. 이 번호는 **게임의 시즌 테마 번호**이고 우리
   `seasons.season_id`가 아니다(3 = Altar/Obelisk/Statue = 우리 시즌 2, 4 = Smart
   Greenhouse~Defensive Base = 우리 시즌 3, 6 = Mineral Factory~Guardian Gem, 그 외 2·8·10).
   대응은 `apps/dashboard/src/features/calculator/seasons.ts`. **0309를 푸시한 뒤 이 명령을 한
   번 다시 돌려야** `game_season`·`counter_value`·칩 스텝이 채워진다(돌리기 전에는 모두 null).
   확인: `select kind, count(*) from game_upgrade_steps where kind='chip' group by 1` → 200,
   `select count(distinct subject_id) from game_upgrade_steps where game_season is not null` → 64.
   **정정(2026-11-09):** `building_season`은 각 시즌 건물의 **레벨 0 행에만** 있다(868000 = '6',
   868001~868030 = ''). 0311의 첫 임포터는 도달 레벨 행에서 읽어 모든 스텝이 null이었다 — 위
   확인 쿼리가 0을 돌려주면 그 버전으로 돌린 것이다. 고친 임포터(종류별로 한 번 찾아 모든 스텝에
   씀)로 `game-catalog`를 **다시 한 번** 돌리면 64가 된다.

6. 아이템 가치(루비)와 팩 이름 올리기(0215). **팩이 먼저 동기화돼 있어야 한다** —
   `exchange.info`가 잡힌 뒤(상점·팩 화면을 한 번 열면 온다), 수집기가 `shop_pack_snapshots`로 올린 다음:

   ```powershell
   uv run --no-sync --with "UnityPy>=1.25" --with "lupa>=2.8" dw-collector game-values --bundles C:/DW_data/gamedata/base --bundles C:/DW_data/gamedata/bundles
   ```

   세 출처, 위가 이긴다:
   - **officer** — 대시보드에서 임원·관리자가 고친 값. 이 명령은 절대 덮어쓰지 않는다.
   - **game** — `goods.price`. 루비 상점(상점 타입 1) 정가와 모든 품목에서 같다(2026-10-03 대조).
     **VIP 포인트는 0**(사용자 결정 2026-10-03: 보너스지 가치가 아니다).
   - **estimated** — 루비 상점에 없는 품목(Power Core, Precision Part, Design Blueprint …)은
     팩들의 게임 주장 가치(`percent`)에서 역산한다. game 가격 품목은 고정하고, 남은 품목만
     비음수 최소제곱으로 푼다(VIP 포인트는 여기선 게임 가격으로 — 게임 주장에 포함돼 있으니까).
     오차 중앙값 4%, 팩 2개 미만에 나온 품목은 추정하지 않는다. 그래서 '추정'으로 표시하고 임원이 고친다.

   1 루비 = $0.0099 (루비만 든 팩이 전부 $0.99당 100).

## 아이콘 (영웅·무기·장비·아이템 그림)

그림은 패치 번들이 아니라 Play 스토어가 APK 옆에 까는 설치 팩에 있다. 1.250.672까지는
`split_install_time_pack.apk` 하나(약 2 GB, 번들 4,288개 중 그림 번들 약 1,169개), **1.250.675부터는
`split_install_time_resources_1/2/3.apk` 셋에 나뉘어**(그림 번들 153·783·315개) 있다(위 표).

1. 경로 확인 — 설치마다 디렉터리 이름이 바뀐다:
   `HD-Adb.exe -s <endpoint> shell pm path com.readygo.dark.gp`
2. 복사 — **PowerShell에서** 한다(Git Bash라면 `MSYS_NO_PATHCONV=1`). Git Bash는 `/data/app/...`를
   Windows 경로로 바꿔 버려서 "성공"하고도 파일이 없다(2026-10-05). `install_time`이 든 split을
   **전부** 버전별 폴더로 받는다:
   `HD-Adb.exe -s <endpoint> pull "<pm path가 준 경로>/split_install_time_resources_1.apk" C:/DW_data/gamedata/apk/1.250.675/`
   (`_2`·`_3`·`split_install_time_scripts.apk`도 같은 식으로)
3. 올리기 — `--pack`은 **split마다 한 번씩** 준다. 하나만 주면 그 split에 든 만큼만 그리고 성공한다:
   ```
   uv run --no-sync --with "UnityPy>=1.25" --with "lupa>=2.8" dw-collector game-icons --bundles <base> --bundles <patch> `
     --pack C:/DW_data/gamedata/apk/1.250.675/split_install_time_resources_1.apk `
     --pack C:/DW_data/gamedata/apk/1.250.675/split_install_time_resources_2.apk `
     --pack C:/DW_data/gamedata/apk/1.250.675/split_install_time_resources_3.apk
   ```
   명령은 팩마다 `<이름>: N image bundles`를 먼저 찍는다 — 0이 있거나 줄이 모자라면 split을 빠뜨린
   것이다. `game-trucks`도 같은 `--pack`들을 받는다. `game-towers`는 `building.bytes`를 scripts
   split에서, 모델을 resources_1에서 읽으므로 **넷 다** 준다(모델 번들이 어느 팩에도 없으면 팩 이름을
   대며 종료 코드 2로 멈춘다).
   **기지 스킨**(지도의 스킨 그림과 이름, 0428)은 따로, 10초쯤 걸린다. 테이블·이름은 scripts, 그림은
   resources_3에 있으니(1.250.675) **넷 다** 준다. 게임에 새 스킨이 나오면 다시 돌린다 — 그때까지 그
   기지는 타워로 보인다. 2026-12-24 `--dry-run`: `skins=34 drawn=34`.
   ```
   uv run --no-sync --with "UnityPy>=1.25" --with "lupa>=2.8" dw-collector game-skins `
     --pack C:/DW_data/gamedata/apk/1.250.675/split_install_time_resources_1.apk `
     --pack C:/DW_data/gamedata/apk/1.250.675/split_install_time_resources_2.apk `
     --pack C:/DW_data/gamedata/apk/1.250.675/split_install_time_resources_3.apk `
     --pack C:/DW_data/gamedata/apk/1.250.675/split_install_time_scripts.apk
   ```
   (`--extra gamedata`는 쓰지 않는다: 수집기 환경을 다시 설치하려다 실행 중인 `dw-collector.exe`에
   막혀 os error 32로 실패한다. Pillow는 UnityPy에 딸려 온다. `game-towers`는 numpy도 `--with`로.)
   먼저 `--dry-run`으로 개수를 본다(첫 배치: 102개, 259 KB — 무기 18/18, 장비 60/60, 영웅 40/47,
   업그레이드에 드는 아이템 28/32).
   2026-11-18(1.250.672): 팩은 `C:/DW_data/apk/1.250.672/split_install_time_pack.apk`(버전별 폴더;
   `C:/DW_data/gamedata/apk/`는 없어졌다). `icons=1005 (2933 KB) refs drawn {exclusive 18/18, gear 60/60,
   hero 40/47, item 1400/1899, pet 9/9, resource 11/16, ui 4/4}`. 실제 실행은 2 GB 팩을 읽느라 **10분 넘게**
   걸린다(백그라운드로 돌린다). 덮어쓰기만 하므로 `game-towers`·`game-trucks`가 넣은 그림은 남는다.

그림은 게임 회사 것이라 **공개 URL로 내보내지 않는다**. `game_icons`(base64 WebP, 긴 변 96px)와
`game_icon_refs`(무엇이 어느 그림인지)는 멤버만 읽고(0232), 대시보드는 로그인한 세션으로 받아 간다.
dev 픽스처에는 진짜 그림 대신 색 원을 쓴다.

### 아이콘이 없는 상점 아이템 25개 (2026-10-08)

Shop value에서 그림이 빈 25개는 `goods.icon`이 가리키는 그림이 **설치된 asset pack에 없다**.
번들 3,440개(mesh/music/animation/spine/zombie/scenes/dub 제외)를 Sprite·Texture2D 이름으로 전부
훑었고, 로컬 `base`·`bundles`(패치)에도 그림이 없다. 같은 이름의 변형(대소문자·밑줄)도 없다.

| 아이템 id | `goods.icon` |
|---|---|
| 200001, 200004, 200006, 200008 | `item000`, `item005`, `item014`, `item004` |
| 200016, 200017, 200020 | `item200016`, `item200017`, `item200020` |
| 200018 | `item_jail_2` |
| 200100, 200101 | `item201` |
| 200300, 200302, 200304-200306 | `item400` |
| 200414, 200415 / 200416, 200417 | `item501` / `item502` |
| 200424, 200425 / 200426 | `item506` / `item514` |
| 222010 | `item401` |
| 222101, 222102 | `icon_microradar=png`, `icon_transmissionrod=png` |

이름을 추측해 다른 그림을 붙이지 않는다.

**2026-10-08에 기기에서 남은 후보를 모두 확인했고, 그림은 어디에도 없다.**

- `base.apk`(20 MB)·`split_config.x86_64.apk`(42 MB): 위 이름이 파일로도, Unity Sprite·Texture2D로도 없다.
  `base.apk`는 코드(`classes*.dex`, il2cpp 메타데이터)와 빌트인 리소스뿐이다.
- 기기 `AssetBundles/`(27개, 38 MB): 데이터 테이블·Lua·현지화 번들뿐이고 그림이 없다(패치 번들에는 그림이
  없다는 앞선 결론 그대로).
- `LocalImages/`는 해시 이름의 jpg(배너·포스터 계열)이고 `LocalChatImg/`는 채팅 그림이다. 아이템 그림이 아니다.
- `obb/`는 비어 있다.

그래서 남은 가능성은 둘이다: 이 아이템들은 게임에서도 그림 없이(또는 서버가 내려주는 그림으로) 그려지거나,
`goods.icon`이 아닌 다른 칸이 실제 그림을 가리킨다. 후자는 클라이언트의 `goods` 읽는 Lua(`lua_scripts_ui_*`)에서
아이템 아이콘을 고르는 코드를 따라가야 알 수 있다 — 그 전까지 이 25개는 빈 칸으로 둔다.
`icon_*=png`는 값에 `=png`가 붙은 표 오타일 수 있으니 `icon_microradar`로도 찾는다(위 두 APK에는 둘 다 없었다).

## 이벤트 가이드: 무엇이 점수를 주는가 (0248, 0310)

이벤트의 테마별 점수 항목은 서버가 주는 테마 목록(`hero.event.info.get`, `get.hero.event.calendar`)과
클라이언트의 `score` 테이블(항목 이름과 기본 점수)을 합쳐 만든다. 멤버 개인의 점수는 읽지 않는다 — 버프
때문에 사람마다 다르다.

**범위는 "저널에 `hero.event.info.get`이 설명한 모든 activity"다** (0309부터; 전에는 100004·70005 둘로
고정). 수집 계정이 연 이벤트만 그 패킷이 오므로, 가이드에 없는 이벤트는 게임에서 그 이벤트 창을 한 번
열어 주면 다음 실행에 잡힌다. 달력 패킷에는 activity id가 없어서, 달력의 각 테마는 그 테마를 가진 activity에
붙인다. `score` 필드가 id 목록이 아니라 문턱값 하나인 캡처(100003의 일부)는 점수 항목이 없는 것으로
읽히고, 그런 activity만 있으면 가이드도 만들지 않는다(`scoreless`).

`uv run --no-sync --with "UnityPy>=1.25" --with "lupa>=2.8" dw-collector game-event-guide --bundles C:/DW_data/gamedata/base --bundles C:/DW_data/gamedata/bundles --journal C:/DW_data/live.db --dry-run`

먼저 `--dry-run`으로 한 줄을 본다. 2026-11-08:
`activities=3 themes=18 scores=158 calendar=42 guides=3 sections=18 scoreless=[] unnamed=[]`.

**테마 수는 저널이 가진 기간만큼이다.** 2026-11-18(1.250.672)에는 `live.db`에 그날 캡처만 있어서
(`hero.event.info.get` 81건, 달력 15건) `themes=9 scores=73 sections=9`였다. `client` 섹션은 매번
지우고 다시 쓰므로, 저널이 짧을 때 돌리면 전에 있던 테마 섹션이 빠진다 — 먼저 프로덕션의 섹션 수와
저널 기간(`select min(captured_at), max(captured_at) from raw_observations where source_command =
'hero.event.info.get'`)을 본다. 그날은 프로덕션에 가이드가 하나도 없어서 잃을 게 없었다(처음 씀:
가이드 3, 섹션 9). 듀얼의 다른 요일은 그 요일 캡처가 쌓인 뒤 다시 돌리면 채워진다. 가이드 제목
"Merry Xmas"(70005)·"Mech Vault"(100004)·"Key Search"(100003)는 클라이언트 `activity_panel`의 이름이다
(5.4 시절 10-03 `game-names`와 같다) — 임원이 가이드 편집기에서 고친다.

- `guides`·`sections`: 점수 항목이 하나라도 있는 activity마다 `event_guides` 한 줄(슬러그 `activity-<id>`,
  제목은 클라이언트의 이벤트 이름, **비공개**), 테마마다 `event_guide_sections`에 `source=client`인
  `point_table` 섹션 한 개(Duel은 `day`가 요일, Survival Preparedness는 슬롯을 돌기 때문에 `day`가 null).
- 가이드 줄은 **없을 때만 만들고 절대 덮어쓰지 않는다** — 임원이 바꾼 제목·슬러그·공개 여부는 남는다.
  `client` 섹션은 매 실행마다 지우고 다시 쓴다. `source=officer` 섹션과 점수 id→아이템 매핑
  (`game_event_score_items`)은 건드리지 않는다.
- `scoreless=[...]`: 봤지만 점수 항목이 없는 activity. 가져올 게 없다.
- `unnamed=[...]`: 클라이언트 테이블에 이름이 없는 activity. 제목이 `Activity <id>`로 들어가니 먼저
  `game-names`를 돌리거나, 임원이 가이드 편집기에서 제목을 고친다.

게임 업데이트 뒤나 테마가 이상해 보일 때 다시 돌린다. Duel은 그 주의 차례가 와야 요일 테마가 오므로, 아직
안 온 요일은 가이드에 "Not seen yet"으로 나온다. 화면은 `#/event-guide`(Events 탭). 시각은 전부 서버
시간(UTC-2)이고, 슬롯 1은 서버 00:00에 시작하는 4시간 칸이다.

## 연구 선행 조건 (0243)

`game-catalog`는 연구 단계마다 선행 조건도 `game_upgrade_steps.requires`에 쓴다.
`aps_science.building_condition`(연구소 같은 건물 레벨, 건물 id = 종류+레벨)과
`science_condition`(먼저 끝내야 하는 연구, `aps_science`의 행 id). 연구 쪽 조건에는
`"kind": "research"`가 붙고, kind가 없으면 건물이다. **0243 마이그레이션을 푸시한 뒤 이 명령을 한 번 다시
돌려야** 플래너가 선행 연구를 계산에 넣는다(돌리기 전에는 연구 단계에 조건이 없어 예전과 같다).
확인: `select count(*) from game_upgrade_steps where kind='research' and jsonb_array_length(requires) > 0`
가 4,000 대(2026-10 기준 4,349)면 된다.

## 전체 테이블 브라우저 — Settings › Shared › Game data tables (0343, `game-dump`)

위의 명령들은 테이블 하나를 골라 화면 모양으로 깎아 올린다. 무엇을 승격할지 고르려면 먼저
원본 테이블을 읽어야 했고, 그건 번들이 있는 PC의 Python 세션이었다. `game-dump`는 **473개
테이블 전부**를 그대로 올리고, 관리자가 대시보드에서 읽는다(`#/admin/catalogue/game-data`).

```
uv run --no-sync --with "UnityPy>=1.25" --with "lupa>=2.8" dw-collector game-dump --bundles C:/DW_data/gamedata/base --bundles C:/DW_data/gamedata/bundles --dry-run
uv run --no-sync --with "UnityPy>=1.25" --with "lupa>=2.8" dw-collector game-dump --bundles C:/DW_data/gamedata/base --bundles C:/DW_data/gamedata/bundles
```

- 주 PC 체크아웃의 `.venv`에는 `gamedata` 엑스트라가 없고, 맨 `uv run`은 재동기화로 상시
  작업을 죽인 적이 있다(traps.md) — 그래서 `--no-sync --with` 둘. 11-21에 맨 `uv run`으로
  `ModuleNotFoundError: UnityPy`가 났다.
- `--dry-run`은 세고 쓰지 않는다. `--out DIR`을 주면 같은 모양을 JSON 파일로도 남긴다
  (2026-11-20 실측: 473 테이블, 214,147행, JSON 131.7 MB, 텍스트 열이 있는 테이블 210,
  실패 0). `--only 표이름`(반복 가능)으로 몇 개만 올릴 수 있다.
- 올리는 곳: `game_datatables`(테이블당 한 행: 열 목록, 텍스트 열, 조각 수),
  `game_datatable_rows`(1,000행 jsonb 조각), `game_datatable_strings`(그 테이블이 쓰는
  현지화 문자열, en·ko), `game_datatable_names`(이름이 있는 행마다 한 줄 — "이 이름이 어느
  표에 있나" 검색용). 서비스 키로 **전부 지우고 다시 쓴다**(없어진 표는 떨어진다). RLS는
  관리자 읽기 전용(pgTAP 343).
- 클라이언트 버전은 마지막 `--bundles` 폴더의 `datatable.version`에서 읽는다(없으면 `unknown`,
  `--client-version`으로 지정).
- **추정 둘**, 화면에 표시된다. ① 텍스트 열: 비어 있지 않은 값의 80% 이상이 영어 사전의 키인 열
  (`id`·`*_id`는 제외). 그 열은 고른 언어로 그려지고 키는 포인터 아래(행 서랍에는 키·영어·한국어가
  같이). 틀린 추정은 숫자가 문장으로 보이는 게 아니라 문장이 숫자로 보이는 쪽이라 눈에 띈다.
  ② `skill_id`·`good_id`처럼 **이름이 다른 표를 가리키는 열은 링크**(`lib/gameTables.ts`
  `refTarget`: 이름 그대로, 복수형, 별칭 good/item→goods·activity→activity_panel·
  science→aps_science·build→building·monster→aps_monster). 틀린 링크는 "No row N"에 떨어진다.
- 다시 돌릴 때: 클라이언트 업데이트 뒤(`game-catalog`와 같은 때). 몇 분 걸린다(테이블당 요청
  3~14개). 주 PC의 `C:\darkwar-platform` 체크아웃이 이 명령을 가진 커밋이어야 한다.

## 라그나로크 시즌 지도 — Capture plan 페이지 (`season-map`)

`worldcity` 표에서 `seasonPlayType` 6이고 `is_delete`가 1이 아닌 거점 459곳과, `trade_post` 표의
`group` 4인 Merchant Guild 28곳을 읽어 `apps/dashboard/src/features/capturePlan/ragnarokSites.json`
하나로 쓴다. 개방일은 클라이언트가 0부터 세므로 1을 더하고, 진영은 3–10을 1–8로 옮긴다(0은
없음). **아무것도 올리지 않는다** — 파일을 커밋한다. `services/collector`에서 만들고, 저장소
루트에서 정렬한다:

```
uv run --no-sync --with "UnityPy>=1.25" --with "lupa>=2.8" dw-collector season-map --bundles C:/DW_data/gamedata/base --bundles C:/DW_data/gamedata/bundles --out ../../apps/dashboard/src/features/capturePlan/ragnarokSites.json
pnpm exec biome format --write apps/dashboard/src/features/capturePlan/ragnarokSites.json
```

- `sites=459 guilds=28 version=…`가 나온다. 클라이언트 버전은 `game-dump`처럼 마지막
  `--bundles` 폴더의 `datatable.version`에서 읽는다.
- **커밋 전에 diff를 본다.** `sites.test.ts`가 종류·레벨별 거점 수, 지역 17개, 개방일,
  진영 1의 시작 거점을 못 박아 두었다. 클라이언트 업데이트로 테스트가 실패하면 숫자를 맞추기
  전에 무엇이 바뀌었는지 먼저 확인한다.

## 언제 다시 돌리나

게임 업데이트 뒤. `AssetBundles/*.version` 파일이 바뀌었으면 1~3을 다시 한다.
새 이벤트는 캘린더에 번호로 먼저 나타나고, 이걸 돌리면 이름이 붙는다.

## 하지 말 것

- 번들·추출물을 레포에 넣기. 게임 회사의 자산이다.
- `--extra gamedata`를 수집기 상시 실행 환경의 필수 의존성으로 만들기. 이 명령만 쓴다.

### 팩의 선택지 — `exchange.info`에 없는 것 (2026-10-11, 0278)

서버는 일부 팩의 "고르는 보상"을 보내지 않는다. 클라이언트 테이블에만 있다.

| 팩 | 테이블 | 연결 |
|---|---|---|
| Pioneer / Commander / Overlord / Integrated Daily Sale Package | `custom_dailypackage` (영웅 조각 하나를 2·3·5·10개) | `item` 열의 세 번째 값 = 팩 id |
| Value / Elite Custom Weekly Pass | `custom_weekly_card` (`slotnum`개를 `selectable_reward`에서) | `name` = 팩의 name key |

`dw-collector game-catalog`가 `game_pack_picks`로 올린다(`pack-picks=` 숫자가 출력에 나온다).
영웅 조각은 영웅만 다르고 값이 같아 뷰가 한 줄로 접는다(`same`).
`exchange.info`가 직접 보내는 선택(`chooseRewardList`)은 0276 — 이쪽은 재캡처 없이 `raw`에서 읽는다.

주의: 번들이 팩보다 오래되면 슬롯 수가 어긋난다(2026-10-11 로컬 번들: Elite = 3칸, 게임 화면은 4칸이라는 제보).
번들을 다시 복사해 `game-catalog`를 한 번 더 돌린다.


---

## 연맹 밖 플레이어에 대해 알 수 있는 것 (2026-08-01 조사)

> 2026-11-12에 `docs/handover.md`에서 옮김. **주의: 이 조사는 ADR-0002/0003 이전이다.** 아래 "수집기는 수동 스니퍼"라는 대전제는 `dw-capture`에는 여전히 맞지만, 수집 계정이 허용 목록의 요청·동작을 보낼 수 있게 된 지금은 "볼 수 있는 것 = 게임이 연 화면"이 유일한 경로가 아닐 수 있다(ADR-0002, ADR-0003, `cloud-actions.md`).

**대전제: 수집기는 수동 스니퍼다.** 요청을 보내지 않고, 게임 클라이언트가 이미
받은 응답만 디코딩한다. 따라서 "이 UID의 정보를 가져와줘"는 성립하지 않는다.
**우리가 볼 수 있는 것 = 수집 계정이 게임에서 연 화면**뿐이다.

### 영웅 정보

| 얻는 것 | 커맨드 | 범위 |
|---|---|---|
| **편성 5기 전체** (영웅·병종·성급·장비·전투력) | `user.get.arena.info` | 아레나 Top100. **크로스서버, 연맹 무관** |
| **최강 영웅 1기** (`maxHeroId`, `maxPower`) | `get.user.info.multi` | 프로필을 열면 누구든. 실제로 서버 577·579·580, 연맹 GAR7·TWya·TIRN(전부 우리 연맹 아님)이 잡혔다 |
| 최강 영웅 보드 | `rank.get.by.range` type 49 | 크로스서버 150명 |

즉 특정 비연맹원의 **편성 전체**를 보려면 그 사람이 아레나 Top100에 있어야 하고,
**최강 영웅만**이면 캡처를 켠 채 게임에서 프로필을 열면 된다.

### 온라인 여부

| 소스 | 범위 | 값 |
|---|---|---|
| `al.rank.online` | **연맹원만** | bool |
| **`get.friend.list.online`** | **친구 — 연맹 무관** | bool. 실제로 54명이 잡혔고 서버 579 TIRN 등 타 연맹 포함 |
| `get.user.info.multi.offLineTime` | 프로필 조회 | **쓸 수 없다.** 13/13 전부 0 |

**비연맹원 온라인 확인 방법은 친구 추가다.** 프로필 조회로는 안 된다.

### 덤 — `al.rank.offLineTime`은 진짜 마지막 접속 시각이다

멤버 93명에서 `online=True` ⟺ `offLineTime=0`이 **예외 0건**으로 성립하고,
오프라인 84명은 전부 실제 타임스탬프(**밀리초** epoch)를 갖는다.

**2026-08-01 승격됨** (마이그레이션 0024). `alliance_member_snapshots.offline_since`
와 회원 전용 `player_presence` 테이블로 들어가고, 대시보드 멤버 탭에 `Last Online`
열이 생겼다. 기존 `Last Seen`은 `captured_at` 기반의 **신선도 표시**로 남는다 —
0020 주석이 밝혀둔 대로 그건 "수집기가 관측한 시각"이지 마지막 접속이 아니다.

---

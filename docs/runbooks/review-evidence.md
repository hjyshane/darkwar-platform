# 플랫폼 리뷰 증거 수집

전체 리뷰 패널(제품 · 데이터 정합 · 수집/운영 · DB 성능 · 보안 2석 · 배포)이 **코드만 읽고는 답할 수 없는 것**을
한 번에 모으는 절차. 이전 리뷰(`docs/reviews/website-review-2026-11-24.md`)는 정적 분석뿐이었고, 프로덕션은
마이그레이션과 어긋난 적이 여러 번 있다(0185 뷰 ACL, 0198 anon 함수 권한, 0207 authenticated 기본 권한).

**모든 스크립트는 읽기 전용이다.** 시작·정지·설치·수정하는 것이 없다. 결과는 레포 밖에 쓴다.

| 어디서 | 무엇을 | 명령 | 결과 |
|---|---|---|---|
| 링크된 체크아웃 한 곳 (보통 June_PC_home `C:\darkwar-platform`) | 프로덕션 카탈로그·통계 13개 | `prod-evidence.ps1` / `.sh` | `C:\DW_data\review\<날짜>\NN_*.json` |
| 수집 PC 두 대 각각 | 작업·프로세스·저널·로그·노출 | `host-windows.ps1` | `C:\DW_data\review\<날짜>\host-<PC>.txt` |
| 맥 | launchd·저널·로그·노출 | `host-mac.sh` | `~/dw-data/review/<날짜>/host-<맥>.txt` |
| PG17 있는 곳 (이 PC나 맥) | 마이그레이션 기준선 (drift 비교용) | `local_baseline.py` | 지정한 폴더 |

## 1. 프로덕션 쿼리

이용자가 적은 시간에 한 번. 카탈로그·통계 뷰만 읽지만, 이 인스턴스는 introspection으로 포화된 적이 있다(traps.md 2026-08-08).
스크립트가 파일마다 3초 쉰다. Claude는 `db query --linked`가 막혀 있으므로 이 단계는 사람 몫이다.

Windows (링크된 main 체크아웃):

```powershell
powershell -ExecutionPolicy Bypass -File C:\darkwar-platform\scripts\review\prod-evidence.ps1
```

맥 (`supabase link` 해 둔 경우만):

```zsh
bash ~/darkwar-platform/scripts/review/prod-evidence.sh
```

CLI 2.x(`--linked`)와 3.x(`--remote`) 둘 다 된다 — 플래그는 `db query --help`에서 고른다.

| 파일 | 답하는 질문 | 주 좌석 |
|---|---|---|
| 01 relation_grants | anon/authenticated가 각 테이블·뷰에 실제로 가진 권한, RLS, 정의자 뷰 | 보안(데이터) |
| 02 function_grants | 누가 어떤 함수를 부를 수 있나, 정의자 함수의 search_path | 보안(데이터) |
| 03 default_privileges | 앞으로 만들 객체가 마이그레이션 없이 받는 권한 (01·02 drift의 원인) | 보안(데이터) |
| 04 policies | 모든 RLS 정책, `true` 정책, 행마다 함수 호출 의심 | 보안 · 성능 |
| 05 definition_fingerprint | 함수·뷰·테이블·정책 지문 — 기준선과 diff하면 drift | 보안 · 배포 |
| 06 top_statements | 총/평균 시간 상위 쿼리 (역할별) | 성능 |
| 07 table_health | 큰 테이블, 통째 스캔, dead tuple, vacuum | 성능 |
| 08 unused_indexes | 한 번도 안 쓴 1 MB 넘는 인덱스 | 성능 |
| 09 cron_jobs | pg_cron 작업별 성공/실패, 마지막 실패 메시지 (최근 3일) | 운영 |
| 10 http_responses | pg_net 호출 결과 (선물 발송·디스코드 피드; 몇 시간치) | 운영 |
| 11 collector_uptime | 수집기별 현재 상태와 14일간 heartbeat 공백 | 운영 |
| 12 table_freshness | 스냅샷 테이블마다 마지막으로 쓰인 때 | 데이터 정합 · 제품 |
| 13 active_users | 연맹·역할별 1/7/30일 활동 사용자 수 (집계만) | 제품 |

## 2. 수집 PC와 맥

**두 Windows PC 모두에서** (관리자 창이면 BitLocker까지 보인다; 아니어도 나머지는 돈다):

```powershell
powershell -ExecutionPolicy Bypass -File C:\darkwar-platform\scripts\review\host-windows.ps1
```

맥:

```zsh
bash ~/darkwar-platform/scripts/review/host-mac.sh
```

두 스크립트가 하는 네트워크 호출은 main 체크아웃의 `git fetch origin main` 하나다(브랜치는 움직이지 않는다).
`.env`와 환경 변수는 **이름만** 적고, 로그 줄은 200자에서 자른다. 그래도 밖으로 보내기 전에 한 번 훑는다.

## 3. 기준선과 drift 비교

마이그레이션만으로 만든 DB에서 같은 쿼리를 돌린다. 01–05가 비교 대상이고 06–13은 문법 확인용이다.

```powershell
uv run --no-project python C:\darkwar-platform\scripts\review\local_baseline.py C:\DW_data\review\baseline
```

```zsh
uv run --no-project python ~/darkwar-platform/scripts/review/local_baseline.py ~/dw-data/review/baseline
```

05는 `(kind, schema, name)`으로 맞춰 본다. 함수는 `body_md5`가 다르면 drift다. 뷰는 첫 줄 `server_version`의
메이저가 같을 때만 비교한다(뷰 역파싱 결과가 버전마다 다르다). `acl` 차이 중 hosted 기본 권한은 예상된 것이지만,
그 자체가 확인할 거리다.

## 읽을 때 함정 (2026-12-14 첫 실행에서 본 것)

- **`last_result=0x800710E0`은 실패가 아니다.** 이미 도는 작업에 revive 트리거가 또 걸려 거절된 것. `state=Running`과 함께 보면 정상.
- **NTFS는 열린 파일의 mtime을 늦게 갱신한다.** 로그가 몇 시간 전에 멈춘 것처럼 보여도 "last line" 타임스탬프를 믿는다.
- **라이브 저널은 `DW_SQLITE_PATH`가 가리키는 파일이다.** June_PC_home에서는 `C:\DW_data\live.db`(12-14 기준 40.9 GiB, sent 4,047,834줄)이고, `collector.db`는 8월 이후 쓰이지 않았다.
- **01의 `authenticated-can-write`는 로컬에도 49개 있다.** 마이그레이션이 RLS 뒤에서 일부러 준 쓰기다. 볼 것은 프로덕션과의 **차이**, 특히 `authenticated-truncate(ignores-rls)`(로컬 0개).
- **02의 `rpc-anon-callable`은 로컬에도 26개다.** 정책이 부르는 헬퍼일 수 있으니 이름별로 판단한다. 프로덕션에서 늘어난 것이 0198 계열 drift다.
- **12의 `last_pages`는 오래된 쪽으로만 틀린다.** 신선하면 신선한 것이고, 오래돼 보이면 확인할 거리다.
- **13은 토큰 갱신으로 활동을 잰다.** 페이지 조회 기록은 없다. 이 사실 자체가 제품 좌석의 발견이다.

# 580 CBFW 킬데이 관측 기록 복구

수집기 PC에 남은 SQLite 파일에서 최근 12회 킬데이의 기지 관측 기록만 찾습니다. Python 3.10 이상이면 됩니다. 이 도구는 네트워크에 연결하지 않고 원본을 읽기 전용으로 엽니다. 기본 실행에서는 집계만 출력합니다.

## 1. 수집기 PC에서 확인

저장소 루트의 PowerShell에서 아래 경로를 실제 파일과 보관 폴더로 바꿉니다. 일관된 결과를 위해 보관 작업이 끝난 뒤 실행합니다. 원본이 WAL 모드라면 `live.db`만 따로 복사하지 마세요. 폴더에서 `live.db`와 해당 토요일·일요일의 `journal-YYYY-MM-DD.db`를 찾습니다. 여러 폴더나 개별 DB 파일도 지정할 수 있습니다.

```powershell
$live = 'C:\DW_data\live.db'
$archive = 'D:\DW_archive'
python -I -B scripts/review/recover_kill_day.py $live $archive
```

UTC 토요일 02시부터 일요일 02시 직전까지가 한 회차입니다. 진행 중이면 현재 시각까지 집계합니다. 첫 열은 UTC 시작일입니다. `members`는 관측한 인원, `scans`는 관측 횟수, `unshielded_members`는 무쉴드가 한 번이라도 관측된 인원입니다. `hp_samples`는 HP 값이 있는 횟수입니다. 첫·끝 시각 사이에 공백이 있을 수 있습니다. 관측 0건은 안전했다는 뜻이 아닙니다.

기본 집계는 580 지도에 CBFW 태그가 표시된 기록만 셉니다. 정확한 연맹 ID와 과거 명단을 대조하려면 관리자가 아래 쿼리에서 확인한 `external_id`를 사용하세요. 결과가 한 건이어야 합니다.

```sql
select external_id from public.alliances
where server_id = 580 and current_code = 'CBFW' and is_own;
```

```powershell
$team = Read-Host 'CBFW external_id (32 lowercase hex digits)'
python -I -B scripts/review/recover_kill_day.py $live $archive --alliance-id $team
```

- 지도 서버를 우선하고 해당 값이 없을 때만 원래 서버를 사용합니다. 파서 1.4~1.6은 같은 게임일의 로컬 명단으로 소속을 확인해야 합니다. 1.7 이상은 지도에서 확인한 연맹 ID를 대조합니다.
- `legacy_without_local_roster`는 구버전 명단이 부족한 건수입니다. `no_shield_field`는 쉴드 판독 불가, `conflicting_team_or_server`는 소속이 충돌한 인원·회차, `conflicting_same_time`은 같은 시각에 값이 달랐던 관측입니다. 이 기록은 제외합니다.
- 원본에 남지 않은 관측이나 접속 상태는 복원할 수 없습니다. 무쉴드만으로 화재나 오프라인을 판정하지 않습니다.

## 2. 필요할 때만 비공개 SQL 생성

본인만 읽을 수 있는 저장소 밖의 폴더를 먼저 준비하세요. 새 파일만 만듭니다. 파일에는 연맹 ID와 UID, 관측 시각, 쉴드 여부, 가능한 경우 기지 ID와 HP 관련 수치가 담깁니다. 이름·좌표·패킷·원본 JSON은 포함하지 않습니다. SQL과 SQLite 파일을 공유하거나 Git에 올리지 마세요.

```powershell
$out = 'C:\DW_private\kd.sql'
python -I -B scripts/review/recover_kill_day.py $live $archive --alliance-id $team --export $out
```

## 3. 관리자가 대상 DB에서 미리보기 후 적용

0469 마이그레이션이 적용된 DB에 접근할 수 있는 관리자가 대상 DB와 권한을 확인한 뒤 `psql`을 실행합니다. 연결 정보는 기존 보안 설정을 사용하세요. 아래 첫 명령은 임시 테이블에서 검사하고 롤백합니다.

```powershell
psql -X -f $out
```

`staged`는 로컬 후보 건수입니다. `eligible`은 서버에서 최근 12회 기간, 580 CBFW 소유 연맹, 같은 게임일의 UID별 명단과 타 연맹·서버 충돌을 검증한 건수입니다. 회차별 `to_add`와 원본 집계를 비교한 뒤 추가할 때만 아래를 실행합니다.

```powershell
psql -X -v apply=1 -f $out
```

`internal.kill_day_scans`에 빠진 관측만 추가합니다. 기존 기록, 화재 확정 기록과 접속 상태는 변경하지 않습니다. 다시 미리보기를 실행해 `to_add`가 0인지 확인하고 비공개 SQL 파일을 정리하세요.

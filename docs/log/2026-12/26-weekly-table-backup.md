# 2026-12-26 — 사람이 입력한 표를 매주 외장 드라이브에 백업한다

- Supabase 일일 백업은 매일 되고 있지만 같은 프로젝트 안에만 있었다.
- `backup-tables`가 매주 zip 하나를 만들고, `scripts/pgtap/restore_backup.py`가 일회용 DB에 복원해 비교한다. 담을 표는 `public.backup_tables()`(0450)가 정하고 새 표는 저절로 들어간다.
- 처음에는 1,000행씩 나눠 읽었다. 읽는 사이 행이 지워지면 다른 행이 조용히 빠져서, 표 하나를 한 번에 읽는 `backup_table()`로 바꿨다.
- 켜려면 0450를 적용한 뒤 `register-weekly-backup.ps1`을 실행한다. 방법은 `docs/runbooks/backup.md` §2.

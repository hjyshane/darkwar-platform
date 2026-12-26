# 2026-12-26 — 수집기 디스크 부족을 Discord로 알린다 (0447, `db push` 대기)

- 수집기 PC의 디스크가 차면 수집이 멈추는데, 그 말은 그 PC의 ingest 로그에만 있었다. 남은 공간이 20 GB보다 적은 동안 하트비트가 `details.disk`를 싣고(`disk_space.py`), DB가 수집기마다 하루 한 번 Discord로 알린다(`collector_disk_low`). 채널은 거부된 행 알림의 것을 물려받는다.
- **수집기마다 새 코드로 `dw-sync`를 다시 시작해야 실린다.** `dw-notify`도 `DATABASE_OWNED`가 바뀌었으니 같이 다시 시작한다.

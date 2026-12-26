# 2026-12-26 — 원본 캡처도 외장 드라이브로 옮긴다

- dumpcap을 다시 시작할 때마다 앞 실행의 캡처가 남아, 미니 PC에 58,051개(3 GB)가 쌓여 있었다. 저널은 이미 매일 옮기고 있었지만 캡처는 아니었다.
- `DarkWar-ArchiveJournal`이 `archive-journal` 다음에 `archive-captures`를 돌린다. 읽은 파일만, 하루에 zip 하나로 옮기고, zip을 다시 읽어 맞을 때만 원본을 지운다.
- 켜려면 외장 드라이브가 있는 PC에서 `register-archive-journal.ps1`을 다시 실행한다.

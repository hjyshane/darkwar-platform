# 런북: 케이블 없이, 같은 와이파이의 폰에서 게임 데이터 받기 (Windows)

**상태 (2026-12-22): 상시로 쓴다. 폰은 미니 PC의 중계를 거치고, 메인 PC의 중계는 예비로 남겨 둔다 (둘 다 확인함).**
폰 터널은 PC마다 하나(`darkwar-mini`, `darkwar-pc`)이고 한 번에 하나만 켠다. 결과는 맨 아래 표에 있다. 이어받는 Claude 세션은 이 문서부터 읽는다.

## 왜 이 방법인가

- **`pymobiledevice3 pcap`은 와이파이로 안 된다 (맥 + iOS 27.2.1, 12-22 확인함).** 폰은 `usbmux list`에
  `ConnectionType: Network`로 보이지만 캡처는 기본·`--native`·`--userspace` 모두 실패한다. 뒤의 둘은
  `com.apple.pcapd.shim.remote service is USB only`. Apple이 막은 것이다(pymobiledevice3 이슈 1515). 다시 시도하지 않는다.
- 같은 와이파이에 있다고 남의 기기 패킷이 PC에 오지 않는다. ARP 스푸핑은 집 네트워크를 망가뜨릴 수 있어 쓰지 않는다.
- 남는 길은 **폰의 트래픽이 PC를 거쳐 가게** 하는 것이다:

```
폰(WireGuard 앱) --UDP 51820--> PC(mitmproxy, WireGuard 모드) --TCP 8100+서버 번호--> 게임 서버
                                        └ 이 구간을 DarkWar-Capture(dumpcap)가 이미 잡고 있다
```

**새 코드가 필요 없다 (12-22, 4단계에서 확인함).** 메인 PC의 `DarkWar-Capture`는 유선 어댑터의
`tcp portrange 8600-8899`를 전부 잡고, Ingest는 `--follow-login-server`로 연결마다 서버를 붙인다.
mitmproxy가 게임 서버로 거는 연결도 그 PC에서 나가는 보통 TCP라면 BlueStacks와 똑같이 잡혀 `live.db`로 들어간다.

mitmproxy는 중계만 한다. `--ignore-hosts ".*"`로 어떤 연결도 풀거나 바꾸지 않고, 폰에 인증서도 깔지 않는다.

## 준비

- 상시 수집이 도는 메인 PC. 와이파이가 아니라 **유선이어도 된다** — 폰과 같은 공유기면 된다.
- PC의 다른 VPN(NordVPN 등)은 끈다. 켜져 있으면 dumpcap에 게임 패킷이 안 보인다(`collector-setup.md`).
- `git pull`만으로는 도는 작업이 바뀌지 않는다. 이 시험은 상시 작업을 건드리지 않으니 재시작할 필요가 없다.

## 1. 상시 캡처가 살아 있는지

```powershell
Get-ScheduledTask DarkWar-Capture, DarkWar-Ingest, DarkWar-Sync | Select-Object TaskName, State
```

셋 다 `Running`이어야 한다. 아니면 `collector-operations.md`부터.

## 2. mitmproxy 띄우기

```powershell
uv tool install mitmproxy
```

```powershell
mitmdump --mode wireguard --ignore-hosts ".*"
```

- 관리자 권한은 필요 없다(mitmproxy 문서). Windows 방화벽은 이더넷의 **네트워크 프로필에 맞춰** 허용한다
  (`Get-NetConnectionProfile`). 메인 PC의 이더넷은 `Public`이라 개인만 허용하면 막힌다. 메인 PC에는 Python 3.12의
  UDP 인바운드 허용 규칙이 이미 있어 창이 안 떴고 바꾼 것도 없다. 없는 PC라면 UDP 51820 규칙이 필요하다(관리자).
- 시작할 때 폰용 설정(`[Interface]` … `[Peer]` …)을 찍는다. `Endpoint`가 **공유기 쪽 LAN 주소**인지 본다
  (`ipconfig`의 이더넷 IPv4). Hyper-V나 다른 VPN 주소면 3단계에서 손으로 고친다.
- **이 설정에는 개인 키가 들어 있다.** 채팅, 이슈, 저장소에 붙이지 않는다. 키는 `%USERPROFILE%\.mitmproxy\wireguard.conf`에
  남아서 다음에도 같은 설정이 통한다.

## 3. 폰

1. App Store에서 **WireGuard**를 설치한다.
2. 2단계의 설정을 터널로 넣는다. **QR이 가장 쉽다 (12-22 이렇게 했다):** `wireguard.conf`는 JSON
   (`server_key`, `client_key`)이고, 서버 공개 키는 `server_key`에서 X25519로 구한다. 그 값으로 2단계 모양의 설정을 만들어
   `segno`로 QR 창을 띄우고 앱의 "Create from QR code"로 찍는다. QR에도 개인 키가 들었으니 파일로 저장하지 않는다.
3. 터널을 켜고 Safari로 아무 사이트나 연다. **열리지 않으면 여기서 멈추고** Endpoint와 방화벽을 본다.
4. 다크워를 **완전히 종료했다가** 연다. 터널을 켜기 전에 맺은 연결은 거쳐 오지 않고, 데이터는 로그인 때 몰려 온다.
   같은 계정을 BlueStacks에서 동시에 켜지 않는다.

## 4. 판정

폰에서 게임이 켜진 상태로:

```powershell
Get-NetTCPConnection -State Established | Where-Object { $_.RemotePort -ge 8600 -and $_.RemotePort -le 8899 } | Select-Object LocalAddress, RemoteAddress, RemotePort, @{n='Process';e={(Get-Process -Id $_.OwningProcess).ProcessName}}
```

`HD-Player`(BlueStacks)가 아닌 줄이 폰의 연결이다. `RemotePort - 8100`이 그 계정의 서버 번호다. 그다음 2분쯤 뒤
`C:\DW_data\logs`의 Ingest 로그에서 폰이 로그인한 시각의 파일이 `ingested=N`(N>0)인지 본다. BlueStacks가 같이 돌면 섞이니,
시험하는 몇 분은 BlueStacks를 끄거나 서버 번호가 다른 계정으로 본다.

| 보이는 것 | 뜻 | 다음 |
|---|---|---|
| 폰 연결 있음, `ingested` > 0 | **된다. 새 코드 없음** | 5단계 |
| 폰 연결 있음, `ingested=0` | dumpcap이 다른 어댑터를 잡거나, 못 읽는 응답 | `LocalAddress`가 `DarkWar-Capture`의 어댑터 주소인지 본다 |
| 폰 연결 없음, 게임은 됨 | 게임이 터널 밖으로 나갔다 | 설정은 IPv4만 보낸다 — 폰이 IPv6로 붙었는지 본다 |
| 게임이 안 됨 | 중계가 막혔다 | mitmdump 출력의 오류. 터널을 끄면 바로 원래대로다 |

**dumpcap으로 안 잡히면(차선책):** mitmproxy 애드온의 `tcp_message`로 받은 바이트를 고전 pcap 조각으로 써서
(`.part`로 쓰고 끝나면 `.pcap`으로 바꿈, `iphone/supervisor.py`와 같은 규칙) `ingest-dir`에 넘긴다. 파서 쪽은 그대로다.
`--ignore-hosts`에 걸린 연결은 애드온에 오지 않을 수 있으니 게임 포트는 빼야 한다.

## 5. 되면, 상시로 쓰기

1. **작업 등록 (관리자 PowerShell).** 등록하고 바로 띄운 뒤 UDP 51820이 열렸는지까지 본다. 다시 실행하면 재시작이다.

   ```powershell
   .\scripts\windows\register-phone-relay-task.ps1
   ```

   로그온 + 시간 트리거로 5분마다 죽은 것만 살린다. **2단계 명령을 그대로 로그 파일로 돌리지 않는다** — mitmdump의
   info 로그에는 폰의 개인 키와 폰이 찾는 모든 주소가 찍힌다. 작업은 경고만 남기고, 애드온(`phone_relay_log.py`)이
   게임 서버 주소만 `C:\DW_data\logs\phone-relay.log`에 적는다.
2. **터널을 좁힌다.** 폰 설정의 `AllowedIPs`를 게임 서버 주소만으로 바꾸고 `DNS` 줄을 지운다. 그러면 다른 앱은 PC를
   거치지 않는다. 주소는 위 로그로 며칠 모은다(고정인지 모른다). 놓치면 수집만 빠지고 게임은 된다.

   ```powershell
   Select-String -Path C:\DW_data\logs\phone-relay.log -Pattern 'game (\S+) server=(\d+)' | ForEach-Object { $_.Matches[0].Value } | Group-Object | Select-Object Count, Name
   ```

3. **PC 주소를 고정한다.** 폰의 `Endpoint`는 PC의 LAN 주소이고 DHCP로 받은 것이다. 바뀌면 터널이 끊기니 공유기에서
   이 PC의 주소를 예약한다.
4. **집 와이파이에서만 켜지게.** 터널 편집 → On-Demand Activation에서 Wi-Fi만 켜고(Cellular는 끔)
   "Only these SSIDs"에 집 와이파이 이름을 넣는다. 아무 와이파이로 두면 밖에서 인터넷이 끊긴다. 12-22 와이파이를 껐다
   켜니 저절로 다시 붙었다(주인이 확인함).
5. `handover.md`와 아래 표를 갱신한다.

**알고 시작할 단점:** 터널이 켜져 있는데 PC가 꺼지거나 자면 폰에서 게임이 접속되지 않는다. 터널을 좁히기(2번) 전에는
폰 인터넷 전체가 끊긴다. 터널을 끄면 바로 풀린다.

## 다른 PC에 중계 놓기 (미니 PC, 12-22 이렇게 했다)

키와 주소가 PC마다 달라 폰에 새 터널을 만든다. 아이폰은 VPN을 한 번에 하나만 켠다. 폰과 같은 공유기여야 하고,
`DarkWar-Capture`·`Ingest`·`Sync`가 `Running`이어야 한다. **그 PC에서**, 저장소를 `git pull`한 뒤:

1. 일반 PowerShell:

   ```powershell
   uv tool install mitmproxy
   ```

2. **관리자** PowerShell. `-OpenFirewall`은 같은 네트워크의 기기만 UDP 51820에 닿게 하는 규칙을 하나 만든다
   (`-Remove`가 지운다). `WARN`이 나오면 캡처가 중계와 다른 어댑터를 보고 있어 수집이 안 된다.

   ```powershell
   powershell -ExecutionPolicy Bypass -File C:\darkwar-platform\scripts\windows\register-phone-relay-task.ps1 -OpenFirewall
   ```

3. 일반 PowerShell. 처음부터 게임 서버 주소만 타는(5단계 2번) 터널이 QR로 뜬다. 폰에서 찍고 창을 닫는다.

   ```powershell
   uv run --no-project --with segno --with cryptography python C:\darkwar-platform\scripts\windows\show_phone_relay_qr.py
   ```

4. 폰: 옛 터널의 On-Demand와 스위치를 끄고 새 터널을 켠다. 다크워를 완전히 종료했다가 연다. **접속됐다고 수집된 것은
   아니다** — 게임 주소가 바뀌면 터널 밖으로 접속된다. 그 PC의 `phone-relay.log`에 `game` 줄이 생기고 그 시각 뒤
   Ingest 로그의 `ingested`가 0보다 커야 한다.
5. On-Demand(집 와이파이 이름만)는 주로 쓰는 터널 하나에만 켠다.
6. 공유기에서 그 PC의 주소를 예약한다.

**예비 PC로 바꿀 때:** 주 터널의 On-Demand와 스위치를 끄고 예비 터널을 켠다. 저절로 넘어가지 않는다. 메인 PC의
`darkwar-pc`는 폰 인터넷 전체가 거치는 터널이다 — 좁히려면 폰에서 Edit → DNS servers를 비우고 Allowed IPs를
`34.48.132.238/32, 75.2.106.185/32`로 바꾼다. 예비가 필요 없어지면 그 PC에서 `register-phone-relay-task.ps1 -Remove`(관리자).

## 게임 서버 주소가 바뀌면

주소는 이름 두 개에서 나온다 (12-22 확인함): `game-ds-gcp-r1.omnilojoapps.com` → `34.48.132.238`,
`game-ds-aws-r1.omnilojoapps.com` → `75.2.106.185`. 폰은 둘 다로 붙는다. `dw-notify`가 몇 분마다 두 이름을 조회해
터널에 없는 주소가 나오면 Discord로 한 번 알린다. 설정 › Operations › Discord의 **Phone tunnel address**를 켜고 채널을
골라야 온다. 게임이 다른 이름을 쓰기 시작하면 이 알림은 모른다.

알림이 오면: 폰의 터널 Edit → Allowed IPs를 알림에 적힌 줄로 바꾸고, 터널을 껐다 켜고, 게임을 다시 연다. 그다음
`notify/phone_relay.py`의 `TUNNELLED`와 `show_phone_relay_qr.py`의 `GAME_ADDRESSES`를 고친다(테스트가 둘을 맞춘다).

## 되돌리기

폰에서 터널을 끄고 지운다. PC는 `register-phone-relay-task.ps1 -Remove`(관리자; 손으로 띄운 것은 `Ctrl+C`), 그리고 `uv tool uninstall mitmproxy`, `%USERPROFILE%\.mitmproxy` 삭제.

## 확인 기록

| 날짜 | PC / iOS | 폰 연결이 PC를 거침 | ingest 결과 | 비고 |
|---|---|---|---|---|
| 2026-12-22 | June_PC_home / iOS 버전 안 적음 | 됨 — `python`(mitmdump)이 `34.48.132.238:8680`(서버 580)에 연결 | 됨 — 폰 연결만 떼어 파싱하니 조각 3개에서 40건(`ingested` 32·4·4, 약 35초). 거기서 나온 정규화 행 1,916개 중 1,915개가 `live.db`에 있음 | BlueStacks(579·580·629)를 켠 채로 시험. 580이 겹쳐 로컬 포트로 폰 연결만 갈라 확인. BlueStacks는 다른 주소(`75.2.106.185`)로 붙는다 — 5단계의 `AllowedIPs`는 폰 쪽 주소로 모을 것 |
| 2026-12-22 | June_PC_home / iOS 버전 안 적음 | 됨 — 등록한 `DarkWar-PhoneRelay` 작업을 거쳐 같은 주소로 | 됨 — 폰 로그인(19:25:42)이 든 조각 `ingested=158`, `commands=141` | BlueStacks가 같이 돌아 158에는 그쪽 것도 섞임. 죽은 작업을 5분 안에 살리는지는 안 해 봄 |
| 2026-12-22 | 미니 PC / iOS 버전 안 적음 | 됨 — `DarkWar-PhoneRelay`를 거쳐 `75.2.106.185:8680`(서버 580)에, 게임 주소만 타는 터널로 | 됨 — 접속(23:35:52) 전 조각 3개는 `ingested=0`, 접속이 든 조각부터 12개에서 178건. sync `failed=0` | 폰도 `75.2.106.185`로 붙는다 — `AllowedIPs`에 두 주소가 다 있어야 한다. 미니 PC에 BlueStacks가 켜져 있었는지는 안 적음 |

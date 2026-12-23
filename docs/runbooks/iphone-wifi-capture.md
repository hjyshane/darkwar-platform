# 런북: 케이블 없이, 같은 와이파이의 폰에서 게임 데이터 받기 (Windows)

**상태 (2026-12-22): 아직 한 번도 돌려 보지 않았다.** 맥에서 조사만 했다. 아래 1~5단계가 Windows에서 이어 할 일이고,
결과는 맨 아래 표에 적는다. 이어받는 Claude 세션은 이 문서부터 읽는다.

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

**새 코드가 필요 없을 수 있다 (추론, 4단계에서 확인).** 메인 PC의 `DarkWar-Capture`는 유선 어댑터의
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

- 관리자 권한은 필요 없다(mitmproxy 문서). Windows 방화벽이 물으면 **개인 네트워크만** 허용한다. 창이 안 떴는데
  폰이 못 붙으면 UDP 51820 인바운드 규칙이 필요하다(이건 관리자).
- 시작할 때 폰용 설정(`[Interface]` … `[Peer]` …)을 찍는다. `Endpoint`가 **공유기 쪽 LAN 주소**인지 본다
  (`ipconfig`의 이더넷 IPv4). Hyper-V나 다른 VPN 주소면 3단계에서 손으로 고친다.
- **이 설정에는 개인 키가 들어 있다.** 채팅, 이슈, 저장소에 붙이지 않는다. 키는 `%USERPROFILE%\.mitmproxy\wireguard.conf`에
  남아서 다음에도 같은 설정이 통한다.

## 3. 폰

1. App Store에서 **WireGuard**를 설치한다.
2. 2단계의 설정을 터널로 넣는다. mitmdump는 QR을 그려 준다는 문서가 없다 — 설정을 `.conf` 파일로 옮겨 앱의
   "파일에서 가져오기"를 쓰거나 손으로 입력한다. 옮긴 파일은 끝나면 양쪽에서 지운다.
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

아래는 4단계가 된 다음에 만든다. 미리 만들지 않는다.

1. **터널을 좁힌다.** 폰 설정의 `AllowedIPs`를 게임 서버 주소만으로 바꾸고 `DNS` 줄을 지운다. 그러면 다른 앱은 PC를
   거치지 않는다. 주소는 4단계의 `RemoteAddress`로 며칠 모은다(고정인지 모른다). 놓치면 수집만 빠지고 게임은 된다.
2. **집 와이파이에서만 켜지게.** WireGuard iOS 앱의 On-Demand에 와이파이 이름을 고르는 설정이 있다고 알고 있으나
   공식 문서로 확인하지 못했다. 앱에서 본다.
3. **작업 스케줄러 등록.** `register-iphone-task.ps1`의 모양(로그온 + 시간 트리거, 5분마다 살리기)을 따른다.
4. `handover.md`와 아래 표를 갱신한다.

**알고 시작할 단점:** 터널이 켜져 있는데 PC가 꺼지거나 자면 폰에서 게임이 접속되지 않는다. 터널을 끄면 바로 풀린다.

## 되돌리기

폰에서 터널을 끄고 지운다. PC는 `Ctrl+C`, 그리고 `uv tool uninstall mitmproxy`, `%USERPROFILE%\.mitmproxy` 삭제.

## 확인 기록

| 날짜 | PC / iOS | 폰 연결이 PC를 거침 | ingest 결과 | 비고 |
|---|---|---|---|---|
| | | | | |

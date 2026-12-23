# 런북: 아이폰을 USB로 맥에 꽂고 다크워 패킷 뜨기 (`rvictl`)

아이폰의 다크워 앱이 주고받는 패킷을, 아이폰을 USB로 맥에 연결해서 **맥에서**
뜬다. BlueStacks도 Npcap도 필요 없다. 뜬 파일은 `mac-capture.md`와 같은
`ingest-dir` → `sync`로 올라간다.

**상태: Windows에서 `pymobiledevice3`로 실제 아이폰 캡처를 돌려 읽히는 것까지 확인했다(2026-10-08, 맨 아래 표). 맥 `rvictl` 경로는 아직 한 번도 못 돌렸다.** 이 문서의 1~3단계는
"되는지 확인하는 테스트"고, 확인된 뒤에야 4단계(본 수집)로 간다. 확인 결과는 맨
아래 표에 적는다.

Windows에는 `rvictl`이 없다(macOS 전용). Windows는 아래 "Windows에서" 절을 본다.

**맥도 `rvictl`로 가지 않는다 (2026-10-17).** 이 맥에서 `rvictl -s <UDID>`는 `bootstrap_look_up():
1102`와 `[FAILED]`로 끝나고 `rvi0`이 만들어지지 않았다(rpmuxd 서비스를 못 찾는 것으로 보이며,
원인은 확정 못 했다). 지금 맥은 `pymobiledevice3`로 돈다 — 아래 "폰을 꽂으면 자동으로
수집·업로드" 절의 `dw-iphone`(launchd)이 현재 운영 경로다. **아래 사전 준비~4단계(`rvictl`/
`dumpcap`)는 `rvictl`이 되는 다른 맥을 위한 참고용이고, 이 맥에서는 쓰지 않는다.**

## 왜 코드 변경이 필요 없어 보이나

`rvi0`은 Apple이 만든 가상 인터페이스고, `tcpdump`/`dumpcap`이 이걸 열면 파일의
링크 타입은 raw IP(101)이거나 `-i any`로 뜨면 PKTAP(258) 안의 raw IP(DLT 12)다.
둘 다 `protocol/linklayer.py`가 이미 읽고, `tests/test_capture_formats.py`가
raw 링크 타입(IPv4, IPv6 확장 헤더, 길이 0 포함)을 고정해 둔다. 그래서 이 경로에
새로 필요한 것은 문서뿐이라고 본다 — **실제 `rvi0` 파일로 확인되기 전까지는
"본다"일 뿐이다.** 2단계에서 `UNREADABLE unsupported link type N`이 나오면 그때
`linklayer.py`에 N을 추가한다(고정 테스트와 함께).

## 사전 준비 (1회) — `rvictl` 경로, 이 맥에서는 안 씀

1. **Xcode** (또는 Xcode Command Line Tools) — `rvictl`이 들어 있다.

   ```bash
   which rvictl
   ```

   없으면 `xcode-select --install`. 그래도 없으면 App Store의 Xcode.
2. **Wireshark** + "Install ChmodBPF" — `mac-capture.md`의 사전 준비 2번과 같다.
3. `~/dw-data/.env`, `DW_ENV_FILE`, `~/dw-captures` — `mac-capture.md`의 3번과 같다.
4. 아이폰을 USB로 꽂고, 아이폰 화면에서 **"이 컴퓨터를 신뢰"** 를 누른다.

## 1단계: 가상 인터페이스 만들기

1. 아이폰의 UDID를 구한다.

   ```bash
   pymobiledevice3 usbmux list
   ```

   `UniqueDeviceID`가 UDID다. 25자리(`00008110-001234567890401E`)이고 하이픈이
   들어간다. **`system_profiler SPUSBDataType`으로 찾지 않는다** — 폰이 USB로 연결돼
   있는데도 아무것도 내지 않는 맥이 있었다(2026-10-08, 같은 폰이 `usbmux list`에는 잡힘).
   `pymobiledevice3`가 없으면 Finder에서 아이폰을 고르고 기기 이름 아래 줄을 클릭하면
   UDID로 바뀐다.
2. 인터페이스를 만든다.

   ```bash
   rvictl -s <UDID>
   ```

   `Starting device <UDID> [SUCCEEDED] with interface rvi0` 이 나와야 한다.
3. 확인:

   ```bash
   ifconfig rvi0
   ```

`[FAILED]`면 케이블/신뢰/잠금 해제를 먼저 본다. 아이폰 화면이 잠겨 있으면 안 된다.

## 2단계: 1분 떠서 무엇이 오가는지 본다

**포트 필터를 걸지 않는다.** 아이폰 앱이 BlueStacks와 같은 8680을 쓰는지가 모르는
것이기 때문이다. 필터를 걸고 떴는데 0이면, 포트가 달라서인지 인터페이스가
틀려서인지 구분이 안 된다.

```bash
mkdir -p ~/dw-captures/iphone-test
/Applications/Wireshark.app/Contents/MacOS/dumpcap \
  -i rvi0 -a duration:60 \
  -w ~/dw-captures/iphone-test/rvi_$(date +%Y%m%d-%H%M%S).pcapng
```

60초 안에 아이폰에서 다크워를 **켜고 로그인한 다음**(앱을 이미 켜둔 상태면 한 번
껐다 켠다 — 로그인 응답이 가장 많은 정보를 담는다) 연맹 랭킹 화면 하나를 연다.

**캡처는 앱을 켜기 전에 시작한다.** 이미 맺어진 TCP 연결은 중간부터 보여서 읽을 수
없다.

## 3단계: 읽히는지 판정한다

```bash
F=$(ls -t ~/dw-captures/iphone-test/*.pcapng | head -1)

# (a) 어떤 대화가 있었나 — 게임 서버 포트가 무엇인지
/Applications/Wireshark.app/Contents/MacOS/tshark -r "$F" -q -z conv,tcp | head -20

# (b) 우리 파서가 읽는가
cd ~/darkwar-platform/services/collector
uv run dw-collector ingest-dir --dir ~/dw-captures/iphone-test \
  --min-age-seconds 0 --collected-from-server <계정 서버>
```

판정:

| (a) 결과 | (b) 결과 | 의미 / 다음 |
|---|---|---|
| 8680 대화가 있다 | `ingested=N` (N>0) | **된다.** 4단계로 |
| 8680 대화가 있다 | `ingested=0 discovered=0` | 포트는 같은데 페이로드가 다르다(iOS 클라이언트의 프레이밍 차이). 파일을 보관하고 중단 — 프로토콜 분석이 필요하다 |
| 8680이 없고 다른 포트에 큰 대화가 있다 | — | 포트가 다르다. `ingest-dir --port <포트>`로 다시 돌려 본다. 읽히면 4단계의 `-f` 필터도 그 포트로 바꾼다 |
| 대화가 아예 없다 | — | `rvi0`으로 안 흐른다. `ifconfig rvi0`이 `UP`인지, 아이폰이 Wi-Fi가 아닌 셀룰러로 나가는 건 아닌지(rvi는 둘 다 잡는다고 알려져 있으나 미확인) 본다 |
| — | `UNREADABLE unsupported link type N` | `linklayer.py`에 N 추가 필요 |
| 대화가 TLS(443)뿐 | — | 이 경로로는 못 읽는다 |

**`ingested=N`만 보고 끝내지 않는다.** 저널에 들어간 커맨드 이름을 본다. 로그인과
랭킹 응답이 나와야 진짜다.

```bash
uv run dw-collector journal-summary
```

## 4단계: 본 수집

2~3단계가 통과했을 때만. 포트가 8680으로 확인됐으면 필터를 건다.

```bash
/Applications/Wireshark.app/Contents/MacOS/dumpcap \
  -i rvi0 -f "tcp port 8680" -b duration:300 \
  -w ~/dw-captures/iphone.pcapng
```

아이폰에서 필요한 화면을 직접 연다(자동화 없음 — Windows도 BlueStacks 매크로나
손으로 연다). `Ctrl-C` 후:

```bash
cd ~/darkwar-platform/services/collector
uv run dw-collector ingest-dir --dir ~/dw-captures --min-age-seconds 0 \
  --collected-from-server <계정 서버>
uv run dw-collector sync
```

끝나면 가상 인터페이스를 지운다.

```bash
rvictl -x <UDID>
```

## Windows에서

`rvictl`은 없지만 같은 일을 하는 길이 둘 있다. **USB로 직접 뜨는 B가 주 경로**다
— 파일이 곧 백업이 되고, 게임 서버로 나가는 트래픽만 따로 골라 담을 수 있다.
A는 B가 막힐 때의 대안이다. 둘 다 Windows 기계에서 한 번도 돌려본 적 없다.

### B. `pymobiledevice3 pcap` (USB 직접)

아이폰이 내주는 `com.apple.pcapd` 서비스에 USB로 붙어서 pcap으로 저장한다
(`rvictl`이 쓰는 것과 같은 서비스). 맥에서도 똑같이 쓸 수 있다.

**준비 (1회)**

1. 아이폰 USB 드라이버 — **iTunes** 또는 **Apple Devices**(Microsoft Store)를
   설치한다. 이게 없으면 PC가 아이폰을 USB 장치로 못 본다.
2. 도구:

   ```powershell
   uv tool install pymobiledevice3
   ```

3. 아이폰을 꽂고 "이 컴퓨터를 신뢰"를 누른다. 화면은 잠금 해제 상태로 둔다.

**옵션** (`pymobiledevice3 pcap --help`로 확인한 것)

| 옵션 | 뜻 |
|---|---|
| `--out <파일>` | 저장할 pcap |
| `-c <N>` | N개 패킷만 뜨고 끝낸다. 생략하면 Ctrl-C까지 무한 |
| `--process <이름>` | 그 프로세스의 패킷만 — 다크워 앱 이름으로 걸면 다른 앱 트래픽이 안 섞인다 |
| `-i <이름>` | 인터페이스 이름으로 거른다 |
| `--userspace` | iOS 17+에서 터널이 필요할 때, 관리자 권한 없이 쓰는 방식 |
| `--udid <UDID>` | 아이폰이 여럿일 때 |

**1단계: 1분 테스트** — 맥의 2~3단계와 같다. 필터 없이 뜬다.

```powershell
mkdir C:\DW_data\iphone-test
pymobiledevice3 pcap --out C:\DW_data\iphone-test\test.pcap
```

실행한 **다음에** 아이폰에서 다크워를 껐다 켜고 로그인한 뒤 연맹 랭킹을 하나
연다. 1분 후 `Ctrl-C`. 그리고:

```powershell
uv run dw-collector ingest-dir --dir C:\DW_data\iphone-test --min-age-seconds 0
uv run dw-collector journal-summary
```

판정은 맥의 3단계 표와 같다(포트가 8680인지, `ingested=N`, 커맨드 이름).
에러가 나면:

| 증상 | 조치 |
|---|---|
| 기기를 못 찾는다 | iTunes/Apple Devices 드라이버, 신뢰, 잠금 해제, 케이블 |
| iOS 17+라는 이유로 접속이 거부된다 | `--userspace`를 붙인다 |
| `UNREADABLE unsupported link type N` | `linklayer.py`에 N 추가 (고정 테스트와 함께) |

게임 패킷이 어느 `--process` 이름으로 오는지 모르면, 이 테스트는 `--process` 없이
뜨고 결과 pcap에서 확인한다. 이름을 알게 되면 4단계부터 건다.

**본 수집** — `pcap`에는 파일 순환(링)이 없다. 한 파일이 계속 커지고, `ingest-dir`는
**파일 이름으로 "읽었음"을 기록**하므로(맥의 `-b duration` 설명과 같은 이유) 쓰는
중인 파일은 읽히지 않고 끝난 파일만 읽힌다. 그래서 `-c`로 조각을 내서 이름을
바꿔가며 돈다.

```powershell
$dir = "C:\DW_data\iphone"
mkdir $dir -ErrorAction SilentlyContinue
while ($true) {
  $f = Join-Path $dir ("iphone_{0:yyyyMMdd-HHmmss}.pcap" -f (Get-Date))
  pymobiledevice3 pcap --out $f -c 100000
}
```

그리고 다른 창에서, 읽고 지우지 않고(백업으로 남긴다) 올린다:

```powershell
uv run dw-collector ingest-dir --dir C:\DW_data\iphone --interval-seconds 30
uv run dw-collector sync
```

- 조각 경계에서 TCP 스트림이 끊기므로 그 순간의 응답 하나는 잃을 수 있다. 맥/Windows
  링 캡처도 같은 성질이다.
- `--delete-ingested`는 **쓰지 않는다.** 이 파일들이 그대로 백업이다. 다만 캡처에는
  UID와 세션 서명이 들어 있으니 저장소 밖에 두고, 쌓이는 용량은 가끔 직접 정리한다.
- 쓰는 중인 파일을 `ingest-dir`가 건드리지 않는 것은 `--min-age-seconds` 기본값
  30초가 막아준다. 줄이지 않는다.

### A. PC 모바일 핫스팟 (B가 막힐 때)

1. 설정 → 모바일 핫스팟을 켠다(PC가 인터넷에 이미 연결돼 있어야 한다. 유선 LAN이
   가장 안정적이다).
2. 아이폰을 그 Wi-Fi에 붙인다.
3. 핫스팟 어댑터(`Local Area Connection* N`)에서 Npcap/dumpcap으로 뜬다 —
   `collector-setup.md`의 어댑터 선택 부분을 따른다. `dw-capture`는 인터페이스
   전체를 듣기 때문에 BlueStacks 트래픽도 섞인다.
4. 이후는 기존 Windows 흐름(`ingest-dir` → `sync`)과 같다.

## 폰을 꽂으면 자동으로 수집·업로드 (`dw-iphone`, Windows와 맥)

폰이 **꽂혀 있는 동안** 캡처 → 읽기 → 업로드가 이어진다. 어느 폰이든, 몇 대든 같다 —
USB에 보이는 폰마다 캡처가 하나씩 붙고, 뽑았다 꽂으면 알아서 이어진다. 폰이 없는 동안은
아무것도 수집되지 않는다.
와이파이로만 보이는 폰은 없는 폰으로 친다(2026-12-22) — iOS가 캡처를 USB로만 내준다.
케이블 없이 받는 방법은 `iphone-wifi-capture.md`.

`dw-iphone` 프로세스 하나가 전체다: 폰별 캡처, 그리고 자식으로 `ingest-dir
--delete-ingested`와 `dw-sync`. 자식은 부모가 어떻게 죽어도 같이 죽는다(Windows는 job
object, 맥은 launchd의 프로세스 그룹). **폰 데이터는 BlueStacks 상시 수집의 `live.db`와
섞지 않고 자기 저널(`C:\DW_data\iphone.db`, 맥은 `~/dw-data/iphone.db`)에 쌓는다.** 둘 다
같은 Supabase로 올라가고, 같은 화면은 `idempotency_key`로 한 줄이 된다.

**상태 (2026-10-08).** 폰 두 대(Windows용 iPhone18,2, 맥용 iPhone14,3, 둘 다 iOS 26.6.2)로
캡처·게임 원격 실행·읽기가 확인됐다.

- **Windows**: 단일 폰 체인으로 운영 Supabase에 올려 행이 들어간 것까지 봤다. `DarkWar-iPhone`
  작업은 등록돼 돌고 있지만 폰이 꽂혀 있지 않은 상태에서만 로그를 봤다(대기 로그만).
- **맥**: launchd 에이전트로 설치해 `sync.drain`까지 나온 것을 사용자가 확인했다(건수는 못 받음).
  설치 중 `~/Library/LaunchAgents`가 root 소유라 `sudo chown "$USER" ~/Library/LaunchAgents`가
  필요했다.
- **대시보드**: `Real-time sync` 표시가 정상으로 나오는 것을 사용자가 확인했다.
- **USB 끊김**: 이 PC에서 5분 조각 도중에 세션이 끊긴다(`Connection was terminated abruptly`).
  사용자 판단으로 PC 쪽 문제다. 감독 루프가 재연결하고 끊긴 조각의 패킷도 살리므로 수집은 이어진다.
- **필요 없다고 정한 것**: 폰 두 대를 한 컴퓨터에 동시에 꽂는 캡처. 코드는 폰마다 감독 루프를
  띄우지만(단위 테스트만 있음) 실제로 쓸 일이 없어 검증하지 않는다.
- **아직 못 본 것**: 로그아웃/재부팅 뒤 자동으로 다시 뜨는지.
- **아직 못 본 것 (2026-10-13)**: 조각 교대를 겹치게 바꿨다(「알아 둘 것」의 첫 항목). 폰이 pcapd
  세션 둘을 동시에 받아 주는지는 실제 폰에서 본 적 없다. 안 받아 주면 로그에
  `iphone.overlap_unsupported`가 한 번 찍히고 예전의 순차 교대로 스스로 돌아간다 — 데이터는
  잃지 않고 틈만 다시 생긴다. 확인: `grep -c overlap_unsupported ~/dw-data/logs/iphone.log`
  (0이어야 겹침이 동작하는 것이다). 정상 교대는 `iphone.chunk` 줄의 `overlap_seconds`에
  1~3초쯤이 찍힌다.

**1회 준비 (폰마다)**

1. USB로 꽂고 "신뢰". 확인은 `pymobiledevice3 usbmux list` (맥의 `system_profiler`는
   연결된 폰을 못 보여 줄 때가 있다).
2. 개발자 모드. 설정에 항목이 없으면 정상이다 — 폰이 개발자 요청을 한 번 받아야 나타난다:
   `pymobiledevice3 amfi reveal-developer-mode` → 설정 → 개인정보 보호 및 보안 → 개발자 모드
   켜기 → 재시작 → 암호 → "켜기". 확인: `pymobiledevice3 amfi developer-mode-status`가 `true`.
3. 개발자 이미지: `pymobiledevice3 mounter auto-mount`. 폰마다 따로다.
4. 폰에 다크워 설치·로그인. 번들 ID `com.readygo.dark.nbios`(1.250.666)가 다르면
   `DW_IPHONE_BUNDLE_ID`.

**1회 준비 (컴퓨터마다)**

- Windows: Apple Devices(Microsoft Store), `uv tool install pymobiledevice3`.
- 맥: `uv tool install pymobiledevice3`, 그리고 `~/dw-data/.env`
  (`SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `DW_COLLECTOR_ID`, `DW_COLLECTOR_SERVER_ID`).
  `mac-capture.md`의 3번과 같다. Windows는 `C:\darkwar-platform\.env`를 쓴다.
- 코드는 `main`을 받은 체크아웃에서 돌린다. 작업 스케줄러가 워크트리를 가리키면 그 워크트리가
  지워지는 날 로그온마다 실패한다.

**서버 번호는 로그인이 정한다.** 아이폰 체인의 ingest는 `--follow-login-server`로 뜬다: `init` 응답의
`user.serverId`가 이후 캡처의 `collected_from_server`가 된다(파일을 넘어서도 유지). `DW_COLLECTOR_SERVER_ID`는
재시작 직후 첫 로그인 전까지의 시작값일 뿐이라, 계정이 서버를 옮겨도 `.env`를 고칠 필요가 없다. 라벨은 **TCP 연결마다**
따로 기억하므로 Windows의 머신 전체 캡처(BlueStacks 인스턴스 여러 개가 한 파일에 섞임)에도 켠다 —
`register-tasks.ps1`의 Ingest가 이 플래그로 뜬다. 한 계정의 데이터가 다른 계정의 로그인에 덮이지 않는다.

**자동 시작 등록**

Windows (PowerShell, 코드를 받은 체크아웃에서):

```powershell
git -C C:\darkwar-platform pull
.\scripts\windows\register-iphone-task.ps1 -Start
```

`DarkWar-iPhone` 작업이 로그온 때 시작하고 5분마다 죽었는지 보고 살린다. 창은 없다. 로그:
`C:\DW_data\logs\iphone.log`. 5분 반복은 시간 트리거에도 달려 있어서 등록 즉시 동작한다
(로그온 트리거에만 달면 다음 로그온까지 안 돈다 — `traps.md`). 2026-11-19 이전 스크립트로
등록했다면 한 번 다시 등록한다. 스크립트는 `NextRunTime`이 비어 있으면 FAIL로 끝난다. 권한이 모자라다고 하면 관리자 PowerShell에서 다시 한다.
제거: `Unregister-ScheduledTask -TaskName DarkWar-iPhone -Confirm:$false`.

**멈추거나 다시 시작할 때는 `Stop-ScheduledTask`를 쓰지 않는다.** 그건 작업의 런처만 끄고 그 아래
`cmd -> uv -> python` 체인은 옛 코드 그대로 폰을 쥐고 살아 있다(2026-10-08에 코드를 고친 뒤 이걸로
"재시작"했는데 옛 체인이 남았고, 새로 뜬 쪽은 코드 1로 끝났다). 대신:

```powershell
.\scripts\windows\stop-iphone-task.ps1            # 멈춤
.\scripts\windows\stop-iphone-task.ps1 -Restart   # 멈추고 다시 시작 (코드를 pull한 뒤에 쓴다)
.\scripts\windows\stop-iphone-task.ps1 -DryRun    # 무엇이 죽을지만 본다
```

런처 `cmd`와 `-m dw_collector.iphone` 파이썬의 프로세스 트리만 죽인다. 상시 수집의
`DarkWar-Ingest`/`DarkWar-Sync`는 같은 명령을 쓰지만 이름으로 찾지 않으므로 건드리지 않는다
(실행 전후로 상시 수집 프로세스 14개가 그대로인 것을 확인했다).

맥:

```bash
cd ~/darkwar-platform && git pull
scripts/mac/install-iphone-agent.sh
tail -f ~/dw-data/logs/iphone.log
```

launchd 에이전트 `com.darkwar.iphone`이 로그인 때 시작하고 죽으면 다시 켠다. 제거:
`scripts/mac/install-iphone-agent.sh --remove`.

**설치·재시작 때 이전 사슬이 남지 않는다.** 에이전트를 내려도 `uv run`(launchd가 아는 프로세스)만 멈추고
자식인 파이썬 사슬(`dw_collector.iphone`과 그 아래 `dw_collector.sync`, ingester, `pymobiledevice3 pcap`)이
고아로 남는 일이 있었다. 2026-11-02에 두 벌이 닷새 동안 같이 돌아 같은 폰을 두 번 캡처하고 같은 행을 두
번 올리고 있었다(업로드 속도 절반, DB 부하 두 배). 스크립트는 이제 `bootout` 뒤와 `--remove` 때 남은 사슬을
먼저 인터럽트로 멈추고 10초 안에 안 끝난 것만 강제로 끝낸 다음 시작하며, 시작 5초 뒤 `dw_collector.iphone`
파이썬이 둘 이상이면 경고를 낸다. 이 맥의 `dw_collector.iphone`/`dw_collector.sync` 프로세스를 전부 대상으로
하므로, `rvictl` 경로(`mac-capture.md`)로 따로 `dw-sync`를 돌리는 맥이라면 그것도 같이 멈춘다. 직접 확인:

```bash
ps -eo pid,ppid,command | grep -E "dw_collector|pymobiledevice3 pcap" | grep -v grep
```

정상이면 `uv run` 하나, `-m dw_collector.iphone` 하나, 그 아래 `ingest-dir`와 `dw_collector.sync` 하나씩이다.

설치가 `cat > ~/Library/LaunchAgents/...plist`에서 거절되면 그 폴더가 root 소유인 것이다(이 맥에서
그랬다). `ls -ld ~/Library/LaunchAgents`로 확인하고 관리자 권한으로 `sudo chown "$USER"
~/Library/LaunchAgents` 한 뒤 다시 실행한다. 그래도 막히면(회사 관리 정책 등) 에이전트 없이
`cd services/collector && DW_ENV_FILE=~/dw-data/.env uv run --no-sync python -m dw_collector.iphone`
을 터미널에서 직접 돌려도 같은 체인이다.

손으로 앞에서 보고 싶으면 Windows `scripts\windows\run-iphone.ps1`, 맥 `cd services/collector &&
uv run --no-sync python -m dw_collector.iphone`. Ctrl+C로 멈춘다.

**설정 (환경 변수)**

| 변수 | 기본 | 뜻 |
|---|---|---|
| `DW_DATA_DIR` | `C:\DW_data` / `~/dw-data` | 데이터 위치 |
| `DW_IPHONE_DIR` | `<DATA>/iphone` | 조각 파일 |
| `DW_IPHONE_DB` | `<DATA>/iphone.db` | 폰 전용 저널 |
| `DW_IPHONE_CHUNK_SECONDS` | 60 | 조각 길이. 짧을수록 반영이 빠르다. 2026-12-23까지 300이었다. 교대에서 끊기면(`overlap_unsupported`) `C:\DW_data\.env`에 300을 적고 재시작한다 |
| `DW_IPHONE_OVERLAP_SECONDS` | 10 | 조각 교대 때 새 캡처가 첫 패킷을 받을 때까지 옛 캡처를 살려 두는 최대 시간. 0이면 끊고 나서 시작한다(몇 초의 틈이 생긴다) |
| `DW_IPHONE_RELAUNCH_HOURS` | 6 | 꽂아 둔 채로 게임을 다시 켜는 간격. 0이면 끈다 |
| `DW_IPHONE_BUNDLE_ID` | `com.readygo.dark.nbios` | 게임 |
| `DW_IPHONE_NO_LAUNCH` | | `1`이면 게임을 건드리지 않는다 |
| `DW_IPHONE_UDID` | | 이 폰만 캡처한다 |
| `DW_IPHONE_CAPTURE_ONLY` | | `1`이면 읽기·업로드 자식을 띄우지 않는다 |

**알아 둘 것**

- 데이터는 **로그인 직후 응답**이 중심이다. 연맹 랭킹, 계정 상태, 아레나 등은 접속할 때
  한꺼번에 오고 화면을 연다고 새로 오지 않는다(`continuous-collection.md`). 재시작 간격이 곧
  갱신 주기다. iOS는 화면 조작을 자동화하지 않는다.
- **앱은 아무 때나 직접 켜도 된다.** 폰이 꽂혀 있는 동안 캡처는 쉬지 않는다 — 조각 교대 때도
  새 캡처가 첫 패킷을 받은 뒤에야 옛 캡처를 끝낸다(2026-10-13, `DW_IPHONE_OVERLAP_SECONDS`).
  그 전에는 교대마다 몇 초의 틈이 있어서 그때 로그인하면 통째로 잃었다. 꽂기 **전에** 이미
  켜 두었다면 에이전트가 게임을 **껐다 다시 켠다**(`dvt launch`는 떠 있는 앱을 먼저 죽인다) —
  로그인 응답을 잡으려면 캡처가 먼저 살아 있어야 해서다. USB가 끊겼다 붙을 때도 같은 이유로
  다시 켠다. 에이전트가 켤 때는 캡처를 띄운 뒤 5초 기다린다.
- 꽂은 직후 USB 세션이 몇 초 흔들려 첫 캡처가 죽고 게임 실행이 실패할 수 있다
  (`Device is not connected`). 정상이다 — 10~60초 안에 다시 붙고 그때 게임이 켜진다.
- 폰 화면의 자동 잠금이 걸리면 세션이 끊길 수 있다(오늘 세 번 끊겼고 원인은 확정 못 했다).
- 같은 계정을 BlueStacks나 다른 폰에서 동시에 로그인하지 않는다 — 한쪽이 끊긴다. 주기적
  재시작이 로그인을 일으키므로 같은 계정이면 서로 밀어낸다.
- 조각은 읽은 뒤 지운다(UID와 세션 서명이 들어 있다). 읽기 전에 죽은 조각만 남는다.

## 맥에서도 B를 쓸 수 있다

`rvictl`이 막히면 위 B를 맥에서 그대로 쓴다(`uv tool install pymobiledevice3`).
맥에서는 `--native`로 관리자 권한 없이 iOS 17+ 터널에 붙는 방법도 있다.

## 주의

- **같은 계정으로 BlueStacks와 아이폰을 동시에 로그인하지 않는다.** 한쪽이 끊긴다.
- **`DW_COLLECTOR_ID`는 Windows와 같은 값**(`mac-capture.md`). 중복은
  `idempotency_key`로 걸러지므로 같은 화면을 두 기계가 떠도 행이 늘지 않는다.
- 캡처 파일에는 계정 UID와 세션 서명이 들어 있다. 저장소 안에 두지 않는다.
- 캡처 시작을 앱 실행보다 먼저. 중간부터 뜬 TCP는 읽히지 않는다.

## 확인 기록

실제로 돌려 본 뒤 여기에 채운다.

| 날짜 | 맥 / iOS | rvi0 링크 타입 | 게임 포트 | ingest 결과 | 비고 |
|---|---|---|---|---|---|
| 2026-10-08 | Windows / iOS 26.6.2 (iPhone18,2) | pcap (`pymobiledevice3 pcap`) | 8680 (파서가 읽음) | `ingested=19 commands=123`, 로그인·`al.rank` 포함 | USB 세션이 세 번 끊김 |
| 2026-10-08 | 맥 / iOS 26.6.2 (iPhone14,3, **다른 폰**) | pcap (`pymobiledevice3 pcap`) | 미기록 | 캡처, 게임 원격 실행, `ingest-dir` 모두 됨. 파일 4개의 결과가 순서대로 **10, 61, 0, 13**(사용자 보고, 어느 필드인지는 확인 못 함 - `ingested=`로 추정). 0은 로그인 전에 끝난 조각처럼 읽을 게 없는 파일일 수 있다 | `system_profiler`에는 폰이 안 보이는데 `usbmux list`에는 `USB`로 잡힘. `rvictl`은 안 씀 |
| 2026-10-17 | 맥 / iOS 26.x (iPhone, `dw-iphone` launchd 운영 중) | pcap (`pymobiledevice3 pcap`) | 8680 (파서가 읽음) | 최근 조각 `ingested=83 discovered=360 rejected=0 commands=128`. 저널 162종 명령(`push.world.march.new`, `push.al.help.update`, `user.get.shop.info` 등), 업로드 `sync.drain failed=0 sent=100` 반복, 누적 sent 4377 / pending 3280 | **`rvictl -s`는 `[FAILED]`(`bootstrap_look_up 1102`), `rvi0` 안 생김.** `alliance_member_snapshots`에서 HTTP 500 statement timeout이 한 번 났으나 `sync.batch_split`으로 복구. 이 확인에서는 `system_profiler`가 샌드박스 밖에서는 폰을 보여 줬다 |

"""The English of jobs.py and account_scan.py, by the Korean in them.

What a job never does is a promise to the owner (ADR-0003): it must read the
same in both languages.
"""

from __future__ import annotations

JOBS_IN_ENGLISH = {
    # -- options
    "에너지 가방 (하루 최대 개수)": "Energy bags (most per day)",
    "에너지가 모자라면 가진 가방(1개에 10)을 열어 이어서 합니다. 0이면 열지 않습니다.": (
        "When energy runs short, opens bags you own (10 each) and goes on. 0 opens none."
    ),
    "가방 하루 {}개": "{} bags a day",
    "시작할 에너지": "Energy to start at",
    "이만큼 모이면 시작해 랠리를 못 열 때까지 씁니다.": (
        "Starts once this much is there, and spends until no rally can be opened."
    ),
    "에너지 {}부터": "from {} energy",
    "남겨 둘 에너지": "Energy to keep",
    "이 아래로는 쓰지 않습니다.": "Never spends below this.",
    "{} 남김": "keeps {}",
    # -- routines
    "연맹 도움": "Alliance help",
    "지도 화면에 도움(악수) 아이콘이 보이면 눌러 연맹원의 건설·연구·치료를 한꺼번에 돕습니다.": (
        "Presses the help (handshake) icon when the map shows it, which helps every"
        " member's building, research and healing at once."
    ),
    "1분마다 확인": "Checks every minute",
    "무료 에너지": "Free energy",
    "하루 두 번 나오는 무료 에너지 125와 영웅 능력의 100을 받습니다."
    " 200을 넘어 버려질 때는 자리가 날 때까지 기다립니다. 루비로 사지 않습니다.": (
        "Takes the free 125 energy that comes twice a day and the 100 of a hero's ability."
        " Waits for room when it would go over 200 and be lost. Never buys with rubies."
    ),
    "받을 수 있게 되면": "As soon as it can be taken",
    "시즌 보스": "Season boss",
    "리셋 뒤 3시간 동안 지도에 서 있는 시즌 보스를 부대로 4번 공격하고 보상을 받습니다."
    " 레이더와 랠리보다 에너지를 먼저 씁니다.": (
        "Attacks the season boss 4 times with squads while it stands on the map, the 3 hours"
        " after the reset, and takes the rewards. Gets energy before the radar and rallies."
    ),
    "리셋 뒤 3시간": "The first 3 hours after the reset",
    "레이더": "Radar",
    "레이더 이벤트를 부대로 처리하고 보상을 받습니다. 월·수에는 처리만 해 두고 화·목에"
    " 받습니다. 캐서린의 개로 10개를 더 부릅니다.": (
        "Does the radar events with squads and takes the rewards. On Mon and Wed it only does"
        " them, and takes the rewards on Tue and Thu. Calls 10 more with Catherine's dog."
    ),
    "새 이벤트가 오는 때마다 (8시간)": "Whenever new events come (8 hours)",
    "좀비 랠리": "Zombie rally",
    "집에 있는 부대로 계정 정보에 적은 레벨의 좀비 랠리를 엽니다(한 번에 에너지 15)."
    " 킬데이, 시즈, 수도전 같은 시간에는 쉽니다.": (
        "Opens rallies on zombies of the level in the account's entry with the squads at home"
        " (15 energy each). Rests during kill day, siege, capital war and the like."
    ),
    "에너지가 {start_at} 차면": "Once energy reaches {start_at}",
    "펫 스킬": "Pet skills",
    "펫 스킬 창 첫 줄의 4개(자원·병력 획득)만 씁니다. 1번은 월요일 듀얼에 쓸 수 있게"
    " 남겨 둡니다. 전투 스킬은 쓰지 않습니다.": (
        "Uses only the 4 in the first row of the pet skills (resources, troops). Keeps no. 1"
        " ready for Monday's duel. Never uses a battle skill."
    ),
    "1시간마다 확인": "Checks every hour",
    "우편": "Mail",
    "우편함에서 모두 읽고 보상을 받습니다. 빨간 점이 남으면 하나씩 열어 읽습니다.": (
        "Reads all mail and takes the rewards. Opens one by one what still has a red dot."
    ),
    "3시간마다": "Every 3 hours",
    "빨간 점": "Red dots",
    "루비 상점, 프리미엄 센터, 이벤트, 듀얼, 시즌처럼 빨간 점이 붙은 화면에 들어가 무료"
    " 보상만 받습니다. 값이 붙은 버튼은 누르지 않습니다.": (
        "Goes into screens with a red dot (ruby shop, premium center, events, duel, season)"
        " and takes free rewards only. Never presses a button with a price."
    ),
    "30분마다 확인": "Checks every 30 minutes",
    "채팅 빨간 봉투": "Red envelopes in chat",
    "화면 아래에 봉투 말풍선이 뜨면 채팅에서 연맹원이 나눈 봉투를 엽니다.": (
        "When the envelope bubble shows at the bottom, opens what members shared in chat."
    ),
    "2분마다 확인": "Checks every 2 minutes",
    "VIP 상자": "VIP chest",
    "VIP 화면에서 오늘의 무료 보상을 받습니다.": "Takes today's free reward on the VIP screen.",
    "하루 한 번, 리셋 5분 뒤": "Once a day, 5 minutes after the reset",
    "일일 과제 보상": "Daily task rewards",
    "끝난 일일 과제의 보상과 점수가 찬 상자를 Quick Claim으로 받습니다."
    " 과제를 대신 하지는 않습니다.": (
        "Takes the rewards of finished daily tasks, and the chests their points reach, with"
        " Quick Claim. Does no task itself."
    ),
    "3시간마다, 리셋 35분 전에 한 번 더": "Every 3 hours, and 35 minutes before the reset",
    "시즌 일일": "Season dailies",
    "시즌 화면에서 매일 하는 것: 사당 뽑기(월~금), 오니킹에 부적 기부, 기부 상자,"
    " 주간 패스의 무료 상자.": (
        "The daily things of the season screen: the shrine draw (Mon to Fri), talismans given"
        " to the Oni King, the donation chests, the weekly pass's free chest."
    ),
    "2시간마다 (기부한 뒤에는 15분)": "Every 2 hours (15 minutes after a donation)",
    "큰 보물 정찰": "Great treasure scout",
    "연맹원이 공유한 큰 보물에 정찰을 보내 받습니다. 공유가 없으면 지도 스캔이 찾은"
    " 등불로 갑니다. 하루 3개.": (
        "Scouts the great treasures members share, and takes them. With none shared, goes to"
        " the lanterns a map scan found. 3 a day."
    ),
    "30분마다 확인, 3개를 받으면 다음 날": "Checks every 30 minutes; after 3, the next day",
    "목요일 듀얼 점수": "Thursday duel score",
    "듀얼 화면을 열어 점수를 읽습니다. 목요일 듀얼이 끝나기 4시간 전에도 2M이 안 되면"
    " 에너지 가방을 써서 채울 때까지 랠리합니다.": (
        "Opens the duel screen and reads the score. If it is under 2M with 4 hours of"
        " Thursday's duel left, rallies until it is there, using energy bags."
    ),
    "하루 한 번, 목요일 끝에는 10분마다": "Once a day; every 10 minutes at the end of Thursday",
    "부상병 치료": "Heal the wounded",
    "병원에 부상병이 있으면 자원으로 치료를 걸고 연맹에 도움을 청합니다."
    " 루비로 바로 끝내지 않습니다.": (
        "Heals the wounded in the hospital with resources and asks the alliance for help."
        " Never finishes it at once with rubies."
    ),
    "10분마다 확인": "Checks every 10 minutes",
    "랠리 자동 참가": "Auto-join rallies",
    "남이 연 랠리에 저절로 참가하는 기능(12시간)을 끝나기 전에 다시 켭니다.": (
        "Turns the game's own auto-join (12 hours) on again before it ends."
    ),
    "끝나기 1시간 전": "1 hour before it ends",
    "파견": "Shadow calls",
    "영웅 파견을 보내고 끝난 것의 보상을 받습니다. S·A 등급만, 수·토에는 S만."
    " 새로고침 종이는 있는 만큼 쓰고 루비는 쓰지 않습니다.": (
        "Sends heroes on shadow calls and takes the rewards of finished ones. Only S and A,"
        " on Wed and Sat only S. Uses the refresh papers there are, never rubies."
    ),
    "파견이 끝날 때 (늦어도 3시간마다)": "When one ends (at least every 3 hours)",
    "유닛 트레이닝 상자": "Unit training chests",
    "유닛 트레이닝 이벤트가 열리면 병종마다 가속으로 훈련을 1회 끝냅니다. 점수가 모자라면"
    " 궁수를 1회 더 합니다. 상자 3개와 왼쪽 위 상자를 받습니다.": (
        "When the unit training event opens, finishes one training of each troop type with"
        " speedups, and one more of archers if the score falls short. Takes the 3 chests"
        " and the one at the top left."
    ),
    "이벤트가 열리는 시각": "When the event opens",
    "캠프 훈련": "Camp training",
    "훈련이 끝난 캠프(전사·궁수·라이더)에서 T10 병력을 최대 수로 다시 훈련시킵니다.": (
        "Trains T10 troops again, as many as fit, in each camp (warrior, archer, rider) that"
        " has finished."
    ),
    "훈련이 끝날 때 (늦어도 3시간마다)": "When training ends (at least every 3 hours)",
    "끝난 연구 받기": "Finished research",
    "끝난 연구를 받습니다. 새 연구는 고르지 않습니다.": (
        "Takes in the research that is finished. It never chooses the next one."
    ),
    "연구가 끝날 때 (늦어도 3시간마다)": "When research ends (at least every 3 hours)",
    "창고 선물": "Warehouse gift",
    "쉘터 창고 위에 상자가 뜨면 받습니다. 받을수록 다음 상자까지 오래 걸립니다.": (
        "Takes the chest over the shelter's warehouse. Each one makes the next take longer."
    ),
    "상자가 뜰 시각 (늦어도 1시간마다)": "When the chest is due (at least every hour)",
    "라디오 뽑기": "Radio recruit",
    "쉘터의 라디오 스테이션에서 영웅 뽑기를 무료일 때만 1회 합니다. 티켓은 쓰지 않습니다.": (
        "Recruits once at the shelter's radio station, only when it is free. Never uses tickets."
    ),
    "1시간마다 확인, 뽑으면 48시간 뒤": "Checks every hour; 48 hours after a recruit",
    "작업장 기어": "Workshop gears",
    "쉘터의 Modding Workshop 위에 영웅 얼굴이 뜨면 눌러 오늘의 기어를 받습니다.": (
        "Presses the hero's face over the shelter's Modding Workshop for the day's gears."
    ),
    "차량 무료 업그레이드": "Free vehicle upgrade",
    "Modding Workshop에서 버튼에 Free라고 쓰여 있을 때만 차량을 업그레이드합니다."
    " 기어 가격이 보이면 누르지 않습니다.": (
        "Upgrades the vehicle in the Modding Workshop only while the button says Free."
        " Never presses it when it shows a price in gears."
    ),
    "하루 한 번, 기어를 받은 뒤": "Once a day, after the gears",
    "개더링 그라운드 act": "Gathering Ground acts",
    "쉘터의 개더링 그라운드에서 act 1·3·4·6번을 씁니다(1번과 4번은 함께 못 씀)."
    " 아픈 주민이 있으면 2번도 씁니다.": (
        "Uses acts 1, 3, 4 and 6 at the shelter's Gathering Ground (1 and 4 cannot run"
        " together), and 2 when a resident is sick."
    ),
    "킬데이 상대 서버 스캔": "Kill-day enemy scan",
    "킬데이 동안 579·580의 듀얼 상대 서버 지도를 쉬지 않고 번갈아 읽습니다."
    " 대시보드의 킬데이 레이더가 이것으로 갱신됩니다.": (
        "During kill day, reads the maps of the servers 579 and 580 duel with, in turn and"
        " without a break. The dashboard's kill-day radar is fed by this."
    ),
    "킬데이": "Kill day",
    # -- scans
    "지도 스캔": "Map scan",
    "계정 정보의 '스캔할 서버' 지도 전체를 읽어 대시보드의 서버 맵(기지, 쉴드, 건물)을"
    " 갱신합니다. 게임에는 아무것도 하지 않습니다.": (
        "Reads the whole map of the servers in the account's entry and updates the dashboard's"
        " server map (bases, shields, buildings). Does nothing in the game."
    ),
    "연맹 기부·선물": "Alliance donations and gifts",
    "추천 연맹 연구에 자원을 기부하고 연맹 선물(Common, Rare)을 받습니다."
    " 젬은 기부하지 않습니다.": (
        "Gives resources to the recommended alliance research and takes alliance gifts"
        " (Common, Rare). Never gives gems."
    ),
    "모험 캠프 상자": "Adventure camp chest",
    "어드벤처 캠프에 8시간 동안 쌓인 보상을 받습니다.": (
        "Takes what the adventure camp piled up in 8 hours."
    ),
    "트럭 목록 읽기": "Read the truck list",
    "다크 신디케이트의 트럭 목록을 55번 새로고침해 대시보드에 올립니다."
    " 트럭을 보내거나 약탈하지 않습니다.": (
        "Refreshes the Dark Syndicate's truck list 55 times for the dashboard."
        " Never sends or raids a truck."
    ),
    "연맹 센터 읽기": "Read the alliance centers",
    "연맹 센터 3곳으로 지도를 옮겨 그 둘레의 연맹원 시즌 건물을 읽습니다. 보기만 합니다.": (
        "Moves the map to the 3 alliance centers and reads the members' season buildings"
        " around them. Only looks."
    ),
    "순위표 읽기": "Read the rankings",
    "듀얼, 아레나, 연맹원 기여도와 명단, 좀비 시즈 순위 화면을 열어 대시보드에 올립니다.": (
        "Opens the rankings of the duel, the arena, the members' contributions and roster and"
        " the zombie siege, for the dashboard."
    ),
    # -- what an account scan wrote down
    "에너지 100": "100 energy",
    "레이더 이벤트": "Radar events",
    "장비 재료": "Gear materials",
    "첫 줄 펫 스킬이 없음": "No pet skill of the first row",
    "act가 없음": "No acts",
    "연맹이 없음": "Not in an alliance",
    "연맹": "Alliance",
    "시즌": "Season",
    "펫 스킬(첫 줄)": "Pet skills (first row)",
    "영웅 하루 능력": "Heroes' daily abilities",
    "레이더 레벨": "Radar level",
    "있음": "yes",
    "없음": "none",
    "못 읽음 (레이더를 열면 읽힘)": "not read (open the radar and it will be)",
}

# 2026-12-28 — 하이브 새 계획의 모양 목록이 아이폰 화면 밖으로 나가지 않는다

- 증상: 아이폰에서 「새 계획」을 열면 모양 그림이 한 줄에 7개씩 놓이고, 페이지 전체가 옆으로 밀렸다.
- 원인: `.layout-picker`가 `<fieldset>`이면서 그리드였다. Safari(WebKit)는 이런 fieldset의 `auto-fill` 열 수를 실제 너비가 아니라 `max-width: 48rem`에서 센다. 그래서 375px 화면에서도 페이지가 760px이 됐다. Chrome은 제대로 세기 때문에 Chrome의 모바일 화면에서는 보이지 않았다.
- `min-inline-size: 0`이나 `max-width: min(100%, 48rem)`으로는 고쳐지지 않는다(WebKit에서 재 봤다). 그리드를 fieldset 안의 `div`로 옮겼다.
- 폭 문제는 Chrome 모바일 화면만 보고 괜찮다고 하지 말 것. Playwright의 WebKit으로 다시 나왔다.

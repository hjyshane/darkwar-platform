// The guides set: the two boards, the game guide, the map, and finding your
// own records on the event boards. guide.html?set=guides&card=N. Its words
// are in text-guides.js.
//
// What a member can do on each is all these cards show. Writing, pinning and
// filing posts are officers' and admins' (NoticesPanel.tsx, GuidesPanel.tsx,
// BoardBrowser.tsx); a member reads, searches, comments and scraps. The
// translate button exists only in desktop Chrome and Edge
// (contentTranslation.tsx), so no phone is drawn with it. No event board marks
// the reader's own row, so the records card shows how to find it instead.

const TG = window.GUIDE_TEXT_GUIDES[lang];

/** The site's own name for each language, as the translate button prints it
 * (lib/i18n/core.ts LANGUAGES). */
const LANGUAGE_NAME = {
  en: 'English',
  de: 'Deutsch',
  es: 'Español',
  fr: 'Français',
  it: 'Italiano',
  ko: '한국어',
  tr: 'Türkçe',
  vi: 'Tiếng Việt',
  zh: '简体中文',
};

/** One sidebar entry, open, with its screens in a row and one ringed. */
function menuRow(entry, children, pick) {
  return `<div class="screen menu-row">
      <span class="m-entry">${ICON.menu}${entry}</span>
      ${children.map((c) => (c === pick ? `<span class="m-child hl">${esc(label(c))}${tap}</span>` : `<span class="m-child">${esc(label(c))}</span>`)).join('')}
    </div>`;
}

function boardsCard() {
  const c = TG.c1;
  const menu = menuRow(
    esc(label('Guides')),
    ['Notices', 'Alliance guides', 'Game guide'],
    'Alliance guides',
  );
  const cats = ['All', 'Information', 'Strategy', 'Tip'];
  const find = `<div class="screen grow">
      <div class="tabs"><span class="tab-on">${esc(label('On the board'))}</span><span>${esc(label('Archived'))}</span></div>
      <div class="search-in">${ICON.search}<i>${esc(label('Search titles and text'))}</i></div>
      <div class="chips" style="margin-top:.55rem">${cats.map((k, i) => `<span class="chip ${i === 0 ? 'on' : ''}">${esc(label(k))}</span>`).join('')}</div>
    </div>`;
  const comment = `<div class="screen grow">
      <div class="h2">${esc(label('Comments'))} · 3</div>
      <div class="row"><span class="search-in grow"><i>${esc(label('Write a comment'))}</i></span><span class="s-btn">${esc(label('Comment'))}</span></div>
    </div>${ICON.arrow}
    <div class="screen banner">${ICON.bell}<b>${esc(fill('{count} new reply', { count: 1 }))}</b><span class="s-btn ghost">${esc(label('Mark all read'))}</span></div>`;
  const translate = `<span class="s-btn ghost hl">${esc(fill('Translate into {language}', { language: LANGUAGE_NAME[lang] }))}${tap}</span>${ICON.arrow}
    <div class="screen grow"><div class="faint-t">${esc(label('Translated by your browser.'))} <u>${esc(label('Show original'))}</u></div>${grey(14)}<br />${grey(10)}</div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), menu),
      step(2, 'site', prose(c.s2), find),
      step(3, 'site', prose(c.s3), comment),
      step(4, 'site', prose(c.s4), translate),
    ],
    foot: [callout('plain', ICON.pin, prose(c.foot))],
    next: TG.c2.title,
  };
}

/** A score list as the game guide draws it: action, points, bar; ★ on the top two. */
function scoreRows(rows) {
  return rows
    .map(
      ([w, pts, bar, star]) =>
        `<div class="score">${grey(w)}<b>+${pts}</b>${star ? '<span class="star">★</span>' : '<span class="star"></span>'}<span class="bar"><i style="width:${bar}%"></i></span></div>`,
    )
    .join('');
}

function gameGuideCard() {
  const c = TG.c2;
  const soon = (name, at, hours) =>
    `<div class="when"><b>${esc(name)}</b><span>${at}</span><span class="faint-t">${esc(fill('in {time}', { time: fill('{hours} h', { hours }) }))}</span></div>`;
  const strip = `<div class="screen grow whens">${soon(label('Zombie Siege'), '20:00', 3)}${soon('Frankie', '22:00', 5)}${soon('Black Gold', '07:30', 14)}</div>`;
  const now = `<div class="screen grow">
      <div class="tabs"><span class="tab-on">${esc(label('Now'))}</span><span>${esc(label('Alliance events'))}</span><span>Survival Preparedness</span><span>Alliance Duel</span></div>
      ${scoreRows([
        [9, '40,000', 100, true],
        [7, '400', 62, true],
        [10, '300', 40, false],
      ])}
    </div>`;
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const slots = ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00'];
  const today = 2;
  const nowSlot = 3;
  const grid = `<div class="screen grow">
      <table class="week-grid">
        <tr><th>${esc(label('Slot'))}</th>${days.map((d, i) => `<th class="${i === today ? 'today' : ''}">${esc(label(d))}</th>`).join('')}</tr>
        ${slots.map((s, r) => `<tr><td>${s}</td>${days.map((_, i) => `<td class="${i === today && r === nowSlot ? 'cur' : i === today ? 'today' : ''}"><i class="t${(r * 3 + i * 2) % 5}"></i></td>`).join('')}</tr>`).join('')}
      </table>
    </div>`;
  const duel = `<div class="duel-days">
      ${['Mon', 'Tue', 'Wed']
        .map(
          (d, i) => `<div class="screen day ${i === 1 ? 'on' : ''}">
          <div class="day-h"><b>${esc(label(d))}</b> · ${grey(4)}${i === 1 ? `<span class="badge">${esc(label('Today'))}</span>` : ''}</div>
          ${scoreRows([
            [5, i === 1 ? '2,000' : '300', 100, true],
            [4, i === 1 ? '45' : '10', 35, false],
          ])}
        </div>`,
        )
        .join('')}
    </div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), strip),
      step(2, 'site', prose(c.s2), now),
      step(3, 'site', prose(c.s3), grid),
      step(4, 'site', prose(c.s4), duel),
    ],
    foot: [callout('plain', ICON.info, prose(c.foot))],
    next: TG.c3.title,
  };
}

/** A patch of swept bases: dots by alliance, one picked. */
function mapDots() {
  const dots = [
    [12, 14, 'a'],
    [22, 9, 'a'],
    [30, 18, 'a'],
    [18, 26, 'a'],
    [40, 30, 'b'],
    [52, 22, 'b'],
    [60, 34, 'b'],
    [48, 40, 'b'],
    [70, 12, 'c'],
    [80, 20, 'c'],
    [76, 32, 'c'],
    [88, 8, 'c'],
    [34, 42, 'f'],
    [66, 44, 'f'],
    [8, 38, 'f'],
    [92, 40, 'a'],
  ];
  return `<svg class="dots" viewBox="0 0 100 50">${dots
    .map(([x, y, k]) => `<circle class="${k}" cx="${x}" cy="${y}" r="2.6"/>`)
    .join('')}<circle class="pick" cx="52" cy="22" r="4.2"/></svg>`;
}

function mapCard() {
  const c = TG.c3;
  const state = `<div class="screen grow">
      ${selectBox('State', `580 · ${fill('{hours}h ago', { hours: 2 })}`)}
      <div class="faint-t" style="margin-top:.35rem">${esc(fill('{bases} bases · {alliances} alliances', { bases: '1,284', alliances: 96 }))}</div>
    </div>`;
  const search = `<div class="screen grow">
      <div class="search-in">${ICON.search}<i>${esc(label('Player, alliance or X:Y'))}</i></div>
      <div class="tabs" style="margin:.55rem 0 0;border:0"><span class="tab-on">${esc(label('All'))}</span><span>${esc(label('Shield'))}</span><span>${esc(label('No shield'))}</span></div>
    </div>`;
  const base = `<div class="screen map-box">${mapDots()}${tap}</div>${ICON.arrow}
    <div class="screen grow">
      <div class="row-h"><b>${esc(T.sample)}</b> <span class="faint-t">[ABC]</span></div>
      <div class="tiles map3">${tile('Real power', '135M')}${tile('HQ', '30')}${tile('Shield', `🛡 ${esc(fill('{time} left', { time: '5h 12m' }))}`, 'good')}</div>
      <div class="notice ok slim">${ICON.okCircle}<span>${esc(fill('Copied {text}', { text: '#580[X:446 Y:393]' }))}</span></div>
    </div>`;
  const modes = ['Map', 'Territory', 'Plan', 'Plunder'];
  const layers = `<div class="screen grow">
      <div class="pills">${modes.map((m) => (m === 'Plan' ? `<span class="pill on hl">${esc(label(m))}${tap}</span>` : `<span class="pill">${esc(label(m))}</span>`)).join('')}<span class="pill">${esc(label('Layers'))}</span></div>
    </div>${planTiles()}`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), state),
      step(2, 'site', prose(c.s2), search),
      step(3, 'site', prose(c.s3), base),
      step(4, 'site', prose(c.s4), layers),
    ],
    foot: [callout('warn', ICON.warn, prose(c.foot))],
    next: TG.c4.title,
  };
}

/** The Plan mode in small: tiles green where a base stands on its own, red where not. */
function planTiles() {
  const shape = ['.GGG.', 'GGRGG', 'GG.GR', '.GGG.'];
  let cells = '';
  shape.forEach((row, r) => {
    [...row].forEach((ch, col) => {
      if (ch === '.') return;
      cells += `<rect class="${ch === 'G' ? 'on-tile' : 'off-tile'}" x="${col * 10 + 1}" y="${r * 10 + 1}" width="8" height="8" rx="1.5"/>`;
    });
  });
  return `<div class="screen"><svg class="mini plan" viewBox="0 0 50 40">${cells}</svg></div>`;
}

function recordsCard() {
  const c = TG.c4;
  const boards = ['Black Gold', 'Frankie', 'Capital Clash', 'Server Clash', 'Zombie Siege'];
  const strip = `<div class="screen grow">
      <div class="tabs strip">${boards.map((b, i) => `<span class="${i === 1 ? 'tab-on' : ''}">${esc(label(b))}</span>`).join('')}<span>${esc(label('Participation'))}</span></div>
    </div>`;
  const ranks = [
    ['R5', 2],
    ['R4', 12],
    ['R3', 30],
    ['R2', 25],
  ];
  const sort = `<div class="screen grow">
      <div class="chips">${ranks.map(([r, n]) => `<span class="chip ${r === 'R3' ? 'on hl' : ''}">${r} · ${n}${r === 'R3' ? tap : ''}</span>`).join('')}</div>
      <table class="tbl" style="margin-top:.5rem">
        <tr><th class="sorted">${esc(label('Member'))} ▲</th><th>${esc(label('Hit'))}</th><th>${esc(label('Total'))}</th><th>${esc(label('Best'))}</th></tr>
        <tr><td>${grey(6)}</td><td>4</td><td>8.1M</td><td>2.6M</td></tr>
        <tr class="mine"><td><b>${esc(T.sample)}</b></td><td>5</td><td>12.4M</td><td>3.0M</td></tr>
      </table>
    </div>`;
  const periods = ['Season', 'Duel round', 'Week'];
  const part = `<div class="screen grow">
      <div class="tabs">${periods.map((p, i) => `<span class="${i === 0 ? 'tab-on' : ''}">${esc(label(p))}</span>`).join('')}</div>
      <table class="tbl">
        <tr><th>${esc(label('Member'))}</th><th>${esc(label('Duel days'))}</th><th>${esc(label('Donation total'))}</th><th>${esc(label('Season buildings'))}</th></tr>
        <tr class="mine"><td><b>${esc(T.sample)}</b></td><td>34</td><td>612K</td><td>✓</td></tr>
      </table>
    </div>`;
  const find = `<div class="screen grow">
      <div class="find">${ICON.search}<b class="typed">Sur</b><kbd>Ctrl K</kbd></div>
      <div class="pal-h">${esc(label('Players'))}</div>
      <div class="pal-row hl">${ICON.person}<b>${esc(T.sample)}</b><span class="faint-t">#580</span>${tap}</div>
    </div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), strip),
      step(2, 'site', prose(c.s2), sort),
      step(3, 'site', prose(c.s3), part),
      step(4, 'site', prose(c.s4), find),
    ],
    foot: [callout('plain', ICON.info, prose(c.foot))],
    next: null,
  };
}

GUIDE_SETS.guides = [boardsCard, gameGuideCard, mapCard, recordsCard];

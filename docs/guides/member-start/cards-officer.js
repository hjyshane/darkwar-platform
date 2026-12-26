// The officers' set: drawing a hive formation and handing out its tiles, then
// building a Trade Shop war plan in the Merchant builder. guide.html?set=
// officer&card=N. Its words are in text-officer.js.
//
// Both screens are behind `hive.plan` (HivePage.tsx and TradeShopPage.tsx
// `mayPlan`); a member reaching them sees only the live plan, which the tools
// and site sets already cover. Facts the cards lean on, from the code:
// - one live formation per server (hiveFormations.ts makeActive, 0330), one
//   live trade-war plan per level (0393 make_trade_war_plan_live);
// - a member base is 3x3 (hiveFormation.ts BASE_SPAN); filling runs from the
//   inside out and a hand-placed member is pinned (FormationEditor.tsx);
// - auto-build: i5 = HQ 55 almost always on at 12:00 lead, the strongest by
//   squad 1 power go on the expedition, #570 this season (tradeShop.ts);
// - who is usually online is read for officers and admins only.
// inputBox, selectBox and tile are cards-tools.js's; slot and grey are
// cards-site.js's.

const TO = window.GUIDE_TEXT_OFFICER[lang];

/** A formation drawn as squares: B empty base, M a member's, P pinned,
 * A the anchor, S a structure, G where the map last saw a base. */
function hiveGrid(rows, cls = '') {
  const kind = { B: 'tile', M: 'you', P: 'pin', A: 'anchor', S: 'struct', G: 'ghost' };
  let cells = '';
  rows.forEach((row, r) => {
    [...row].forEach((ch, col) => {
      if (!kind[ch]) return;
      cells += `<rect class="${kind[ch]}" x="${col * 10 + 1}" y="${r * 10 + 1}" width="8" height="8" rx="1.5"/>`;
    });
  });
  const w = Math.max(...rows.map((row) => row.length)) * 10;
  return `<svg class="mini hive-grid ${cls}" viewBox="0 0 ${w} ${rows.length * 10}">${cells}</svg>`;
}
const SHAPE = ['..BBB..', '.BBBBB.', 'SBBABBS', '.BBBBB.', '..BBB.G'];
const FILLED = ['..PMM..', '.MMPMM.', 'SMMAMMS', '.MMBMM.', '..MBB..'];

const btn = (key, cls = 'ghost') => `<span class="s-btn ${cls}">${esc(label(key))}</span>`;
const btnTap = (key) => `<span class="s-btn hl">${esc(label(key))}${tap}</span>`;
const tabsOf = (keys, on, ring = false) =>
  `<div class="tabs">${keys.map((k, i) => `<span class="${i === on ? `tab-on${ring ? ' hl' : ''}` : ''}">${esc(label(k))}${i === on && ring ? tap : ''}</span>`).join('')}</div>`;
const teamName = (number, server) => fill('Team {number} · #{server}', { number, server });

function hiveShapeCard() {
  const c = TO.c1;
  const create = `<div class="screen grow">
      <div class="flds">
        ${selectBox('Server', '580')}
        <div class="fld"><span class="fl">${esc(label('Name'))}</span><span class="text-in">${esc(TO.formationName)}</span></div>
        ${inputBox('Frankie x', '512')}${inputBox('y', '300')}
      </div>
      <span class="s-btn hl" style="margin-top:.5rem">${esc(fill('Create on server {server}', { server: 580 }))}${tap}</span>
    </div>`;
  const tabs = `<div class="screen grow">${tabsOf(['Plan', 'Draw the shape', 'Who goes where'], 1, true)}
      <div class="faint-t">${esc(TO.membersSeePlan)}</div>
    </div>`;
  const tools = ['Move a base', 'Fill an area', 'Draw a boundary', 'Erase an area', 'Select'];
  const draw = `<div class="screen grow">
      <div class="tool-row">${tools.map((k, i) => `<span class="pill ${i === 1 ? 'on' : ''}">${esc(label(k))}</span>`).join('')}</div>
      <div class="chips"><span class="chip">${ICON.tools}${esc(label('Shapes to stamp'))} ▾</span><span class="chip">${esc(label('Bear rally'))}</span></div>
    </div>
    <div class="screen">${hiveGrid(SHAPE)}</div>`;
  const save = `<div class="screen">${hiveGrid(SHAPE, 'ring-anchor')}</div>
    <div class="screen grow">
      <div class="faint-t" style="margin-bottom:.55rem">${esc(fill('{count} tiles drawn', { count: 24 }))}</div>
      <div class="btns">${btnTap('Save the shape')}${btn('Discard changes')}</div>
    </div>`;
  return {
    role: TO.role,
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), create),
      step(2, 'site', prose(c.s2), tabs),
      step(3, 'site', prose(c.s3), draw),
      step(4, 'site', prose(c.s4), save),
    ],
    foot: [callout('plain', ICON.info, prose(c.foot))],
    next: TO.c2.title,
  };
}

function hivePeopleCard() {
  const c = TO.c2;
  const fillIn = `<div class="screen grow">
      <div class="flds">${selectBox('Fill in order of', label('Power, strongest first'))}</div>
      <div class="btns" style="margin-top:.5rem">${btnTap('Fill the empty tiles')}${btn('Empty every tile')}</div>
    </div>
    <div class="screen">${hiveGrid(FILLED)}</div>`;
  const rows = [
    ['1', '#580[X:512 Y:303]', T.sample, true],
    ['1', '#580[X:509 Y:300]', null, false],
    ['2', '#580[X:506 Y:306]', null, false],
  ];
  const pins = `<div class="screen grow">
      <div class="btns">${btnTap('Pin R4 and R5')}${btn('Pin every filled tile')}</div>
      <div class="faint-t" style="margin:.55rem 0 .35rem">${esc(fill('{pinned} of {count} filled tiles pinned', { pinned: 6, count: 24 }))}</div>
      <table class="tbl">
        <tr><th>${esc(label('Ring'))}</th><th>${esc(label('Teleport to'))}</th><th>${esc(label('Member'))}</th><th>${esc(label('Pin'))}</th></tr>
        ${rows.map(([ring, at, who, on]) => `<tr><td>${ring}</td><td class="mono">${at}</td><td>${who ? `<b>${esc(who)}</b>` : grey(5)}</td><td>${on ? tick : untick}</td></tr>`).join('')}
      </table>
    </div>`;
  const check = `<div class="notice warn grow">${ICON.warn}<span class="grow">${slot('{members} — nobody has told them where to go', 'members', `<b>${esc(fill('{count} members not placed', { count: 3 }))}</b>`)}</span></div>
    <div class="screen">${btnTap('Save')}</div>`;
  const live = `<div class="screen">
      <div class="btns">${btnTap('Make this the live plan')}${btn('Copy the list')}</div>
    </div>${ICON.arrow}
    <div class="screen grow hive-list">${T.sample} #580[X:512 Y:303]<br>${grey(5)} #580[X:509 Y:300]<br>${grey(6)} #580[X:506 Y:306]</div>`;
  return {
    role: TO.role,
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), fillIn),
      step(2, 'site', prose(c.s2), pins),
      step(3, 'site', prose(c.s3), check),
      step(4, 'site', prose(c.s4), live),
    ],
    foot: [callout('warn', ICON.warn, prose(c.foot))],
    next: TO.c3.title,
  };
}

function merchantBuildCard() {
  const c = TO.c3;
  const levels = ['Level 1 · Monday', 'Level 2 · Wednesday', 'Level 3 · Friday'];
  const start = `<div class="screen grow">
      ${tabsOf(levels, 1)}
      <div class="flds">
        <div class="fld"><span class="fl">${esc(label('New plan'))}</span><span class="text-in faint-in">${esc(label('Name (optional)'))}</span></div>
        <span class="s-btn hl">${esc(label('Start a new plan'))}${tap}</span>
      </div>
    </div>`;
  const usual = `<div class="screen grow">
      <div class="flds">${selectBox('War date', '12-17')}<span class="faint-t or">${esc(fill("{count} can't come", { count: 2 }))}</span>${btnTap('Use the usual teams')}</div>
      <div class="tabs strip" style="margin-top:.5rem"><span>${esc(teamName(1, 570))}</span><span>${esc(teamName(2, 570))}</span><span>${esc(teamName(3, 580))}</span><span>…</span></div>
    </div>`;
  const team = (n, server, people, power) =>
    `<div class="team-tab"><b>${esc(teamName(n, server))}</b><small>${grey(4)} <span class="badge i5">i5</span></small><small>${esc(fill('{count} people', { count: people }))} · ${power}</small></div>`;
  const build = `<div class="screen">${btnTap('Auto-build')}</div>${ICON.arrow}
    <div class="screen grow team-tabs">${team(1, 570, 12, '1.4B')}${team(2, 570, 12, '1.3B')}<span class="faint-t">…</span></div>`;
  const marks = [
    ['◎ Almost always', 31, true],
    ['○ Often', 18, false],
    ['△ Sometimes', 9, false],
    ['× Rarely', 6, false],
  ];
  const members = `<div class="screen grow">
      <div class="h2">${esc(fill('Members ({count})', { count: 84 }))}</div>
      <div class="chips">${marks.map(([k, n, on]) => `<span class="chip ${on ? 'on' : ''}">${esc(label(k))} · ${n}</span>`).join('')}<span class="chip">i5</span><span class="chip">${esc(label('Not in a team'))}</span><span class="chip">${esc(label("Can't come"))}</span></div>
      <table class="tbl" style="margin-top:.5rem">
        <tr><th>${esc(label('Member'))}</th><th>${esc(label('At the war hour'))}</th><th>${esc(label('Squad 1 power'))}</th><th>${esc(label('Team'))}</th></tr>
        <tr><td><b>${esc(T.sample)}</b> <span class="badge i5">i5</span></td><td>${esc(label('◎ Almost always'))}</td><td>58M</td><td><span class="select">${esc(teamName(1, 570))} ▾</span></td></tr>
        <tr><td>${grey(5)}</td><td>${esc(label('△ Sometimes'))}</td><td>31M</td><td><span class="select hl">— ▾${tap}</span></td></tr>
      </table>
    </div>`;
  return {
    role: TO.role,
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), start),
      step(2, 'site', prose(c.s2), usual),
      step(3, 'site', prose(c.s3), build),
      step(4, 'site', prose(c.s4), members),
    ],
    foot: [callout('plain', ICON.info, prose(c.foot))],
    next: TO.c4.title,
  };
}

function merchantLiveCard() {
  const c = TO.c4;
  const shop = `<div class="screen grow">
      <div class="tabs strip"><span class="tab-on">${esc(teamName(1, 570))}</span><span>${esc(teamName(2, 570))}</span><span>${esc(teamName(3, 580))}</span></div>
      <div class="flds" style="margin-top:.5rem">${inputBox('Server', '570')}${selectBox('Trade Shop', fill('Shop {number} · {x}, {y}', { number: 2, x: 537, y: 748 }), 'hl')}${inputBox('Shop X', '537')}${inputBox('Shop Y', '748')}</div>
    </div>`;
  const seat = (spot, who, leader, ring = false) =>
    `<tr><td><span class="select ${ring ? 'hl' : ''}">${esc(spot)} ▾${ring ? tap : ''}</span></td><td>${who}</td><td><span class="s-check small">${leader ? tick : untick}${esc(label('Leader'))}</span></td></tr>`;
  const spots = `<div class="screen grow">
      <table class="tbl">
        <tr><th>${esc(label('Spot'))}</th><th>${esc(label('Member'))}</th><th>${esc(label('Leader'))}</th></tr>
        ${seat(fill('Inner {number}', { number: 1 }), `<b>${esc(T.sample)}</b>`, true)}
        ${seat(fill('Outer {number}', { number: 3 }), grey(5), false, true)}
        ${seat(label('Standing by'), grey(6), false)}
      </table>
    </div>`;
  const check = `<div class="notice warn grow">${ICON.warn}<span class="grow">${esc(fill("Placed but can't come on {date}: {names}", { date: '12-17', names: T.sample }))}</span></div>
    <div class="screen">${btnTap('Save')}</div>`;
  const live = `<div class="screen">
      <div class="btns">${btnTap('Make live')}${btn('Copy all coordinates')}</div>
    </div>${ICON.arrow}
    <div class="notice ok grow">${ICON.okCircle}<span>${esc(label('Live — members are reading this plan.'))}</span></div>`;
  return {
    role: TO.role,
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), shop),
      step(2, 'site', prose(c.s2), spots),
      step(3, 'site', prose(c.s3), check),
      step(4, 'site', prose(c.s4), live),
    ],
    foot: [callout('warn', ICON.warn, prose(c.foot))],
    next: null,
  };
}

GUIDE_SETS.officer = [hiveShapeCard, hivePeopleCard, merchantBuildCard, merchantLiveCard];

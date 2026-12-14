// The tools set: the planner, the two quick calculators, the siege simulator
// and the Merchant builder, as a member uses them. guide.html?set=tools&card=N.
// Its words are in text-tools.js.
//
// Every card names only what a member can reach. Officers' controls are left
// out on purpose: saving the siege plan and its members (SiegeSimPage.tsx,
// `mayEdit` = data.enter), building trade-war plans (TradeShopPage.tsx,
// `mayPlan` = hive.plan), and entering another member's levels by hand
// (planner accounts.ts, data.enter). The officers' own set is separate.

const TT = window.GUIDE_TEXT_TOOLS[lang];

/** A label over a box with something typed in it. */
function inputBox(key, value, cls = '') {
  return `<div class="fld ${cls}"><span class="fl">${esc(label(key))}</span><span class="num-in">${esc(value)}</span></div>`;
}
/** A label over a drop-down showing its value. */
function selectBox(key, value, cls = '') {
  return `<div class="fld ${cls}"><span class="fl">${esc(label(key))}</span><span class="select">${esc(value)} ▾</span></div>`;
}
/** A figure tile: a label over a big value. */
function tile(key, value, cls = '') {
  return `<div class="tile ${cls}"><span class="fl">${esc(label(key))}</span><b>${value}</b></div>`;
}

function plannerCard() {
  const c = TT.c1;
  const account = `<div class="screen grow">
      <div class="h2">${esc(label('Material planner'))}</div>
      <div class="flds">${selectBox('Account', T.sample)}<span class="or">/</span>${selectBox('Enter by hand', label('Pick a character…'), 'hl')}</div>
    </div>`;
  const kinds = ['Buildings', 'Research', 'Heroes', 'Vehicle', 'Pets'];
  const raise = `<div class="screen grow">
      <div class="tabs">${kinds.map((k, i) => `<span class="${i === 0 ? 'tab-on' : ''}">${esc(label(k))}</span>`).join('')}</div>
      <div class="pick-row">${grey(9)}<span class="select hl">→ 31 ▾${tap}</span></div>
      <div class="chips"><span class="chip">${grey(5)} 30 → 31 ✕</span><span class="chip">${grey(4)} 25 → 27 ✕</span></div>
    </div>`;
  const rows = [
    ['1.2M', '900K', '300K'],
    ['860K', '1.1M', '—'],
  ];
  const takes = `<div class="screen grow">
      <table class="tbl">
        <tr><th>${esc(label('Material'))}</th><th>${esc(label('Needed'))}</th><th>${esc(label('Have'))}</th><th>${esc(label('Missing'))}</th></tr>
        ${rows.map(([need, have, miss]) => `<tr><td>${ICON.coins}${grey(4)}</td><td>${need}</td><td>${have}</td><td class="${miss === '—' ? 'good' : 'bad'}">${miss}</td></tr>`).join('')}
      </table>
    </div>`;
  const save = `<div class="screen">
      <div class="fld"><span class="fl">${esc(label('Plan name'))}</span><span class="text-in">${esc(TT.planName)}</span></div>
      <span class="s-btn hl">${esc(label('Save plan'))}${tap}</span>
    </div>${ICON.arrow}
    <div class="notice ok grow">${ICON.okCircle}<span>${slot('Saved. It is under {link}.', 'link', `<u>${esc(label('My account → Plans'))}</u>`)}</span></div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), account),
      step(2, 'site', prose(c.s2), raise),
      step(3, 'site', prose(c.s3), takes),
      step(4, 'site', prose(c.s4), save),
    ],
    foot: [callout('plain', ICON.info, prose(c.foot))],
    next: TT.c2.title,
  };
}

/* formatWait (calculator/wait.ts) prints "2d 2h" in every language. */
function quickCalcCard() {
  const c = TT.c2;
  const wait = `<div class="screen grow flds">
      ${inputBox('Output per hour', '1,200')}
      ${inputBox('Current amount', '40,000')}
      ${inputBox('Amount needed to upgrade', '100,000')}
    </div>`;
  const result = `<div class="screen big-result">${ICON.clock}<span class="fl">${esc(label('Time to wait'))}</span><b>2d 2h</b></div>`;
  const monster = `<div class="screen grow flds">
      ${selectBox('Monster', `Booze Brute · ${label('rally')}`)}
      ${selectBox('Level', fill('Lv.{level}', { level: 52 }))}
      ${inputBox('Your virus resistance', '8,500', 'hl')}
    </div>`;
  const verdict = `<div class="screen grow">
      <div class="tiles">
        ${tile('Required', '9,700')}
        ${tile('Shortfall', '1,200', 'bad')}
        ${tile('Your damage', '−99.0%', 'bad')}
        ${tile('Monster damage', '+24000.0%', 'bad')}
      </div>
      <div class="notice warn">${ICON.warn}<span class="grow">${esc(label('Insufficient resistance. Certain defeat.'))}</span></div>
    </div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), wait),
      step(2, 'site', prose(c.s2), result),
      step(3, 'site', prose(c.s3), monster),
      step(4, 'site', prose(c.s4), verdict),
    ],
    foot: [callout('plain', ICON.info, prose(c.foot))],
    next: TT.c3.title,
  };
}

/* A member reads the officers' saved plan and may plan on screen, but saving
 * the alliance's plan is data.enter (SiegeSimPage.tsx mayEdit). My siege
 * squads shows only when the reader's linked character is one of the
 * simulator's members (0390). */
function siegeCard() {
  const c = TT.c3;
  const presets = `<div class="screen grow btns">
      <span class="s-btn ghost">${esc(label('Best for the alliance'))}</span>
      <span class="s-btn ghost">${esc(label('Each member for themselves'))}</span>
      <span class="s-btn ghost">${esc(label('Send nothing'))}</span>
      <span class="s-btn hl">${esc(label('Saved plan'))}${tap}</span>
    </div>`;
  const team = (hero) => fill('{hero} team', { hero });
  const plan = `<div class="screen grow">
      <div class="search-in hl" style="margin-bottom:.55rem">${ICON.search}<b>${esc(T.sample)}</b>${tap}</div>
      <div class="row-h">▾ <b>${esc(T.sample)}</b> <span class="faint-t">${esc(fill('Garrison {cp} · up to {count} out', { cp: '2.50G', count: 3 }))}</span></div>
      <table class="tbl">
        <tr><th>${esc(label('Lineup'))}</th><th>${esc(label('Waves 1–20'))}</th><th>${esc(label('Waves 21–25'))}</th></tr>
        <tr><td>${esc(team('Darian'))}</td><td><span class="select">${grey(4)} ▾</span></td><td><span class="select">${esc(label('Stay home'))} ▾</span></td></tr>
        <tr><td>${esc(team('Rosa'))}</td><td><span class="select">${esc(label('Stay home'))} ▾</span></td><td><span class="select">${grey(4)} ▾</span></td></tr>
      </table>
    </div>`;
  const squads = `<div class="screen grow">
      <div class="flds">${inputBox('Garrison', '2.5')}${inputBox('All squads out', '1.2')}${selectBox('Out at once', '3')}</div>
      <div class="flds squad"><b>${esc(team('Darian'))}</b>${inputBox('CP', '2.0')}<div class="fld"><span class="fl">${esc(label('Heroes'))}</span><span class="text-in">Darian, Lan</span></div><span class="s-btn hl">${esc(label('Save my squads'))}${tap}</span></div>
    </div>`;
  const best = `<div class="screen">${selectBox('Member', T.sample)}<span class="s-btn hl" style="margin-top:.5rem">${esc(label('Find my best'))}${tap}</span></div>${ICON.arrow}
    <div class="notice ok grow">${ICON.okCircle}<span>${esc(fill('Now {now}. Best {best}.', { now: '41,200', best: '48,900' }))}</span></div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), presets),
      step(2, 'site', prose(c.s2), plan),
      step(3, 'site', prose(c.s3), squads, prose(c.s3note)),
      step(4, 'site', prose(c.s4), best),
    ],
    foot: [callout('warn', ICON.warn, prose(c.foot))],
    next: TT.c4.title,
  };
}

/* What a member is shown (TradeShopPage.tsx MemberView): the wars they cannot
 * make, then the live plan's team and spot. Building plans is hive.plan. */
function merchantCard() {
  const c = TT.c4;
  const wars = [
    ['12-15', 'Level 1 · Monday', false],
    ['12-17', 'Level 2 · Wednesday', true],
    ['12-19', 'Level 3 · Friday', false],
  ];
  const absent = `<div class="screen grow">
      <div class="h2">${esc(label("Wars you can't make"))}</div>
      <table class="tbl">
        <tr><th>${esc(label('War'))}</th><th>${esc(T.sample)}</th></tr>
        ${wars.map(([d, k, on]) => `<tr><td>${d} · ${esc(label(k))}</td><td><span class="s-check ${on ? 'hl' : ''}">${on ? tick : untick}${esc(label("Can't come"))}${on ? tap : ''}</span></td></tr>`).join('')}
      </table>
    </div>`;
  const levels = ['Level 1 · Monday', 'Level 2 · Wednesday', 'Level 3 · Friday'];
  const spot = `<div class="screen grow">
      <div class="tabs">${levels.map((k, i) => `<span class="${i === 1 ? 'tab-on' : ''}">${esc(label(k))}</span>`).join('')}</div>
      <div class="spot">${esc(fill('{name}: {team}, {spot}', { name: T.sample, team: fill('Team {number} · #{server}', { number: 1, server: 580 }), spot: fill('Inner {number}', { number: 3 }) }))} <span class="badge">${esc(label('Leader'))}</span></div>
    </div>`;
  const copy = `<div class="screen"><span class="coord sm">#580[X:537 Y:750]</span> <span class="s-btn ghost hl">${esc(label('Copy'))}${tap}</span></div>${ICON.arrow}
    <div class="notice ok">${ICON.okCircle}<span>${esc(label('Copied'))}</span></div>`;
  const seats = [
    fill('Inner {number}', { number: 1 }),
    fill('Inner {number}', { number: 2 }),
    fill('Outer {number}', { number: 1 }),
  ];
  const team = `<div class="screen grow">
      <div class="tabs"><span class="tab-on">${esc(fill('Team {number} · #{server}', { number: 1, server: 580 }))}</span><span>${esc(fill('Team {number} · #{server}', { number: 2, server: 580 }))}</span></div>
      ${seats.map((s) => `<div class="seat"><span class="dt">${esc(s)}</span>${grey(7)}</div>`).join('')}
      <span class="s-btn ghost hl" style="margin-top:.45rem">${esc(label('Copy coordinates'))}${tap}</span>
    </div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), absent),
      step(2, 'site', prose(c.s2), spot),
      step(3, 'site', prose(c.s3), copy),
      step(4, 'site', prose(c.s4), team),
    ],
    foot: [callout('plain', ICON.info, prose(c.foot))],
    next: null,
  };
}

GUIDE_SETS.tools = [plannerCard, quickCalcCard, siegeCard, merchantCard];

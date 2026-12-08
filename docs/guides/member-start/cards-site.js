// The website set: getting in, Home and the hive tile, event alarms, the
// calculator. guide.html?set=site&card=N. Its words are in text-site.js.

const S = window.GUIDE_TEXT_SITE[lang];

/** A label whose {name} placeholder becomes a piece of markup (a time, a bar). */
function slot(key, name, html) {
  const [before, after = ''] = label(key).split(`{${name}}`);
  return `${esc(before)}${html}${esc(after)}`;
}
const grey = (width) => `<span class="grey" style="width:${width}rem"></span>`;
/** The other set's first card, named where the site set points to it. */
const linkCardName = () => `«${T.c1.title}»`;

function startCard() {
  const c = S.c1;
  const create = `<div class="screen alt">${esc(label('No account yet?'))}
      <span class="linklike hl">${esc(label('Create one'))}${tap}</span>
      <span class="prov">D</span><span class="prov">G</span>
    </div>`;
  const join = `<div class="screen grow">
      <div class="s-title">${esc(label('Join your alliance'))}</div>
      <div class="codes"><span class="code"></span><span class="code"></span></div>
      <div class="field">${esc(label('Your character'))} <span class="select">${esc(T.sample)} ▾</span></div>
      <span class="s-btn">${esc(label('Join'))}</span>
    </div>`;
  const bar = `<div class="screen topbar grow">
      <span class="icon-btn">${ICON.menu}</span>
      <span class="find">${ICON.search}<span class="find-text">${esc(label('Find a screen, player or alliance'))}</span><kbd>Ctrl K</kbd></span>
      <span class="icon-btn q hl">?${tap}</span>
    </div>`;
  const names = [
    'English',
    '한국어',
    'Français',
    'Türkçe',
    'Italiano',
    'Español',
    'Deutsch',
    '简体中文',
    'Tiếng Việt',
  ];
  const own = { en: 0, ko: 1, fr: 2, tr: 3, it: 4, es: 5, de: 6, zh: 7, vi: 8 }[lang];
  const langs = `<div class="langs">${names.map((n, i) => `<span class="${i === own ? 'on' : ''}">${esc(n)}</span>`).join('')}</div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1.replace('{card}', linkCardName())), signinMock()),
      step(2, 'site', prose(c.s2), create),
      step(3, 'site', prose(c.s3), join),
      step(4, 'site', prose(c.s4), bar),
    ],
    foot: [callout('plain', ICON.globe, `${prose(c.lang)}${langs}`)],
    next: S.c2.title,
  };
}

/** A small formation: the tiles in use, and one picked out as yours. */
function miniPlan() {
  const shape = ['..###..', '.#####.', '###H###', '.##Y##.', '..###..'];
  let cells = '';
  shape.forEach((row, r) => {
    [...row].forEach((ch, col) => {
      if (ch === '.') return;
      const cls = ch === 'Y' ? 'you' : ch === 'H' ? 'hq' : 'tile';
      cells += `<rect class="${cls}" x="${col * 10 + 1}" y="${r * 10 + 1}" width="8" height="8" rx="1.5"/>`;
    });
  });
  return `<svg class="mini" viewBox="0 0 70 50">${cells}</svg>`;
}

function homeCard() {
  const c = S.c2;
  const head = `<div class="screen grow">
      <div class="home-h">${esc(label('Home'))}</div>
      <div class="meta">${esc(T.sample)} · ${esc(fill('Server {server}', { server: '580' }))} · ${esc(fill('{time} server time', { time: '14:05' }))} · ${esc(fill('{time} your time', { time: '23:05' }))}</div>
    </div>`;
  const hive = `<div class="screen grow hive">
      <div class="hive-top">${esc(label('Hive move'))} · ${grey(5)} <span class="badge">${esc(label('Plan live'))}</span></div>
      <div class="hive-body"><div class="coord">#580[X:512 Y:300]</div>${miniPlan()}</div>
      <div class="row"><span class="s-btn hl">${esc(label('Copy coordinates'))}${tap}</span><span class="s-btn ghost">${esc(label('See the plan'))}</span></div>
    </div>`;
  const notLive = `<div class="notice warn" style="flex:1">${ICON.warn}<span class="grow">${esc(label('This plan is not live yet — wait for the officer to say so before you teleport.'))}</span></div>`;
  const week = `<div class="screen grow week">
      <div class="wk-h">${esc(label('This week'))}</div>
      <div class="wk-row"><span class="dt">${esc(label('Today'))}</span>${grey(11)}</div>
      <div class="wk-row"><span class="dt">Black Gold</span><span>${slot('{time} your time', 'time', '<b>07:30</b>')}</span></div>
      <div class="wk-row"><span class="dt"></span><span class="hl obj">${slot('Your objective: {objective}.', 'objective', grey(6))}</span></div>
    </div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), head),
      step(2, 'site', prose(c.s2), hive),
      step(3, 'site', prose(c.s3), notLive),
      step(4, 'site', prose(c.s4), week),
    ],
    foot: [callout('plain', ICON.pin, prose(c.foot))],
    next: S.c3.title,
  };
}

function alarmsCard() {
  const c = S.c3;
  const row = (name, time, sent) => `<div class="alarm">
      <div><b>${esc(name)}</b><div class="when">${esc(fill('{time} your time', { time }))}</div></div>
      <div class="chips"><span class="chip ${sent ? 'sent' : ''}">12h${sent ? ' ✓' : ''}</span><span class="chip">1h</span><span class="chip">5m</span></div>
    </div>`;
  const list = `<div class="screen grow">
      <div class="tabs"><span>Black Gold</span><span>Frankie</span><span class="tab-on">${esc(label('Alarms'))}</span></div>
      ${row('Black Gold', '14:00', true)}${row('Frankie', '21:30', false)}
    </div>`;
  const zone = `<div class="screen"><span class="select hl">${ICON.globe} ${esc(S.zone)} ▾${tap}</span></div>`;
  const times = ['3 h before', '1 h before', '30 min before', '10 min before', 'When it ends'];
  const on = [true, false, true, false, true];
  const shield = accountPath(
    'Shield alerts',
    `<div><span class="s-btn ghost">${esc(label('Connect Discord'))}</span></div>
      <div class="ticks">${times.map((k, i) => `<span class="s-check">${on[i] ? tick : untick}${esc(label(k))}</span>`).join('')}</div>
      <span class="s-btn ghost">${esc(label('Send a test'))}</span>`,
  );
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), list, esc(c.s1note)),
      step(2, 'site', prose(c.s2), zone),
      step(3, 'site', prose(c.s3)),
      step(4, 'site', prose(c.s4), shield),
    ],
    foot: [
      callout(
        'plain',
        ICON.bell,
        esc(
          label(
            'Before one of your characters’ shield ends, the alliance Discord channel mentions you. The shield time is read from the map, so it is only as fresh as the last time the base was seen.',
          ),
        ),
      ),
    ],
    next: S.c4.title,
  };
}

function calculatorCard() {
  const c = S.c4;
  const pick = `<div class="screen grow">
      <div class="tabs"><span class="tab-on">${esc(label('Upgrade cost'))}</span><span>${esc(label('Resource wait time'))}</span></div>
      <div class="calc-row"><span class="search-in">${ICON.search}<i>${esc(label('Name, English or Korean'))}</i></span><span class="lv">28</span>→<span class="lv">29</span></div>
    </div>`;
  const buffs = `<div class="screen buffs">
      <div class="buff">${esc(label('Speed bonus %'))}<span class="num-in">45</span></div>
      <div class="buff">${esc(label('Cost reduction %'))}<span class="num-in">10</span></div>
    </div>${ICON.arrow}
    <div class="screen grow totals">
      <div class="h2">${esc(label('Totals'))}</div>
      <div class="tot">${ICON.coins}<b>1.2M</b>${ICON.coins}<b>860K</b></div>
      <div class="tot">${ICON.clock}<b>${esc(S.dur)}</b></div>
    </div>`;
  const adv = `<div class="screen">
      <div class="adv">▾ ${esc(label('Advanced'))}</div>
      <div class="s-check hl" style="display:inline-flex">${tick}${esc(label('Include what it needs first'))}${tap}</div>
    </div>`;
  const share = `<span class="s-btn ghost hl">${esc(label('Copy link'))}${tap}</span>${ICON.arrow}<div class="notice ok">${ICON.okCircle}<span>${esc(label('Copied'))}</span></div>`;
  return {
    title: c.title,
    sub: c.sub,
    steps: [
      step(1, 'site', prose(c.s1), pick),
      step(2, 'site', prose(c.s2), buffs),
      step(3, 'site', prose(c.s3), adv),
      step(4, 'site', prose(c.s4), share),
    ],
    foot: [callout('plain', ICON.tools, prose(c.foot))],
    next: null,
  };
}

GUIDE_SETS.site = [startCard, homeCard, alarmsCard, calculatorCard];

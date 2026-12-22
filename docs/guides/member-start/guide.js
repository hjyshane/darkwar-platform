// What every card shares: icons, the chip prose, the step frame, the page
// around the steps, and the fit to 1920 px. The cards themselves are in
// cards-account.js and cards-site.js, which add their set to GUIDE_SETS.

const ICON = {
  site: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/></svg>',
  game: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2.5" y="7" width="19" height="11" rx="5"/><path d="M7.5 10.5v4M5.5 12.5h4"/><circle cx="15.5" cy="11.5" r="1" fill="currentColor"/><circle cx="18" cy="13.8" r="1" fill="currentColor"/></svg>',
  arrow:
    '<svg class="arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h13M13 6l6 6-6 6"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  okCircle:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5v.2"/></svg>',
  shield:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.6-3.4 8.2-8 9-4.6-.8-8-4.4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
  clock:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.2"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8"/></svg>',
  qr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3M21 14v7h-7M17.5 17.5h.1"/></svg>',
  person:
    '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8.5" r="4.2"/><path d="M3.8 21c.9-4.4 4.2-6.6 8.2-6.6s7.3 2.2 8.2 6.6z"/></svg>',
  calendar:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4M9 15l2 2 4-4"/></svg>',
  tasks:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6.5l1.6 1.6L8.5 5M4 12.5l1.6 1.6L8.5 11M4 18.5l1.6 1.6L8.5 17M11.5 7h8.5M11.5 13h8.5M11.5 19h8.5"/></svg>',
  gift: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="8.5" width="17" height="4" rx="1"/><path d="M5 12.5v8h14v-8M12 8.5v12M12 8.5C10.5 5 7 4.5 7 6.6S10 8.5 12 8.5zM12 8.5c1.5-3.5 5-4 5-1.9S14 8.5 12 8.5z"/></svg>',
  coins:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><ellipse cx="9" cy="7" rx="5.5" ry="2.5"/><path d="M3.5 7v4c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5V7"/><ellipse cx="15" cy="15" rx="5.5" ry="2.5"/><path d="M9.5 15v3.5C9.5 19.9 12 21 15 21s5.5-1.1 5.5-2.5V15"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  search:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5l5 5"/></svg>',
  globe:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 3 2.8 15 0 18M12 3c-2.8 3-2.8 15 0 18"/></svg>',
  bell: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/></svg>',
  link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>',
  tools:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8.5 7h7M8.5 11h1.5M12 11h1.5M15.5 11h.1M8.5 14.5h1.5M12 14.5h1.5M15.5 14.5v3M8.5 18h1.5M12 18h1.5"/></svg>',
};

const GUIDE_SETS = {};
const params = new URLSearchParams(location.search);
const LANGS = Object.keys(window.GUIDE_TEXT);
const lang = LANGS.includes(params.get('lang')) ? params.get('lang') : 'en';
const T = window.GUIDE_TEXT[lang];
const L = window.GUIDE_LABELS?.[lang] || {};
document.documentElement.lang = lang === 'zh' ? 'zh-Hans' : lang;

function esc(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}
/** A dashboard label in this language (the English key when a catalog lacks it). */
function label(key) {
  return L[key] || key;
}
/** Guide prose with [[site label]] and {{game label}} turned into chips.
 * A Korean particle or a punctuation mark right after a chip stays on its
 * line ("[[...]]을", "[[...]]."), never alone at the start of the next. */
function prose(s) {
  const chip = (m) =>
    m.startsWith('[[')
      ? `<span class="ui">${esc(label(m.slice(2, -2)))}</span>`
      : `<span class="gm">${esc(T.game[m.slice(2, -2)])}</span>`;
  return s
    .split(
      /(\[\[.+?\]\][가-힣]{0,3}[.,:;!?)）。，：、]?|\{\{\w+\}\}[가-힣]{0,3}[.,:;!?)）。，：、]?)/,
    )
    .map((part, i) => {
      // French spaces its ; : ? ! — never let one open a line alone.
      if (i % 2 === 0) return esc(part).replace(/ ([;:?!])/g, ' $1');
      const m = part.match(/^(\[\[.+?\]\]|\{\{\w+\}\})(.*)$/);
      return `<span class="nw">${chip(m[1])}${esc(m[2])}</span>`;
    })
    .join('');
}
/** A label with its {placeholder} filled in. */
function fill(key, values) {
  return Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), label(key));
}

/** Decorative QR: finder squares plus seeded noise. Not a real code. */
function fakeQr(px, seed) {
  const n = 21;
  let x = seed;
  const rnd = () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return x / 2147483648;
  };
  const finder = (r, c) => r < 8 && c < 8;
  const isFinder = (r, c) => finder(r, c) || finder(r, n - 1 - c) || finder(n - 1 - r, c);
  let cells = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!isFinder(r, c) && rnd() < 0.47) cells += `M${c} ${r}h1v1h-1z`;
    }
  }
  const eye = (r, c) => `M${c} ${r}h7v7h-7zM${c + 1} ${r + 1}v5h5v-5zM${c + 2} ${r + 2}h3v3h-3z`;
  const eyes = eye(0, 0) + eye(0, n - 7) + eye(n - 7, 0);
  return `<div class="qr"><svg width="${px}" height="${px}" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path fill="#15161a" fill-rule="evenodd" d="${eyes}${cells}"/></svg></div>`;
}

const tap = '<span class="tap"></span>';
const tick = `<span class="box on">${ICON.check}</span>`;
const untick = '<span class="box"></span>';

function step(n, kind, say, mock = '', aside = '') {
  // Where the step happens. Dark War and Discord are names, never translated.
  const place = { game: `${ICON.game} Dark War`, discord: `${ICON.bell} Discord` }[kind];
  const where = `<div class="where">${place ?? `${ICON.site} ${esc(T.site)}`}</div>`;
  const cls = kind === 'game' ? 'step in-game' : kind === 'result' ? 'step result' : 'step';
  const badge = kind === 'result' ? ICON.check.replace('<svg', '<svg width="30" height="30"') : n;
  return `<section class="${cls}">
    <div class="num">${badge}</div>
    <div>
      ${kind === 'result' ? '' : where}
      <p class="say">${say}</p>
      ${mock ? `<div class="mock">${mock}</div>` : ''}
      ${aside ? `<p class="aside">${aside}</p>` : ''}
    </div>
  </section>`;
}

function callout(kind, icon, html) {
  return `<div class="callout ${kind}">${icon}<div>${html}</div></div>`;
}

/** The sign-in card, with "Sign in with the game" ringed. */
function signinMock() {
  return `<div class="screen">
      <div class="s-title">${esc(label('Sign In'))}</div>
      <div class="s-input"></div><div class="s-input"></div>
      <div class="s-btn dim">${esc(label('Sign In'))}</div><br />
      <div class="s-summary hl">▸ ${esc(label('Sign in with the game'))}${tap}</div>
    </div>`;
}

/** My account (sidebar foot) › Manage account › one section. */
function accountPath(section, body) {
  return `<div class="screen path">
    <div class="side">
      <div class="bar"></div><div class="bar" style="width:5rem"></div><div class="bar" style="width:5.8rem"></div>
      <div class="me hl">${esc(label('My account'))}${tap}</div>
    </div>
    <div class="main">
      <div class="tabs"><span class="faint"></span><span class="faint"></span><span class="tab-on">${esc(label('Manage account'))}</span></div>
      <div class="h2">${esc(label(section))}</div>
      ${body}
    </div>
  </div>`;
}

function render() {
  const setName = Object.hasOwn(GUIDE_SETS, params.get('set')) ? params.get('set') : 'account';
  const cards = GUIDE_SETS[setName];
  const asked = Number(params.get('card'));
  const cardNo = Number.isInteger(asked) && asked >= 1 && asked <= cards.length ? asked : 1;
  const content = cards[cardNo - 1]();
  const bars = cards
    .map((_, i) => `<i class="${i + 1 === cardNo ? 'on' : i + 1 < cardNo ? 'done' : ''}"></i>`)
    .join('');
  // No address anywhere: every alliance's dashboard has its own.
  const right = content.next
    ? `<span class="next">${esc(T.next)} ${cardNo + 1} · ${esc(content.next)} →</span>`
    : '<span></span>';
  document.getElementById('card').innerHTML = `
    <div class="top">
      <div class="brand"><b>${esc(label('Dark War dashboard'))}</b>${content.role ? `<span class="role">${esc(content.role)}</span>` : ''}</div>
      ${cards.length > 1 ? `<div class="index"><b>${cardNo}</b> / ${cards.length}</div>` : ''}
    </div>
    <div class="progress">${bars}</div>
    <h1>${esc(content.title)}</h1>
    <p class="sub">${esc(content.sub)}</p>
    <div class="steps">${content.steps.join('')}</div>
    <div class="foot">${content.foot.join('')}
      <div class="bottom"><span>${esc(label('Dark War dashboard'))}</span>${right}</div>
    </div>`;
}

/** Shrink everything (it is all rem) until the card fits 1920 px. */
function fit() {
  const card = document.getElementById('card');
  const root = document.documentElement;
  let size = 24;
  root.style.fontSize = `${size}px`;
  card.style.minHeight = '0';
  while (card.scrollHeight > 1920 && size > 14) {
    size -= 0.25;
    root.style.fontSize = `${size}px`;
  }
  card.style.minHeight = '1920px';
  card.style.height = '1920px';
  document.body.dataset.fit = String(size);
  document.body.dataset.overflow = String(card.scrollHeight > 1920);
  // Nothing may run off the right edge either (nowrap chips, mock rows).
  const wide = [...card.querySelectorAll('*')].filter(
    (el) => el.getBoundingClientRect().right > 1080 - 24,
  );
  document.body.dataset.wide = String(wide.length);
}

function start() {
  render();
  fit();
  document.fonts.ready.then(fit);
}

// The card files and guide.html's last line are classic scripts too: this is
// what they call. Said out loud, so nothing here reads as unused.
Object.assign(window, {
  GUIDE_SETS,
  ICON,
  T,
  lang,
  esc,
  label,
  prose,
  fill,
  fakeQr,
  tap,
  tick,
  untick,
  step,
  callout,
  signinMock,
  accountPath,
  start,
});

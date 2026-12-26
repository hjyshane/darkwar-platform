// The phone alerts set: one card, push alerts and the Home Screen icon, for
// iPhone and Android. guide.html?set=alerts. Its own words are in
// text-alerts.js; iPhone steps are the site's own (PushIntro.tsx), and the
// pictures follow PushPictures.tsx, so the card and the site show one thing.

const A = window.GUIDE_TEXT_ALERTS[lang];

const phone = (inner) =>
  `<svg class="phone" viewBox="0 0 90 140"><rect class="p-body" x="2" y="2" width="86" height="136" rx="12"/>${inner}</svg>`;
const dim = (x, y, w, h = 4) =>
  `<rect class="p-dim" x="${x}" y="${y}" width="${w}" height="${h}" rx="2"/>`;
const lines = (y, count) =>
  Array.from({ length: count }, (_, i) => dim(14, y + i * 11, i % 2 === 0 ? 62 : 46)).join('');
const lit = (x, y, w, h, rx = 6) =>
  `<rect class="p-hit" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
const ink = (d, extra = '') => `<path class="p-ink" d="${d}" ${extra}/>`;
const inkBar = (x, y, w) =>
  `<rect class="p-ink-fill" x="${x}" y="${y}" width="${w}" height="4" rx="2"/>`;
const siteIcon = (x, y) =>
  `<g transform="translate(${x} ${y}) scale(.375)"><rect width="64" height="64" rx="14" fill="#15161a"/><rect x="5" y="5" width="54" height="54" rx="10" fill="none" stroke="#e0b452" stroke-width="3.5"/><path d="M14 21v22h4a11 11 0 0 0 0-22zM34 21l4 22 4-14 4 14 4-22" fill="none" stroke="#e0b452" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></g>`;
const smallBell = (x, y) =>
  ink('M-5 3.5h10M-3.5 3.5V-1a3.5 3.5 0 0 1 7 0v4.5M-1 6h2', `transform="translate(${x} ${y})"`);

const PICTURE = {
  // The browser's bottom bar, Share lit.
  share: phone(
    `${lines(20, 6)}<path class="p-line" d="M3 108h84M17 119l-4 4 4 4M27 119l4 4-4 4M61 119h7v8h-7zM75 119h5v8h-5z"/><circle class="p-hit" cx="45" cy="122" r="12"/>${ink('M42 121h-2v7h10v-7h-2M45 124v-9M42 118l3-3 3 3')}`,
  ),
  // The share sheet, Add to Home Screen lit.
  home: phone(
    `${lines(18, 2)}<path class="p-sheet" d="M3 50a8 8 0 0 1 8-8h68a8 8 0 0 1 8 8v76a11 11 0 0 1-11 11H14a11 11 0 0 1-11-11z"/>${dim(14, 56, 40)}${lit(8, 72, 74, 24)}${inkBar(16, 82, 36)}${ink('M64 78h12v12H64zM70 81v6M67 84h6')}${dim(14, 108, 46)}${dim(14, 121, 34)}`,
  ),
  // The site, Get alerts lit.
  turnOn: phone(
    `${siteIcon(33, 18)}${lines(54, 3)}${lit(10, 94, 70, 24)}${smallBell(24, 105)}${inkBar(36, 104, 36)}`,
  ),
  // The permission question, Allow lit.
  allow: phone(
    `${lines(18, 2)}<rect class="p-sheet" x="8" y="44" width="74" height="72" rx="8"/>${dim(18, 54, 54)}${dim(26, 64, 38)}${lit(16, 76, 58, 16, 8)}${ink('m40 84 4 4 7-8')}${dim(32, 102, 26)}`,
  ),
  // A browser on Android: the top bar's ⋮ lit, its menu open on the lit row.
  chromeMenu: phone(
    `${dim(12, 15, 50, 9)}<circle class="p-hit" cx="75" cy="19.5" r="8"/><path class="p-ink-fill" d="M73.7 14.2h2.6v2.6h-2.6zM73.7 18.2h2.6v2.6h-2.6zM73.7 22.2h2.6v2.6h-2.6z"/>${lines(42, 7)}<rect class="p-sheet" x="22" y="33" width="60" height="84" rx="6"/>${dim(30, 43, 36)}${dim(30, 55, 28)}${lit(26, 66, 52, 20, 5)}${ink('M31 71h10v10H31zM36 73.500v5M33.500 76h5')}${inkBar(46, 74, 26)}${dim(30, 95, 32)}${dim(30, 106, 24)}`,
  ),
};

/** Three pictures in a row, each with its number and its sentence. */
function platform(name, kicker, items) {
  const cells = items
    .map(
      ([picture, html, optional], i) => `<li class="${optional ? 'optional' : ''}">
        <div class="pic">${PICTURE[picture]}<span class="n">${optional ? '+' : i + 1}</span></div>
        <p>${html}</p>
      </li>`,
    )
    .join('');
  return `<section class="platform">
    <div class="platform-head"><h2>${name}</h2><p>${esc(kicker)}</p></div>
    <ol>${cells}</ol>
  </section>`;
}

/** The site's sentence, its quoted “{button}” drawn as the button instead. */
function withButton(key) {
  const [before, after] = label(key).split(/[“”„"‘’«»]?\s*\{button\}\s*[“”„"‘’«»]?/);
  return `${esc(before)}${prose('[[Get alerts on this device]]')}${esc(after)}`;
}

/** What arrives, in the words push-sw.js draws. */
function pushed(title, text) {
  return `<div class="pushed">${`<svg viewBox="0 0 24 24">${siteIcon(0, 0)}</svg>`}
    <div><b>${esc(title)}</b><span>${esc(text)}</span></div></div>`;
}

function phoneAlertsCard() {
  const attack = fill('Hits: {count}. Latest: {by}', { count: 3, by: '[ABC] Raider' });
  return {
    title: label('Get base alerts on your phone'),
    sub: label(
      'Your phone tells you when your base is attacked or a rally is coming, and on the kill day when your base is seen without its shield. No Discord needed.',
    ),
    steps: [
      `<div class="pushes">
        ${pushed(fill('Under attack: {name}', { name: T.sample }), attack)}
        ${pushed(fill('Shield down: {name}', { name: T.sample }), label('Your base was seen without its shield.'))}
      </div>`,
      platform('iPhone', A.iphone, [
        [
          'share',
          esc(
            label('Tap Share in your browser. If you do not see it, open the browser menu first.'),
          ),
        ],
        [
          'home',
          esc(
            label('Tap Add to Home Screen, then Add. If it offers Open as Web App, leave it on.'),
          ),
        ],
        ['turnOn', withButton('Open the new icon, sign in, tap “{button}”, then Allow.')],
      ]),
      platform('Android', A.android, [
        ['turnOn', prose(A.open)],
        ['allow', esc(label('When the phone asks, tap Allow.'))],
        ['chromeMenu', esc(A.icon), true],
      ]),
    ],
    foot: [
      callout('plain', ICON.search, prose(A.where)),
      callout('plain', ICON.globe, esc(A.browser)),
      callout('plain', ICON.person, esc(A.who)),
      callout('warn', ICON.warn, esc(A.miss)),
    ],
    next: null,
  };
}

GUIDE_SETS.alerts = [phoneAlertsCard];

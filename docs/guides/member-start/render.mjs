// Renders the member guide cards to PNG: every language x set x card, and one
// sheet per language and set with that set's cards side by side.
//
//   node --experimental-strip-types docs/guides/member-start/render.mjs [lang ...] [--set=name ...]
//
// 1. labels.js: the dashboard's own words for every button the cards name, read
//    from apps/dashboard/src/lib/i18n/catalogs (English is the key itself), so
//    a card never drifts from the site's wording. Re-run after a catalog change.
// 2. out/<lang>/<card>.png at 1080 x 1920, with headless Edge (or Chrome).
// 3. out/<lang>/<set>-sheet.png: the set's cards in one row, one image to post
//    (not for a set of one card).
//
// Node 22.6+ for --experimental-strip-types: the catalogs are .ts files.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CATALOGS = resolve(HERE, '../../../apps/dashboard/src/lib/i18n/catalogs');
const LANGS = ['en', 'de', 'es', 'fr', 'it', 'ko', 'tr', 'vi', 'zh'];
// Each set's cards, in order: the names their PNGs are saved under.
const SETS = {
  account: ['1-link-character', '2-gift-codes', '3-daily-rewards'],
  site: ['site-1-get-started', 'site-2-home-and-hive', 'site-3-alarms', 'site-4-calculator'],
  tools: [
    'tools-1-planner',
    'tools-2-wait-and-resistance',
    'tools-3-siege-simulator',
    'tools-4-merchant-builder',
  ],
  guides: [
    'guides-1-notices-and-guides',
    'guides-2-game-guide',
    'guides-3-map',
    'guides-4-your-records',
  ],
  officer: [
    'officer-1-hive-shape',
    'officer-2-hive-people',
    'officer-3-merchant-build',
    'officer-4-merchant-live',
  ],
  alerts: ['phone-alerts'],
};
const CARD = { width: 1080, height: 1920 };
const GAP = 40; // sheet.html's padding and gutter

// Kept in English on the site itself: the brand, and game feature names.
const ENGLISH_ON_PURPOSE = new Set([
  'Dark War dashboard',
  'Hive',
  'Black Gold',
  'Frankie',
  'Capital Clash',
  'Server Clash',
  'Zombie Siege',
  'Trade Shop',
]);

// Every [[label]] in text.js / text-site.js and every label() in the card builders.
const KEYS = [
  // the account set
  'Sign In',
  'Sign in with the game',
  'Show the login QR',
  'Account from the VN store (the Dark War: Survival VN app)',
  'Open in Dark War on this phone',
  'Expires in {time}',
  'Waiting for Dark War to log in…',
  'My account',
  'Manage account',
  'Gift Center key',
  'Link with the game',
  'key saved',
  'Gift Center key expired',
  'Link again',
  'Store daily rewards',
  'Also claim',
  'Linked {name}. Gift codes sent for you will use this login.',
  'Only scan a login QR shown on this site or on the official store: whoever shows it gets a store login for that character.',
  'Dark War dashboard',
  // the site set: getting in
  'No account yet?',
  'Create one',
  'Join your alliance',
  'Your character',
  'Join',
  'Find a screen, player or alliance',
  // Home
  'Home',
  'Server {server}',
  '{time} server time',
  '{time} your time',
  'Hive move',
  'Plan live',
  'Copy coordinates',
  'See the plan',
  'Hive',
  'This plan is not live yet — wait for the officer to say so before you teleport.',
  'This week',
  'Today',
  'Your objective: {objective}.',
  'From your officers',
  // alarms
  'Events',
  'Alarms',
  'Guides',
  'Game guide',
  'Now',
  'Shield alerts',
  'Connect Discord',
  '3 h before',
  '1 h before',
  '30 min before',
  '10 min before',
  'When it ends',
  'Send a test',
  'Before one of your characters’ shield ends, the alliance Discord channel mentions you. The shield time is read from the map, so it is only as fresh as the last time the base was seen.',
  // calculator
  'Tools',
  'Upgrade cost',
  'Resource wait time',
  'Virus resistance',
  'Name, English or Korean',
  'Speed bonus %',
  'Cost reduction %',
  'Totals',
  'Advanced',
  'Include what it needs first',
  'Step by step',
  'Copy link',
  'Copied',
  'Planner',
  'Plans',
  // the tools set: planner
  'Material planner',
  'Account',
  'Enter by hand',
  'Pick a character…',
  'Buildings',
  'Research',
  'Heroes',
  'Vehicle',
  'Pets',
  'What to raise',
  'What it takes',
  'Material',
  'Needed',
  'Have',
  'Missing',
  'Plan name',
  'Save plan',
  'Saved. It is under {link}.',
  'My account → Plans',
  'Open in the planner',
  // wait time and virus resistance
  'Output per hour',
  'Current amount',
  'Amount needed to upgrade',
  'Time to wait',
  'Monster',
  'rally',
  'Level',
  'Lv.{level}',
  'Your virus resistance',
  'Required',
  'Shortfall',
  'Your damage',
  'Monster damage',
  'Insufficient resistance. Certain defeat.',
  "Monster's figure (optional)",
  // siege simulator
  'Siege simulator',
  'Best for the alliance',
  'Each member for themselves',
  'Send nothing',
  'Saved plan',
  '{hero} team',
  'Plan',
  'My best',
  'Teams',
  'Notice',
  'Garrison {cp} · up to {count} out',
  'Lineup',
  'Waves 1–20',
  'Waves 21–25',
  'Stay home',
  'My siege squads',
  'Garrison',
  'All squads out',
  'Out at once',
  'Save my squads',
  'Member',
  'Find my best',
  'Now {now}. Best {best}.',
  // Merchant builder
  'Merchant builder',
  "Wars you can't make",
  'War',
  "Can't come",
  'Level 1 · Monday',
  'Level 2 · Wednesday',
  'Level 3 · Friday',
  'Shop level',
  '{name}: {team}, {spot}',
  'Team {number} · #{server}',
  'Inner {number}',
  'Outer {number}',
  'Leader',
  'Copy',
  'Copy coordinates',
  // the guides set: boards
  'Notices',
  'Alliance guides',
  'On the board',
  'Archived',
  'Search titles and text',
  'All',
  'Information',
  'Strategy',
  'Tip',
  'Comments',
  'Write a comment',
  'Comment',
  'Reply',
  '{count} new reply',
  'Mark all read',
  'Translate into {language}',
  'Translated by your browser.',
  'Show original',
  'Scrap this',
  'Scraps',
  // game guide
  'Alliance events',
  'in {time}',
  '{hours} h',
  'Slot',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
  'Sun',
  // map
  'Map',
  'State',
  '{hours}h ago',
  '{bases} bases · {alliances} alliances',
  'Player, alliance or X:Y',
  'Shield',
  'No shield',
  'Real power',
  'HQ',
  '{time} left',
  'Copied {text}',
  'Territory',
  'Plunder',
  'Layers',
  // your records
  'Black Gold',
  'Frankie',
  'Capital Clash',
  'Server Clash',
  'Zombie Siege',
  'Participation',
  'Hit',
  'Total',
  'Best',
  'Season',
  'Duel round',
  'Week',
  'Duel days',
  'Donation total',
  'Season buildings',
  'Players',
  // The officers' set (cards-officer.js, text-officer.js).
  'New formation',
  'Server',
  'Name',
  'Draw the shape',
  'Who goes where',
  'Fill an area',
  'Draw a boundary',
  'Erase an area',
  'Select',
  'Shapes to stamp',
  'Save the shape',
  'Discard changes',
  'Fill in order of',
  'Fill the empty tiles',
  'Pin R4 and R5',
  'Pin',
  'Save',
  'Make this the live plan',
  'Copy the list',
  'Start a new plan',
  'War date',
  'Use the usual teams',
  'Auto-build',
  'Squad 1 power',
  'Not in a team',
  'Team',
  'Unknown',
  '× Rarely',
  'Trade Shop',
  'Shop X',
  'Shop Y',
  'Spot',
  'Standing by',
  'Make live',
  'Copy all coordinates',
  'Load their version',
  'Anchor x',
  'Create on server {server}',
  'Bear rally',
  '{count} tiles drawn',
  'Power, strongest first',
  'Empty every tile',
  'Pin every filled tile',
  '{pinned} of {count} filled tiles pinned',
  'Ring',
  'Teleport to',
  '{members} — nobody has told them where to go',
  '{count} members not placed',
  'New plan',
  'Name (optional)',
  "{count} can't come",
  '{count} people',
  'Members ({count})',
  'At the war hour',
  '◎ Almost always',
  '△ Sometimes',
  'Shop {number} · {x}, {y}',
  "Placed but can't come on {date}: {names}",
  'Live — members are reading this plan.',
  'Move a base',
  '○ Often',
  // The phone alerts card (cards-alerts.js), mostly the words of PushIntro.tsx.
  'Get base alerts on your phone',
  'Your phone tells you when your base is attacked or a rally is coming, and on the kill day when your shield is ending or down. No Discord needed.',
  'Tap Share in your browser. If you do not see it, open the browser menu first.',
  'Tap Add to Home Screen, then Add. If it offers Open as Web App, leave it on.',
  'Open the new icon, sign in, tap “{button}”, then Allow.',
  'When the phone asks, tap Allow.',
  'Get alerts on this device',
  'Under attack: {name}',
  'Hits: {count}. Latest: {by}',
  'Shield ending: {name}',
  'It ends in {minutes} min.',
];

async function writeLabels() {
  const labels = { en: Object.fromEntries(KEYS.map((k) => [k, k])) };
  const missing = [];
  for (const lang of LANGS.slice(1)) {
    const mod = await import(pathToFileURL(join(CATALOGS, `${lang}.ts`)).href);
    const catalog = mod[lang];
    labels[lang] = {};
    for (const key of KEYS) {
      if (catalog[key] === undefined) missing.push([lang, key]);
      else labels[lang][key] = catalog[key];
    }
  }
  const body = `// Generated by render.mjs from the dashboard catalogs. Do not edit by hand.\nwindow.GUIDE_LABELS = ${JSON.stringify(labels, null, 2)};\n`;
  writeFileSync(join(HERE, 'labels.js'), body);
  // Anything else missing falls back to English, and is worth knowing about.
  const unexpected = missing.filter(([, key]) => !ENGLISH_ON_PURPOSE.has(key));
  if (unexpected.length > 0)
    console.warn(
      `Not in a catalog, English used:\n  ${unexpected.map(([l, k]) => `${l}: ${k}`).join('\n  ')}`,
    );
}

function browser() {
  const candidates = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  const found = candidates.find((path) => existsSync(path));
  if (found === undefined) throw new Error('No Edge or Chrome found for the headless screenshots.');
  return found;
}

function screenshot(exe, profile, url, file, width, height) {
  execFileSync(
    exe,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--force-device-scale-factor=1',
      `--window-size=${width},${height}`,
      '--virtual-time-budget=3000',
      `--user-data-dir=${profile}`,
      `--screenshot=${file}`,
      url,
    ],
    { stdio: 'ignore' },
  );
  return file;
}

function shootCard(exe, profile, lang, set, card) {
  const dir = join(HERE, 'out', lang);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${SETS[set][card - 1]}.png`);
  const url = `${pathToFileURL(join(HERE, 'guide.html')).href}?lang=${lang}&set=${set}&card=${card}`;
  return screenshot(exe, profile, url, file, CARD.width, CARD.height);
}

/** The set's PNGs side by side (sheet.html lays them out; out/ holds them). */
function shootSheet(exe, profile, lang, set) {
  const names = SETS[set];
  const images = names.map((name) => `${lang}/${name}.png`).join(',');
  const file = join(HERE, 'out', lang, `${set}-sheet.png`);
  const url = `${pathToFileURL(join(HERE, 'sheet.html')).href}?images=${encodeURIComponent(images)}`;
  const width = names.length * CARD.width + (names.length + 1) * GAP;
  return screenshot(exe, profile, url, file, width, CARD.height + 2 * GAP);
}

const args = process.argv.slice(2);
const wanted = args.filter((a) => !a.startsWith('--'));
const langs = wanted.length > 0 ? LANGS.filter((l) => wanted.includes(l)) : LANGS;
// --set=tools renders only that set (several may be given); none, every set.
const setsWanted = args.filter((a) => a.startsWith('--set=')).map((a) => a.slice(6));
const sets = Object.entries(SETS).filter(
  ([set]) => setsWanted.length === 0 || setsWanted.includes(set),
);
await writeLabels();
const exe = browser();
const profile = mkdtempSync(join(tmpdir(), 'guide-render-'));
try {
  for (const lang of langs) {
    for (const [set, names] of sets) {
      for (let card = 1; card <= names.length; card++)
        process.stdout.write(`${shootCard(exe, profile, lang, set, card)}\n`);
      // A set of one card is its own sheet.
      if (names.length > 1) process.stdout.write(`${shootSheet(exe, profile, lang, set)}\n`);
    }
  }
} finally {
  rmSync(profile, { recursive: true, force: true });
}

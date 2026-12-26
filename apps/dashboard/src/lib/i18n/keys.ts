// Which English strings reach t() without being written inside it: labels
// that live in data (the route tables, the tour, the weekday names) and are
// translated where they are drawn. i18n.test.ts adds every literal call of t in
// the source to these and checks that each catalogue covers them all.

import { GROUPS as EMOJI_GROUPS } from '../../components/EmojiPalette';
import { COLOUR_TITLES, GROUPS as MARKUP_GROUPS } from '../../components/MarkupEditor';
import { TABS as ACCOUNT_TABS } from '../../features/account/AccountPage';
import { MOVES_CAVEAT } from '../../features/alliance/moves';
import { GEAR_SLOT_GLYPHS } from '../../features/arena/Glyphs';
import { OBJECTIVES, OBJECTIVE_FACTS, SCATTERED_NOTE } from '../../features/blackGold/battlefield';
import { PLAN_OBJECTIVES } from '../../features/blackGold/bgbPlan';
import { SEEDED_LABELS as GUIDE_CATEGORIES } from '../../features/board/categories';
import { VERDICT_TEXT } from '../../features/calculator/ResistanceCalculator';
import { CHIP_QUALITIES } from '../../features/calculator/chips';
import { KIND_OPTIONS } from '../../features/calculator/model';
import { WEEKDAYS as MONTH_WEEKDAYS } from '../../features/calendar/MonthView';
import { CATEGORY_LABELS } from '../../features/calendar/data';
import { CAPITAL_CLASH, SERVER_CLASH } from '../../features/eventBoard/EventBoardPage';
import { WEEKDAYS } from '../../features/eventGuide/guide';
import { SIZES, TOOLS } from '../../features/hive/EditorToolbar';
import { FILE_ERRORS, SOURCE_LABELS } from '../../features/hive/NewPlanForm';
import { PRESET_LAYOUTS } from '../../features/hive/presets';
import { MAP_MODES } from '../../features/map/MapModes';
import { QUALITY_NAMES } from '../../features/map/hunt';
import { MAP_LAYERS } from '../../features/map/layers';
import { MARKS } from '../../features/participation/AttendanceRecorder';
import { BOARDS, REST_KINDS } from '../../features/participation/ParticipationPage';
import { SECTIONS as PLANNER_SECTIONS } from '../../features/planner/PlannerPage';
import { GROUPS as STOCK_GROUPS } from '../../features/planner/StockPanel';
import { SEEDED_METRIC_LABELS } from '../../features/player/ComponentTrend';
import { BOARD_LABELS } from '../../features/player/PlayerPage';
import { BOARD_NOUN } from '../../features/player/composition';
import { columnSpecs } from '../../features/roster/RosterTable';
import { TABS as SHOP_TABS } from '../../features/shopValue/ShopValuePage';
import { PACK_CATEGORIES, SHOP_LABELS } from '../../features/shopValue/data';
import { BADGES } from '../../features/textStudio/StylePanels';
import { SIGN_COLOURS } from '../../features/textStudio/art/NeonPanel';
import { FINISHES } from '../../features/textStudio/art/SignaturePanel';
import { ART_SIZES } from '../../features/textStudio/art/grid';
import { MOVEMENTS, SPEEDS } from '../../features/textStudio/art/lights';
import { LOOKS } from '../../features/textStudio/art/raster';
import { SCENES } from '../../features/textStudio/art/scenes';
import { BACKGROUNDS } from '../../features/textStudio/background';
import { ICONS } from '../../features/textStudio/icons';
import { EFFECTS, FADES, FONTS } from '../../features/textStudio/letters';
import { ARENA_LEAGUES } from '../arenaLeague';
import { HERO_GRADES } from '../heroes';
import { ORDER_LABELS } from '../hiveFormation';
import { METRIC_CATALOGUE } from '../overviewMetrics';
import {
  ADMIN_GROUPS,
  ALLIANCE_TABS,
  ALLIANCE_VIEWS,
  CALCULATOR,
  EVENTS_HUB_TABS,
  EVENT_GUIDE_TABS,
  EVENT_TABS,
  HIVE,
  MEMBERS,
  OVERVIEW_TABS,
  RANKING_TABS,
} from '../route';
import { OTHER_LABELS } from '../shellNav';
import { TERMS } from '../terms';
import { allGuides } from '../tour';

/** Names, not words: the game's own events and the site's features, kept in
 * English in every language (core.ts). A catalogue may still carry one — the
 * owner may want the Korean client's name — but none has to. */
export const NAMES: ReadonlySet<string> = new Set([
  'Black Gold',
  'Frankie',
  'Capital Clash',
  'Server Clash',
  'Zombie Siege',
  'Trade Shop',
  'Alliance Duel',
  'Survival Preparedness',
  'Hive',
  'Season 2',
  'Season 3',
  'Arena',
  // Troop classes: the siege simulator and the planner show them so too.
  'Fighter',
  'Shooter',
  'Rider',
]);

export function dynamicKeys(): Set<string> {
  return new Set<string>(
    [
      ...[
        ...ALLIANCE_VIEWS,
        ...ADMIN_GROUPS,
        ...CALCULATOR.tabs,
        ...EVENTS_HUB_TABS,
        ...EVENT_GUIDE_TABS,
        ...HIVE.tabs,
        ...MEMBERS.tabs,
        ...OVERVIEW_TABS,
        ...RANKING_TABS,
        ...EVENT_TABS,
        ...ALLIANCE_TABS,
      ].map((entry) => entry.label),
      ...Object.values(OTHER_LABELS).filter((label): label is string => label !== undefined),
      ...allGuides().flatMap((guide) => guide.steps.flatMap((step) => [step.title, step.body])),
      ...WEEKDAYS,
      'Auto',
      'Light',
      'Dark',
      // Every term the screens name things by (lib/terms.ts).
      ...Object.values(TERMS),
      // Screen-by-screen tables, drawn with t(entry.label) where they are shown
      // (2026-11-24, phase 2).
      ...ACCOUNT_TABS.map(([, label]) => label),
      ...OBJECTIVES.map((objective) => objective.label),
      ...OBJECTIVE_FACTS.flatMap((fact) => [fact.name, fact.note, fact.sustained]),
      SCATTERED_NOTE,
      ...PLAN_OBJECTIVES.map((objective) => objective.label),
      ...Object.values(CATEGORY_LABELS),
      ...MONTH_WEEKDAYS,
      ...Object.values(VERDICT_TEXT),
      ...Object.values(CHIP_QUALITIES),
      ...KIND_OPTIONS.map((kind) => kind.label),
      ...[CAPITAL_CLASH, SERVER_CLASH].flatMap((board) => [
        board.subtitle,
        board.emptyText,
        board.rule,
      ]),
      ...GUIDE_CATEGORIES,
      ...TOOLS.flatMap((tool) => [tool.label, tool.hint]),
      ...SIZES.map((size) => size.label),
      ...MAP_MODES.flatMap((mode) => [mode.label, mode.hint]),
      ...Object.values(QUALITY_NAMES),
      ...MAP_LAYERS.map((layer) => layer.label),
      ...MARKS.map(([, label]) => label),
      ...BOARDS.map(([, label]) => label),
      ...REST_KINDS.map(([, label]) => label),
      ...PLANNER_SECTIONS.map(([, label]) => label),
      ...STOCK_GROUPS.map(([label]) => label),
      ...SHOP_TABS.map(([, label]) => label),
      ...PACK_CATEGORIES.map((category) => category.label),
      ...Object.values(SHOP_LABELS),
      ...[FADES, EFFECTS, FONTS, BACKGROUNDS, BADGES, ICONS].flatMap((list) =>
        list.map((entry) => entry.label),
      ),
      ...[SIGN_COLOURS, FINISHES, MOVEMENTS, SPEEDS, LOOKS, SCENES].flatMap((list) =>
        list.map((entry) => entry.label),
      ),
      ...ART_SIZES.flatMap((size) => [size.label, size.hint]),
      ...['Fill the frame', 'Whole picture', 'Your own picture', 'Type it', 'Draw it'],
      ...EMOJI_GROUPS.map((group) => group.name),
      ...MARKUP_GROUPS.flat().map((button) => button.title),
      ...Object.values(COLOUR_TITLES),
      ...Object.values(ORDER_LABELS),
      ...Object.values(SOURCE_LABELS),
      ...PRESET_LAYOUTS.map((layout) => layout.label),
      ...Object.values(FILE_ERRORS),
      ...METRIC_CATALOGUE.flatMap((metric) => [
        metric.label,
        ...(metric.note ? [metric.note] : []),
      ]),
      // The member screens (2026-12-26).
      ...columnSpecs().map((column) => column.label),
      ...Object.values(GEAR_SLOT_GLYPHS).map((slot) => slot.label),
      MOVES_CAVEAT,
      ...ARENA_LEAGUES.map((league) => league.scope),
      ...Object.values(HERO_GRADES),
      ...Object.values(BOARD_NOUN),
      ...BOARD_LABELS,
      ...SEEDED_METRIC_LABELS,
    ]
      // A dash or a symbol is not a word to translate.
      .filter((key) => /\p{L}/u.test(key)),
  );
}

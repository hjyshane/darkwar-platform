import { useState } from 'react';
import { GameIcon, useIcons } from '../../lib/gameIcons';
import {
  type HeroCatalogue,
  heroGradeClass,
  heroGradeName,
  heroName,
  useHeroCatalogue,
} from '../../lib/heroes';
import { type Translate, useT } from '../../lib/i18n';
import {
  type LineupHero,
  bySlot,
  gearRank,
  isMaxStar,
  isWeaponAwakened,
  starsShown,
  synergy,
  troopClassInitial,
  troopClassName,
  weaponRank,
} from '../../lib/troops';
import { CLASS_GLYPHS, Glyph, gearSlot } from './Glyphs';
import { Rank } from './RankIcons';
import { compositionLabel, gearLabel, heroStarLabel, weaponLabel } from './labels';

const numberFormat = new Intl.NumberFormat('ko-KR');

/** The class as the game draws it, or null for a class with no glyph — an
 * unrecognised class keeps its letter, because there is no honest shape for
 * something we have never seen. */
function classGlyph(troopClass: number | null, t: Translate) {
  const name = troopClass === null ? undefined : CLASS_GLYPHS[troopClass];
  return name === undefined ? null : <Glyph label={t(troopClassName(troopClass))} name={name} />;
}

/** Which slot a piece of gear sits in. Four numbers in a column say nothing
 * about which is which. */
function slotGlyph(equipmentId: number, t: Translate) {
  const slot = gearSlot(equipmentId);
  return slot === null ? null : (
    <Glyph className="gear-slot" label={t(slot.label)} name={slot.glyph} />
  );
}

function detail(hero: LineupHero, catalogue: HeroCatalogue | undefined, t: Translate): string {
  const stars = starsShown(hero.star);
  const grade = catalogue?.get(hero.hero_id)?.grade ?? null;
  const weapon = weaponLabel(hero.weapon_level, t);
  return [
    t('Slot {slot}', { slot: hero.slot ?? '?' }),
    heroName(catalogue, hero.hero_id),
    // Named, not just coloured. The bar under the chip is the only place a
    // grade is visible without expanding, and a colour on its own is not a
    // readable answer to "which grade is that".
    grade === null ? null : t(heroGradeName(grade)),
    t(troopClassName(hero.troop_class)),
    hero.hero_level === null ? null : t('Lv {level}', { level: hero.hero_level }),
    stars === null ? null : `${stars}★`,
    // Only present below the cap, which is where it means anything.
    hero.stage === null ? null : t('step {step}', { step: hero.stage }),
    // The dot on the chip says a weapon exists and whether it has gone past
    // five stars into 각; the tooltip is where the actual figure lives.
    weapon === null ? null : t('exclusive weapon {rank}', { rank: weapon }),
    hero.hero_power === null ? null : numberFormat.format(hero.hero_power),
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

/** A defence lineup: five class chips, expanding to the detail behind them.
 *
 * Chips rather than hero names in the collapsed cell, because the class is
 * what you counter and five letters fit where five names do not. The names
 * themselves come from the catalogue an admin types (0037) — the protocol
 * carries none, so an id with no row yet prints as the id.
 *
 * The expansion exists because the arena screen shows more than a roster:
 * level, star, the hero's exclusive weapon, four equipment pieces with their
 * own levels, and skill levels. All of that is decoded, and collapsing it to
 * five letters would throw away the reason for decoding it.
 */
export function LineupCell({
  heroes,
  defaultOpen = false,
}: {
  heroes: readonly LineupHero[];
  /** Start expanded. The collapse earns its keep on a Top100 board, where
   * a hundred nine-column tables is real work; on one player's page there
   * are at most three, the reader came specifically to see them, and the
   * disclosure opened below the fold with no scroll to follow it. */
  defaultOpen?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(defaultOpen);
  const { data: catalogue } = useHeroCatalogue();
  const heroIcons = useIcons('hero');

  if (heroes.length === 0) {
    // Not a lineup of nobody — no `army` was decoded for this entry, which is
    // the same em dash every other unknown in these tables uses.
    return <>—</>;
  }
  const ordered = bySlot(heroes);
  // Three of a class is the thing worth seeing at a glance, because it is
  // what changes the fight — and what tells you which lineup of your own to
  // send. Counting five chips by eye every row is exactly the work a screen
  // should be doing.
  const bonus = synergy(heroes);
  return (
    <details
      className="lineup-details"
      onToggle={(event) => setOpen(event.currentTarget.open)}
      open={defaultOpen}
    >
      <summary>
        <span className="lineup" title={compositionLabel(heroes, t)}>
          {ordered.map((hero) => (
            <span
              className={[
                'chip',
                // Fill is the GRADE. The class is the letter inside it, which
                // already said Fighter/Shooter/Rider — spending the loudest
                // channel on something already stated left grade with none.
                // No fill for a hero whose grade nobody has set: the neutral
                // default reads as "not established", not as a fourth grade.
                `chip-grade-${catalogue?.get(hero.hero_id)?.grade ?? 'unknown'}`,
                isMaxStar(hero.star) ? 'chip-max-star' : null,
                hero.weapon_level === null ? null : 'chip-weapon',
                isWeaponAwakened(hero.weapon_level) ? 'chip-weapon-awakened' : null,
                bonus !== null && hero.troop_class === bonus.troopClass ? 'chip-synergy' : null,
                heroIcons.data?.has(String(hero.hero_id)) ? 'chip-portrait' : null,
              ]
                .filter(Boolean)
                .join(' ')}
              key={`${hero.slot}-${hero.hero_id}`}
              title={detail(hero, catalogue, t)}
            >
              {/* The game draws an axe, a bow and a gear for these three, so
                  the chip does too — the letter was a translation the reader
                  had to learn. An unrecognised class keeps the letter,
                  because there is no glyph to be honest with. */}
              {/* With the hero's portrait (0232) the chip is the face, framed in
                  its grade colour, and the class moves to a corner badge; a
                  hero without one keeps the glyph chip. */}
              {heroIcons.data?.has(String(hero.hero_id)) ? (
                <>
                  <img
                    alt=""
                    className="chip-face"
                    height={22}
                    src={heroIcons.data.get(String(hero.hero_id))}
                    width={22}
                  />
                  <span className="chip-class">
                    {classGlyph(hero.troop_class, t) ?? troopClassInitial(hero.troop_class)}
                  </span>
                </>
              ) : (
                (classGlyph(hero.troop_class, t) ?? troopClassInitial(hero.troop_class))
              )}
            </span>
          ))}
        </span>
        {bonus !== null && (
          <span className="synergy">
            <strong>
              {bonus.count} {t(troopClassName(bonus.troopClass))}
            </strong>
            {/* The numbers, not just "has a bonus" — the whole point is
                comparing one opponent against another. */}
            <span>{t('×{multiplier} atk/def', { multiplier: bonus.statMultiplier })}</span>
            <span>
              {t('+{percent}% counter', { percent: Math.round(bonus.counterDamageBonus * 100) })}
            </span>
            {/* Both directions. A reader looking at someone else's defence
                wants the second one at least as much as the first. */}
            <span>
              {t('beats {strong} · loses to {weak}', {
                strong: t(troopClassName(bonus.strongAgainst)),
                weak: t(troopClassName(bonus.weakAgainst)),
              })}
            </span>
          </span>
        )}
      </summary>
      {/* Rendered only while open: a Top100 board would otherwise build 100
          of these tables up front, for the one a reader actually opens. */}
      {open && (
        <div className="lineup-detail-scroll">
          <table className="lineup-detail">
            <thead>
              <tr>
                <th scope="col">{t('Slot')}</th>
                <th scope="col">{t('Hero')}</th>
                {/* Grade gets a column of its own rather than only tinting the
                  name: the word is what makes the colour legible, and it is
                  what a reader searching for "Gold" needs on the page. */}
                <th scope="col">{t('Grade')}</th>
                <th scope="col">{t('Class')}</th>
                <th scope="col">{t('Lv')}</th>
                {/* Star and step were two columns of numbers that only meant
                  anything read together. One row of five outlines, the next
                  one part-filled, says it the way the game does. */}
                <th scope="col">{t('Stars')}</th>
                <th scope="col">{t('Weapon')}</th>
                <th scope="col">{t('Gear')}</th>
                <th scope="col">{t('Skills')}</th>
                <th scope="col">{t('Power')}</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((hero) => (
                <tr key={`${hero.slot}-${hero.hero_id}`}>
                  <td className="num">{hero.slot ?? '—'}</td>
                  {/* The id stays in the tooltip even when a name is shown:
                    it is what the payload carried and what a bug report
                    needs to name. */}
                  <td className="label" title={t('Hero {id}', { id: hero.hero_id })}>
                    <GameIcon size={24} src={heroIcons.data?.get(String(hero.hero_id))} />
                    {heroName(catalogue, hero.hero_id)}
                  </td>
                  <td
                    className={`grade-cell ${heroGradeClass(catalogue?.get(hero.hero_id)?.grade ?? null) ?? ''}`}
                  >
                    {/* The swatch alone. The word is in the title and in the
                      legend above the table — three grades is a small enough
                      vocabulary to learn once, and the column was spending
                      its width on repeating it a hundred times. */}
                    {catalogue?.get(hero.hero_id)?.grade == null ? (
                      '—'
                    ) : (
                      <span className="grade-dot" />
                    )}
                  </td>
                  <td>{classGlyph(hero.troop_class, t) ?? t(troopClassName(hero.troop_class))}</td>
                  {/* Unqualified. A hero raised by the training centre really
                    is this level — the effect applies in combat — so marking
                    it would suggest the number is somehow provisional. */}
                  <td className="num">{hero.hero_level ?? '—'}</td>
                  {/* Converted, not raw: the payload counts one star higher
                    than the game, which caps at 5. See starsShown. */}
                  <td>
                    {starsShown(hero.star) === null ? (
                      '—'
                    ) : (
                      <Rank
                        full={starsShown(hero.star) ?? 0}
                        idPrefix={`s${hero.slot}-${hero.hero_id}`}
                        kind="star"
                        label={heroStarLabel(hero, t) ?? ''}
                        step={hero.stage ?? 0}
                        total={5}
                      />
                    )}
                  </td>
                  {/* Null is "not unlocked", a real state rather than a zero:
                    1,730 of 4,028 observed heroes have a weapon. */}
                  {/* Stars while it is climbing them, pentagons once it is in
                    각 — the weapon stops at five stars like its hero, so a
                    sixth star would be a grade the game does not have. */}
                  <td
                    title={
                      hero.weapon_level === null
                        ? undefined
                        : `${t('Lv {level}', { level: hero.weapon_level })} · ${weaponLabel(hero.weapon_level, t)}`
                    }
                  >
                    {hero.weapon_level === null ? (
                      '—'
                    ) : isWeaponAwakened(hero.weapon_level) ? (
                      <Rank
                        full={weaponRank(hero.weapon_level)?.awakening ?? 0}
                        idPrefix={`w${hero.slot}-${hero.hero_id}`}
                        kind="pentagon"
                        label={weaponLabel(hero.weapon_level, t) ?? ''}
                        step={weaponRank(hero.weapon_level)?.step ?? 0}
                        total={5}
                      />
                    ) : (
                      <Rank
                        full={weaponRank(hero.weapon_level)?.star ?? 0}
                        idPrefix={`w${hero.slot}-${hero.hero_id}`}
                        kind="star"
                        label={weaponLabel(hero.weapon_level, t) ?? ''}
                        step={weaponRank(hero.weapon_level)?.step ?? 0}
                        total={5}
                      />
                    )}
                  </td>
                  {/* One line per piece rather than a joined string: at level
                    100 the number stops carrying anything (everything is
                    100) and the 각 takes over, and those cannot share a
                    line. */}
                  <td className="gear">
                    {hero.equipment.length === 0
                      ? '—'
                      : hero.equipment.map((piece) => {
                          const rank = gearRank(piece.level, piece.step);
                          return (
                            <span className="gear-piece" key={piece.equipment_id}>
                              {/* Which slot the piece is in, from its id. Four
                                numbers in a column say nothing about which
                                is which. */}
                              {slotGlyph(piece.equipment_id, t)}
                              {rank === null ? (
                                (piece.level ?? '?')
                              ) : (
                                <Rank
                                  full={rank.awakening}
                                  idPrefix={`g${hero.slot}-${hero.hero_id}-${piece.equipment_id}`}
                                  kind="pentagon"
                                  label={gearLabel(piece.level, piece.step, t)}
                                  step={rank.step}
                                  total={5}
                                />
                              )}
                            </span>
                          );
                        })}
                  </td>
                  <td className="num" title={hero.skills.map((s) => s.skill_id).join(', ')}>
                    {hero.skills.length === 0
                      ? '—'
                      : hero.skills.map((s) => s.level ?? '?').join(' / ')}
                  </td>
                  <td className="num">
                    {hero.hero_power === null ? '—' : numberFormat.format(hero.hero_power)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}

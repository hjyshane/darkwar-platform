import { type ReactNode, useId, useState } from 'react';
import { Select } from '../../components/ui/Select';
import { useLanguage, useT } from '../../lib/i18n';
import type { Translate } from '../../lib/i18n/core';
import { PETS, PET_CAP, type TrainingPet, percentText, skillRows } from './trainingModel';

function attributes(pet: TrainingPet, t: Translate) {
  const defense = [t('Siege defense ATK'), t('Siege defense DEF')];
  const extra = {
    Sentinel: [t('Gather speed'), t('Resource output')],
    Shining: [t('Troop training speed'), t('March load')],
    Zeus: [t('Construction speed'), t('Research speed')],
    Specter: defense,
    Frost: [t('Field ATK'), t('Field DEF')],
    Titan: [t('Siege attack ATK'), t('Siege attack DEF')],
    Regulus: defense,
  };
  return [t('Troop ATK'), t('Troop DEF'), t('Troop HP'), t('Troop combat DMG'), ...extra[pet.name]];
}
interface Props {
  form: ReactNode;
  subject: string | null;
  level: number;
}

export function PetTraining({ form, subject, level }: Props) {
  const t = useT();
  const { language } = useLanguage();
  const id = useId();
  const [pet, setPet] = useState<TrainingPet>(
    () => PETS.find((p) => p.grade === ['', 'C', 'B', 'A', 'S'][Number(subject)]) ?? PETS[5],
  );
  const [lvl, setLvl] = useState(subject && level > 0 ? Math.min(level, PET_CAP[pet.grade]) : 20);

  const label = (p: TrainingPet) => (language === 'ko' ? p.ko : p.name);
  const names = attributes(pet, t);
  const rows = skillRows(pet.grade, lvl);
  const top = rows.filter((row) => row.unlocked).at(-1);

  function pickPet(name: string) {
    const selected = PETS.find((p) => p.name === name);
    if (!selected) return;
    setPet(selected);
    setLvl(Math.min(lvl, PET_CAP[selected.grade]));
  }
  return (
    <div className="calc calc-layout">
      <div className="calc-form calc-inputs calc-training-inputs">
        {form}
        <section className="calc-card">
          <div className="field">
            <label htmlFor={`${id}-pet`}>{t('Pet')}</label>
            <Select id={`${id}-pet`} value={pet.name} onChange={pickPet}>
              {PETS.map((p) => (
                <option key={p.name} value={p.name}>
                  {label(p)} · {p.grade}
                </option>
              ))}
            </Select>
          </div>
          <div className="field">
            <label htmlFor={`${id}-pet-level`}>{t('Pet level')}</label>
            <Select id={`${id}-pet-level`} value={lvl} onChange={(v) => setLvl(Number(v))}>
              {Array.from({ length: PET_CAP[pet.grade] }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </div>
        </section>
      </div>
      <section className="calc-result calc-training">
        <div className="calc-title calc-range">
          <h3>
            {label(pet)} · {pet.grade}
          </h3>
          <span className="calc-badge">Lv. {lvl}</span>
        </div>
        {!top && <p className="calc-notes">{t('Stat training unlocks at pet Lv. 20.')}</p>}
        <table className="calc-skill-values" aria-label={t('Pet skills')}>
          <thead>
            <tr>
              <th scope="col">
                {t('Stage')}
                <span>{t('Pet level')}</span>
              </th>
              {[0, 2, 4].map((i) => (
                <th scope="col" key={names[i]}>
                  <span>{names[i]}</span>
                  <span>{names[i + 1]}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ stage, minLevel, unlocked, limits }) => (
              <tr key={stage} data-active={stage === top?.stage} data-locked={!unlocked}>
                <th scope="row">
                  {stage}
                  <span>Lv. {minLevel}</span>
                  {stage === top?.stage && <small>{t('Cap')}</small>}
                </th>
                {limits.map((value, i) => (
                  <td key={names[i * 2]}>{percentText(value)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

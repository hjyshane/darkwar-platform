// The new-formation page: which server, what it is called, where Frankie is —
// and what it starts from.
//
// IT USED TO START EMPTY, always. An officer then drew eighty bases (or
// stamped and tidied them), saved, opened the next tab and pressed Fill: about
// twenty clicks with a good saved shape and many more without one. Now the
// shape and the people come in on the way in. A preset is drawn to the
// roster's size; a saved shape, another plan or a file goes down round the
// new anchor; and "where members stand" reads the swept map and puts each
// member under their own base. Creating then writes the whole thing in the
// same one call the editor saves with, and opens on the tab that needs
// checking next.

import type { Coordinate } from '@dw/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { Select } from '../../components/ui/Select';
import { type AssignOrder, assignOrderLabel, isMemberBase } from '../../lib/hiveFormation';
import { useLanguage, useT } from '../../lib/i18n';
import { HIVE, type HiveTab } from '../../lib/route';
import { browserZone } from '../../lib/timezone';
import { replaceHash } from '../../lib/useHash';
import { mayDropEdits } from '../../lib/useLeaveGuard';
import { LayoutPicker } from './LayoutPicker';
import { LayoutPreview } from './LayoutPreview';
import {
  type Formation,
  OPENS_A_PLAN,
  createFormation,
  deleteFormation,
  fetchTemplateTiles,
  saveFormation,
  useAssignableMembers,
  useBoard,
  useLeaveOut,
  useOccupiedTiles,
  useTemplates,
} from './hiveFormations';
import { whenText } from './hiveSafety';
import {
  EMPTY_DRAFT,
  type LayoutFileError,
  type PlanDraft,
  type PlanSource,
  copyDraft,
  dealDraft,
  mapDraft,
  needsLeaveOut,
  needsRoster,
  parseLayoutFile,
  placeDraft,
  savePayload,
  templateDraft,
} from './newPlan';
import {
  type GapLine,
  MAX_PRESET_BASES,
  PRESET_LAYOUTS,
  type PresetLayout,
  type PresetOptions,
  presetGapLines,
  presetTiles,
} from './presets';

type Source = PlanSource;

/** The sources, in the order they are offered. English; translated where
 * drawn. */
export const SOURCE_LABELS: Record<Source, string> = {
  preset: 'A ready-made shape',
  template: 'A saved shape',
  map: 'Where members stand now',
  copy: 'Another plan',
  file: 'A layout file',
  empty: 'Nothing',
};
const SOURCES = Object.keys(SOURCE_LABELS) as Source[];

const ORDERS: readonly AssignOrder[] = ['rank-power', 'power', 'hq', 'rank', 'name'];
/** How far round the anchor the map is searched, in tiles each way. A hive
 * is rarely more than 40 tiles across (84 cities, median 18 apart); the
 * cap keeps the answer under the server's 1,000-row limit. */
const MAP_REACH = [15, 20, 30, 40] as const;
const MAP_ROW_CAP = 1000;

export const FILE_ERRORS: Record<LayoutFileError, string> = {
  'not-json': 'That is not a layout file: it could not be read.',
  'not-a-layout': 'That file is not a hive layout.',
  'bad-tile': 'A tile in that file is not one the map can hold.',
  overlap: 'Two tiles in that file overlap.',
  'too-big': 'That file has more tiles than a plan can take.',
};

export function NewPlanForm({
  servers,
  initialServer,
  plans,
  onCreated,
}: {
  servers: readonly number[];
  /** The server the hive screen was on, so the new plan lands beside it. */
  initialServer: number | null;
  /** The plans that are not deleted: the name suggested, the anchor offered,
   * and what "another plan" copies from. */
  plans: readonly Formation[];
  onCreated: (created: { formationId: string; serverId: number; next: HiveTab }) => void;
}) {
  const t = useT();
  const { language } = useLanguage();
  const queryClient = useQueryClient();
  const [serverId, setServerId] = useState<number | null>(initialServer ?? servers[0] ?? null);
  const live = plans.find((plan) => plan.serverId === serverId && plan.isActive) ?? null;
  const [name, setName] = useState('');
  // Where the live plan's Frankie is, when there is one: a new plan for the
  // same alliance is nearly always drawn round the same boss.
  const [x, setX] = useState(String(live?.anchorX ?? 500));
  const [y, setY] = useState(String(live?.anchorY ?? 500));
  const [source, setSource] = useState<Source>('preset');
  const [layout, setLayout] = useState<PresetLayout>(PRESET_LAYOUTS[0]);
  const [basesText, setBasesText] = useState('');
  // Gap widths per line, counted out from Frankie (PresetOptions).
  const [gapsX, setGapsX] = useState<readonly number[]>([]);
  const [gapsY, setGapsY] = useState<readonly number[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [copyId, setCopyId] = useState('');
  const [copyPeople, setCopyPeople] = useState(false);
  const [reach, setReach] = useState<number>(30);
  const [fileText, setFileText] = useState('');
  const [deal, setDeal] = useState(true);
  const [order, setOrder] = useState<AssignOrder>('rank-power');

  const roster = useAssignableMembers();
  const members = roster.data ?? [];
  const leaveOutQuery = useLeaveOut();
  const leaveOut = leaveOutQuery.data;
  const templates = useTemplates().data ?? [];
  const suggested = t('Formation {number}', {
    number: plans.filter((plan) => plan.serverId === serverId).length + 1,
  });

  const ax = Number.parseInt(x, 10);
  const ay = Number.parseInt(y, 10);
  const anchorOk =
    Number.isInteger(ax) && Number.isInteger(ay) && ax >= 1 && ax <= 998 && ay >= 1 && ay <= 998;
  const anchor: Coordinate = { x: anchorOk ? ax : 500, y: anchorOk ? ay : 500 };

  // --- each source's own reading ---
  const templateTiles = useQuery({
    queryKey: ['hive', 'template-tiles', templateId],
    queryFn: () => fetchTemplateTiles(templateId),
    enabled: source === 'template' && templateId !== '',
    staleTime: 60_000,
  });
  const copyBoard = useBoard(source === 'copy' && copyId !== '' ? copyId : null);
  const sightings = useOccupiedTiles(
    source === 'map' && anchorOk ? serverId : null,
    source === 'map' && anchorOk
      ? { xMin: ax - reach, xMax: ax + reach, yMin: ay - reach, yMax: ay + reach }
      : null,
  );
  const parsedFile = source === 'file' && fileText.trim() !== '' ? parseLayoutFile(fileText) : null;

  const typedBases = Number.parseInt(basesText, 10);
  const basesTyped = Number.isInteger(typedBases) && typedBases > 0;
  const basesWanted = basesTyped ? Math.min(typedBases, MAX_PRESET_BASES) : members.length || 80;

  const preset: PresetOptions = { shape: layout.shape, bases: basesWanted, gapsX, gapsY };
  let draft: PlanDraft = EMPTY_DRAFT;
  let gapLines: GapLine[] | undefined;
  let mapNote: ReactNode = null;
  switch (source) {
    case 'preset':
      draft = { tiles: presetTiles(preset), people: [] };
      gapLines = presetGapLines(preset, draft.tiles);
      break;
    case 'template':
      draft = templateTiles.data === undefined ? EMPTY_DRAFT : templateDraft(templateTiles.data);
      break;
    case 'copy':
      draft = copyBoard.data === undefined ? EMPTY_DRAFT : copyDraft(copyBoard.data, copyPeople);
      break;
    case 'file':
      draft = parsedFile?.ok ? { tiles: parsedFile.tiles, people: [] } : EMPTY_DRAFT;
      break;
    case 'map': {
      // Not before the roster: every sighting would be "not a member".
      if (sightings.data !== undefined && roster.isSuccess) {
        const found = mapDraft(sightings.data, members, anchor);
        draft = found;
        const zone = browserZone();
        const now = new Date();
        mapNote = (
          <>
            <p className="subtle">
              {t('Found {found} of {total} members within {reach} tiles of Frankie.', {
                found: found.found,
                total: members.length,
                reach,
              })}{' '}
              {found.oldest !== null &&
                found.newest !== null &&
                t(
                  'Sightings from {oldest} to {newest}: anybody who has moved since is where they were.',
                  {
                    oldest: whenText(found.oldest, zone, now, language),
                    newest: whenText(found.newest, zone, now, language),
                  },
                )}
            </p>
            {found.overlapping > 0 && (
              <p className="subtle">
                {t('{count} older sightings overlapped newer ones and were left out.', {
                  count: found.overlapping,
                })}
              </p>
            )}
            {sightings.data.length >= MAP_ROW_CAP && (
              <p className="error" role="alert">
                {t(
                  'The map sent its most at once, so some bases may be missing. Search a smaller area.',
                )}
              </p>
            )}
          </>
        );
      }
      break;
    }
    default:
      draft = EMPTY_DRAFT;
  }

  /** A gap marker was set: its line, and its mirror, open to that width. */
  function setGap(line: GapLine, width: number) {
    const set = line.axis === 'x' ? setGapsX : setGapsY;
    set((gaps) => {
      const next = [...gaps];
      while (next.length <= line.index) {
        next.push(0);
      }
      next[line.index] = width;
      return next;
    });
  }
  const anyGap = [...gapsX, ...gapsY].some((width) => width > 0);

  const placed = placeDraft(draft, anchor);
  const dealt = dealDraft(placed, members, deal ? order : null, leaveOut);
  const filled = new Set(dealt.placements.keys());
  const waitingForRoster =
    needsRoster({ source, basesTyped, copyPeople, deal }) && !roster.isSuccess;
  // A list that loaded once and failed to refresh is still the list.
  const waitingForLeaveOut = needsLeaveOut({ source, deal }) && leaveOut === undefined;
  // One gate for the button and for Enter in the fields above it.
  const canCreate =
    anchorOk &&
    !waitingForRoster &&
    !waitingForLeaveOut &&
    !(source !== 'empty' && placed.tiles.length === 0);
  const baseCount = placed.tiles.filter(isMemberBase).length;

  const create = useMutation({
    mutationKey: OPENS_A_PLAN,
    mutationFn: async (on: number) => {
      const formationId = await createFormation({
        name: name.trim() === '' ? suggested : name.trim(),
        serverId: on,
        anchorX: anchor.x,
        anchorY: anchor.y,
      });
      if (placed.tiles.length === 0) {
        return { formationId, serverId: on, next: 'shape' as HiveTab };
      }
      const payload = savePayload(placed.tiles, dealt.placements);
      try {
        await saveFormation(formationId, 1, payload.slots, payload.people);
      } catch (error) {
        // A plan with nothing in it would only be found later and wondered
        // at. Put it straight in Recently deleted and say why.
        await deleteFormation(formationId).catch(() => undefined);
        throw error;
      }
      return {
        formationId,
        serverId: on,
        next: (dealt.placements.size > 0 ? 'people' : 'shape') as HiveTab,
      };
    },
    onSuccess: (created) => {
      setName('');
      onCreated(created);
      void queryClient.invalidateQueries({ queryKey: ['hive'] });
    },
  });

  const chooseServer = (chosen: number) => {
    setServerId(chosen);
    const there = plans.find((plan) => plan.serverId === chosen && plan.isActive);
    if (there !== undefined) {
      setX(String(there.anchorX));
      setY(String(there.anchorY));
    }
  };

  if (serverId === null) {
    return (
      <div className="hive-new">
        <h3>{t('Start a new formation')}</h3>
        <p className="empty">{t('There is no server to put a formation on.')}</p>
      </div>
    );
  }

  // The new plan opens in place of the one whose editor is still mounted,
  // hidden, behind this page.
  const start = () => {
    if (mayDropEdits()) create.mutate(serverId);
  };

  return (
    <div className="hive-new">
      <h3>{t('Start a new formation')}</h3>
      <p className="subtle">
        {t(
          'Pick what it starts from and check the picture; the members can be handed their bases on the way in. Everything can still be changed in the editor afterwards.',
        )}
      </p>
      <form
        className="hive-coordinate"
        onSubmit={(event) => {
          event.preventDefault();
          if (canCreate && !create.isPending) {
            start();
          }
        }}
      >
        <label>
          <span>{t('Server')}</span>
          <Select onChange={(chosen) => chooseServer(Number.parseInt(chosen, 10))} value={serverId}>
            {servers.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </Select>
        </label>
        <label>
          <span>{t('Name')}</span>
          <input
            onChange={(event) => setName(event.target.value)}
            placeholder={suggested}
            value={name}
          />
        </label>
        <label>
          <span>{t('Frankie x')}</span>
          <input inputMode="numeric" onChange={(event) => setX(event.target.value)} value={x} />
        </label>
        <label>
          <span>y</span>
          <input inputMode="numeric" onChange={(event) => setY(event.target.value)} value={y} />
        </label>
      </form>
      {!anchorOk && (
        <p className="error" role="alert">
          {t('Frankie has to be between 1 and 998 on both axes.')}
        </p>
      )}

      <fieldset className="hive-new__source">
        <legend>{t('Start from')}</legend>
        {SOURCES.map((option) => (
          <button
            aria-pressed={source === option}
            className="filter-chip"
            key={option}
            onClick={() => setSource(option)}
            type="button"
          >
            {t(SOURCE_LABELS[option])}
          </button>
        ))}
      </fieldset>

      {source === 'preset' && (
        <div className="hive-coordinate">
          <label>
            <span>{t('Bases')}</span>
            <input
              inputMode="numeric"
              onChange={(event) => setBasesText(event.target.value)}
              placeholder={String(members.length || 80)}
              value={basesText}
            />
          </label>
        </div>
      )}
      {source === 'preset' && (
        <LayoutPicker
          bases={basesWanted}
          chosen={layout.id}
          onChoose={(chosen) => {
            // A layout is its outline AND its lanes: whatever gaps were open
            // belonged to the one before.
            setLayout(chosen);
            setGapsX(chosen.gapsX);
            setGapsY(chosen.gapsY);
          }}
        />
      )}
      {source === 'preset' && (
        <p className="subtle">
          {t(
            'The numbers round the picture are the gaps between blocks of bases, in tiles. Click one to make it 0, 1 or 2; the same gap on the other side of Frankie follows.',
          )}{' '}
          {anyGap && (
            <button
              className="link-button"
              onClick={() => {
                setGapsX([]);
                setGapsY([]);
              }}
              type="button"
            >
              {t('Close every gap')}
            </button>
          )}
        </p>
      )}

      {source === 'template' && (
        <div className="hive-coordinate">
          {templates.length === 0 ? (
            <p className="empty">
              {t('No saved shapes yet. Save one under Saved shapes while drawing a plan.')}
            </p>
          ) : (
            <label>
              <span>{t('Saved shape')}</span>
              <Select onChange={setTemplateId} value={templateId}>
                <option value="">{t('Choose…')}</option>
                {templates.map((template) => (
                  <option key={template.templateId} value={template.templateId}>
                    {t('{name} · {bases} bases', { name: template.name, bases: template.bases })}
                  </option>
                ))}
              </Select>
            </label>
          )}
        </div>
      )}

      {source === 'copy' && (
        <div className="hive-coordinate">
          <label>
            <span>{t('Plan')}</span>
            <Select onChange={setCopyId} value={copyId}>
              <option value="">{t('Choose…')}</option>
              {plans.map((plan) => (
                <option key={plan.formationId} value={plan.formationId}>
                  {plan.isActive
                    ? t('{name} · server {server} · live', {
                        name: plan.name,
                        server: plan.serverId,
                      })
                    : t('{name} · server {server}', { name: plan.name, server: plan.serverId })}
                </option>
              ))}
            </Select>
          </label>
          <label className="hive-new__check">
            <input
              checked={copyPeople}
              onChange={(event) => setCopyPeople(event.target.checked)}
              type="checkbox"
            />
            <span>{t('Bring the people too, with their pins')}</span>
          </label>
        </div>
      )}

      {source === 'map' && (
        <div className="hive-coordinate">
          <label>
            <span>{t('Search round Frankie')}</span>
            <Select onChange={(chosen) => setReach(Number(chosen))} value={reach}>
              {MAP_REACH.map((tiles) => (
                <option key={tiles} value={tiles}>
                  {t('{count} tiles each way', { count: tiles })}
                </option>
              ))}
            </Select>
          </label>
        </div>
      )}

      {source === 'file' && (
        <div className="hive-new__file">
          <label>
            <span>{t('Layout file')}</span>
            <input
              accept=".json,application/json"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file !== undefined) {
                  void file.text().then(setFileText);
                }
              }}
              type="file"
            />
          </label>
          <label>
            <span>{t('Or paste it here')}</span>
            <textarea
              onChange={(event) => setFileText(event.target.value)}
              rows={3}
              value={fileText}
            />
          </label>
          {parsedFile !== null && !parsedFile.ok && (
            <p className="error" role="alert">
              {t(FILE_ERRORS[parsedFile.error])}
            </p>
          )}
        </div>
      )}

      {source === 'map' && mapNote}
      {source === 'map' && sightings.isLoading && <p className="subtle">{t('Reading the map…')}</p>}

      {source !== 'empty' && (
        <>
          <LayoutPreview filled={filled} gaps={gapLines} onGap={setGap} tiles={placed.tiles} />
          {(baseCount > 0 || placed.offMap + placed.clashing > 0) && (
            <p className="subtle">
              {baseCount > 0 &&
                t('{bases} bases, {filled} with somebody on them.', {
                  bases: baseCount,
                  filled: dealt.placements.size,
                })}{' '}
              {placed.offMap + placed.clashing > 0 &&
                t('{count} tiles did not fit round this Frankie and were left out.', {
                  count: placed.offMap + placed.clashing,
                })}
            </p>
          )}
        </>
      )}
      {/* Nothing to hand out until a source has given bases: with none, "3
          members have no tile" only repeats that nothing loaded. */}
      {source !== 'empty' && baseCount > 0 && (
        <>
          <div className="hive-assign">
            <label className="hive-new__check">
              <input
                checked={deal}
                onChange={(event) => setDeal(event.target.checked)}
                type="checkbox"
              />
              <span>{t('Hand out the empty bases now')}</span>
            </label>
            {deal && (
              <label>
                <span>{t('Fill in order of')}</span>
                <Select onChange={(chosen) => setOrder(chosen as AssignOrder)} value={order}>
                  {ORDERS.map((option) => (
                    <option key={option} value={option}>
                      {t(assignOrderLabel(option))}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </div>
          {deal && dealt.unplaced.length > 0 && (
            <p className="subtle">
              {dealt.unplaced.length === 1
                ? t('{count} member has no tile: the formation is smaller than the roster.', {
                    count: dealt.unplaced.length,
                  })
                : t('{count} members have no tile: the formation is smaller than the roster.', {
                    count: dealt.unplaced.length,
                  })}
            </p>
          )}
        </>
      )}
      {source === 'empty' && (
        <p className="subtle">
          {t(
            'It starts with nothing drawn: draw its shape on the map next, then say who goes where.',
          )}
        </p>
      )}

      {waitingForRoster &&
        (roster.isError ? (
          <p className="error" role="alert">
            {t('Could not load the members: {error}', { error: roster.error.message })}
          </p>
        ) : (
          <p className="subtle">{t('Loading the members…')}</p>
        ))}
      {waitingForLeaveOut &&
        (leaveOutQuery.isError ? (
          <p className="error" role="alert">
            {t(
              'Could not load the leave-out list, so the empty bases cannot be handed out: {error}. Untick “Hand out the empty bases now” to create the plan without that.',
              { error: leaveOutQuery.error.message },
            )}
          </p>
        ) : (
          <p className="subtle">{t('Loading the leave-out list…')}</p>
        ))}
      <div className="hive-actions">
        <button disabled={!canCreate || create.isPending} onClick={start} type="button">
          {create.isPending ? t('Creating…') : t('Create on server {server}', { server: serverId })}
        </button>
        {/* In place of this page, not a new step: back from the hive is
            then wherever the officer was before they pressed New. */}
        <button onClick={() => replaceHash(HIVE.hash('plan'))} type="button">
          {t('Cancel')}
        </button>
      </div>
      {create.error && (
        <p className="error" role="alert">
          {(create.error as Error).message}
        </p>
      )}
    </div>
  );
}

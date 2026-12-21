import { describe, expect, it } from 'vitest';
import {
  type CatalogEntry,
  EMPTY_DRAFT,
  colourToHex,
  draftFrom,
  hexToColour,
  isDefault,
  messageList,
  parseRoles,
  rpcArgs,
} from './discordMessages';

describe('parseRoles', () => {
  it('takes a role as Discord copies it, or its bare ID, each once', () => {
    expect(
      parseRoles('<@&300000000000000001>, 300000000000000002\n<@&300000000000000001>'),
    ).toEqual({ roles: ['300000000000000001', '300000000000000002'], rejected: [] });
  });

  it('says what it did not take', () => {
    expect(parseRoles('@Officers 12 <@300000000000000003>')).toEqual({
      roles: [],
      rejected: ['@Officers', '12', '<@300000000000000003>'],
    });
  });
});

describe('colours', () => {
  it('round-trips Discord’s integer colour', () => {
    expect(hexToColour('#e74c3c')).toBe(15158332);
    expect(colourToHex(15158332)).toBe('#e74c3c');
    expect(colourToHex(255)).toBe('#0000ff');
    expect(hexToColour('red')).toBeNull();
  });
});

describe('drafts', () => {
  it('reads nothing saved as the sender’s own wording', () => {
    expect(draftFrom(undefined)).toEqual(EMPTY_DRAFT);
    expect(isDefault(EMPTY_DRAFT)).toBe(true);
    expect(isDefault({ ...EMPTY_DRAFT, username: '  ' })).toBe(true);
    expect(isDefault({ ...EMPTY_DRAFT, everyone: true })).toBe(false);
  });

  it('turns a saved row into fields and back into the RPC’s arguments', () => {
    const draft = draftFrom({
      event: 'departures',
      title_template: '{name} left',
      body_template: null,
      mention_roles: ['300000000000000001'],
      mention_everyone: false,
      color: 15158332,
      username: 'Roster',
      avatar_url: null,
      updated_at: '2026-12-21T00:00:00Z',
    });
    expect(rpcArgs('departures', draft)).toEqual({
      p_event: 'departures',
      p_title_template: '{name} left',
      p_body_template: '',
      p_mention_roles: ['300000000000000001'],
      p_mention_everyone: false,
      p_color: 15158332,
      p_username: 'Roster',
      p_avatar_url: '',
    });
    expect(rpcArgs('departures', { ...draft, color: null }).p_color).toBeNull();
  });
});

describe('messageList', () => {
  const entry = (event: string): CatalogEntry => ({
    event,
    sender: 'database',
    placeholders: ['title', 'body'],
    sample_title: '',
    sample_body: '',
    sort_order: 0,
  });
  const shape = (groups: ReturnType<typeof messageList>) =>
    groups.map((group) => [
      group.id,
      group.items.map(
        (item) => `${item.event}${item.entry ? '+words' : ''}${item.routable ? '+route' : ''}`,
      ),
    ]);

  it('puts every message in a group, and an unknown one under Other', () => {
    const groups = messageList(
      [entry('shield_alert'), entry('notices'), entry('brand_new')],
      ['notices', 'shield_alert', 'schedule_reminder'],
    );
    expect(shape(groups)).toEqual([
      ['posts', ['notices+words+route', 'schedule_reminder+route']],
      ['members', ['shield_alert+words+route']],
      ['other', ['brand_new+words']],
    ]);
  });

  it('without the catalogue, still lists every routable message', () => {
    expect(shape(messageList(undefined, ['departures', 'disk_high']))).toEqual([
      ['reports', ['departures+route']],
      ['system', ['disk_high+route']],
    ]);
  });
});

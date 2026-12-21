import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DiscordPreview } from './DiscordPreview';

describe('DiscordPreview', () => {
  it('draws the poster, the mentions, the embed in its colour, and who is notified', () => {
    const { container } = render(
      <DiscordPreview
        payload={{
          content: '@everyone <@&300000000000000001> Ann left',
          username: 'Roster',
          embeds: [
            {
              title: 'Ann left',
              description: '**Ann** was in [Alpha](https://cbfw.us/#/roster)\n`#580[X:1 Y:2]`',
              color: 255,
            },
          ],
          allowed_mentions: { parse: ['everyone'], roles: ['300000000000000001'] },
        }}
      />,
    );
    expect(screen.getByText('Roster')).toBeTruthy();
    expect(screen.getByText('@everyone')).toBeTruthy();
    expect(screen.getByText('@…0001')).toBeTruthy();
    expect(screen.getByText('Ann', { selector: 'strong' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Alpha' }).getAttribute('href')).toBe(
      'https://cbfw.us/#/roster',
    );
    expect(screen.getByText('#580[X:1 Y:2]', { selector: 'code' })).toBeTruthy();
    const embed = container.querySelector('.discord-preview__embed') as HTMLElement;
    expect(embed.style.borderLeftColor).toBe('rgb(0, 0, 255)');
    expect(screen.getByText('Notifies: @everyone, @…0001.')).toBeTruthy();
  });

  it('says so when a message notifies nobody, and never renders HTML from the text', () => {
    const { container } = render(
      <DiscordPreview
        payload={{
          embeds: [{ description: '<img src=x onerror=alert(1)>' }],
          allowed_mentions: { parse: [] },
        }}
      />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
    expect(screen.getByText('Notifies nobody.')).toBeTruthy();
  });

  it('names a role the bot has read, in the text and in who is notified', () => {
    render(
      <DiscordPreview
        payload={{
          content: '<@&300000000000000001> Ann left',
          allowed_mentions: { parse: [], roles: ['300000000000000001'] },
        }}
        roleNames={{ '300000000000000001': 'R4' }}
      />,
    );
    expect(screen.getByText('@R4')).toBeTruthy();
    expect(screen.getByText('Notifies: @R4.')).toBeTruthy();
  });
});

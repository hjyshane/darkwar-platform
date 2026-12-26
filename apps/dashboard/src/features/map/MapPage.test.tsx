// Which server the map opens on: the address, else the viewed alliance's own
// server (CBFW 580, ACE 579), else the newest sweep (2026-12-14).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapPage } from './MapPage';
import { type ScannedServer, defaultMapServer } from './mapLocations';

// The newest sweep first, as swept_servers returns it. 578 ties 580 to the
// microsecond: one capture of 580's map dates every home server on it.
const SERVERS: ScannedServer[] = [
  { serverId: 578, sweptAt: '2026-12-14T15:46:58.638463+00:00' },
  { serverId: 580, sweptAt: '2026-12-14T15:46:58.638463+00:00' },
  { serverId: 579, sweptAt: '2026-12-14T15:37:43.360658+00:00' },
];

const mock = vi.hoisted(() => ({
  alliancesPending: false,
  viewing: null as { server_id: number } | null,
}));

vi.mock('../../lib/supabase', () => ({ supabase: {} }));
vi.mock('../../lib/useMyAlliances', () => ({
  useMyAlliances: () => ({ isFetched: !mock.alliancesPending }),
  useActiveAlliance: () => ({ active: mock.viewing, alliances: [], switchTo: () => undefined }),
}));
vi.mock('./mapLocations', async (original) => ({
  ...(await original<typeof import('./mapLocations')>()),
  useScannedServers: () => ({
    data: SERVERS,
    isPending: false,
    error: null,
    refetch: () => undefined,
  }),
}));
// The atlas itself is not under test: only which server it was asked for.
vi.mock('./AtlasPage', () => ({
  AtlasPage: ({
    serverId,
    arrival,
    onElsewhere,
    onServer,
  }: {
    serverId: number;
    arrival: { gameUid: number } | null;
    onElsewhere: (found: object) => void;
    onServer: (id: number) => void;
  }) => (
    <>
      <p>atlas {serverId}</p>
      <p>arrival {arrival?.gameUid ?? 'none'}</p>
      <button
        onClick={() =>
          onElsewhere({ serverId: 579, gameUid: 42, at: { x: 1, y: 2 }, query: 'Runner' })
        }
        type="button"
      >
        found on 579
      </button>
      <button onClick={() => onServer(580)} type="button">
        pick 580
      </button>
    </>
  ),
}));

beforeEach(() => {
  mock.alliancesPending = false;
  mock.viewing = null;
});
afterEach(cleanup);

describe('defaultMapServer', () => {
  it("is the viewed alliance's server when it has been swept", () => {
    expect(defaultMapServer(SERVERS, 580)).toBe(580);
    expect(defaultMapServer(SERVERS, 579)).toBe(579);
  });

  it('is the newest sweep with no alliance', () => {
    expect(defaultMapServer(SERVERS, null)).toBe(578);
  });

  it("is the newest sweep when the alliance's server was never read", () => {
    expect(defaultMapServer(SERVERS, 566)).toBe(578);
  });

  it('is nothing when nothing has been swept', () => {
    expect(defaultMapServer([], 580)).toBeNull();
  });
});

describe('MapPage', () => {
  it("opens on CBFW's 580 when viewing CBFW, not on the tie the sweep list puts first", () => {
    mock.viewing = { server_id: 580 };
    render(<MapPage serverId={null} />);
    expect(screen.getByText('atlas 580')).toBeTruthy();
  });

  it('opens on 579 when viewing ACE', () => {
    mock.viewing = { server_id: 579 };
    render(<MapPage serverId={null} />);
    expect(screen.getByText('atlas 579')).toBeTruthy();
  });

  it('lets the address win over the alliance', () => {
    mock.viewing = { server_id: 580 };
    render(<MapPage serverId={579} />);
    expect(screen.getByText('atlas 579')).toBeTruthy();
  });

  it('waits for the alliance rather than opening the newest sweep first', () => {
    mock.alliancesPending = true;
    render(<MapPage serverId={null} />);
    expect(screen.queryByText(/^atlas /)).toBeNull();
    expect(screen.getByText('Loading…')).toBeTruthy();
  });

  it('does not wait for the alliance when the address names a server', () => {
    mock.alliancesPending = true;
    render(<MapPage serverId={580} />);
    expect(screen.getByText('atlas 580')).toBeTruthy();
  });

  it('falls back to the newest sweep for an account with no alliance', () => {
    render(<MapPage serverId={null} />);
    expect(screen.getByText('atlas 578')).toBeTruthy();
  });
});

describe('a base found on another map', () => {
  it('opens that map on the base, and a server picked by hand lets go of it', () => {
    render(<MapPage serverId={580} />);
    expect(screen.getByText('arrival none')).toBeTruthy();
    fireEvent.click(screen.getByText('found on 579'));
    expect(screen.getByText('atlas 579')).toBeTruthy();
    expect(screen.getByText('arrival 42')).toBeTruthy();
    fireEvent.click(screen.getByText('pick 580'));
    expect(screen.getByText('atlas 580')).toBeTruthy();
    expect(screen.getByText('arrival none')).toBeTruthy();
  });
});

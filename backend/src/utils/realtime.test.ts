import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dbMock = vi.hoisted(() => ({
  channel: vi.fn(),
}));

vi.mock('../config/db', () => ({
  dbAdmin: dbMock,
}));

interface FakeChannel {
  subscribe: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  callback?: (status: string) => void;
}

function makeFakeChannel(overrides: Partial<FakeChannel> = {}): FakeChannel {
  return {
    subscribe: vi.fn(function (this: FakeChannel, cb?: (status: string) => void) {
      this.callback = cb;
      return this;
    }),
    send: vi.fn(async () => ({ error: null })),
    ...overrides,
  };
}

async function importPublish() {
  const mod = await import('./realtime');
  return mod.publishNotificationChanged;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.resetModules();
});

describe('publishNotificationChanged', () => {
  it("publie un broadcast sur le canal de l'audience demand�e", async () => {
    const fake = makeFakeChannel();
    dbMock.channel.mockReturnValue(fake as unknown);

    const publish = await importPublish();
    await publish('admin');

    expect(dbMock.channel).toHaveBeenCalledWith('ilehya:notifications:admin');
    expect(fake.subscribe).toHaveBeenCalledTimes(1);
    expect(fake.send).toHaveBeenCalledWith({
      type: 'broadcast',
      event: 'changed',
      payload: {},
    });
  });

  it("r�utilise le canal (un seul abonnement) pour les publications suivantes d'un m�me public", async () => {
    const fake = makeFakeChannel();
    dbMock.channel.mockReturnValue(fake as unknown);

    const publish = await importPublish();
    await publish('gerant');
    await publish('gerant');

    expect(dbMock.channel).toHaveBeenCalledTimes(1);
    expect(fake.subscribe).toHaveBeenCalledTimes(1);
    expect(fake.send).toHaveBeenCalledTimes(2);
  });

  it('publie sur chaque audience demand�e', async () => {
    const fake = makeFakeChannel();
    dbMock.channel.mockReturnValue(fake as unknown);

    const publish = await importPublish();
    await publish('admin', 'gerant');

    expect(dbMock.channel).toHaveBeenCalledWith('ilehya:notifications:admin');
    expect(dbMock.channel).toHaveBeenCalledWith('ilehya:notifications:gerant');
    expect(fake.send).toHaveBeenCalledTimes(2);
  });

  it("ne l�ve jamais d'erreur quand l'envoi �choue", async () => {
    const fake = makeFakeChannel({
      send: vi.fn(async () => ({ error: new Error('socket ferm�e') })),
    });
    dbMock.channel.mockReturnValue(fake as unknown);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const publish = await importPublish();
    await expect(publish('client')).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("ignore silencieusement un client sans canal realtime (doubles de test sans `channel`)", async () => {
    const original = dbMock.channel;
    delete (dbMock as { channel?: unknown }).channel;

    try {
      const publish = await importPublish();
      await expect(publish('admin', 'client')).resolves.toBeUndefined();
    } finally {
      dbMock.channel = original;
    }
  });
});

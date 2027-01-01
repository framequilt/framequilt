import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { createHandler, registerHandler } from '../../../src/main/ipc';
import { ajv } from '../../../src/main/validation/layer-rules';
import { answerSchemas, payloadSchemas } from '../../../src/shared/ipc';

describe('createHandler', () => {
  it('returns the handler value for a valid payload', async () => {
    const run = createHandler('menu:setState', () => null);
    expect(await run({ enabled: ['settings.open'] })).toEqual({ ok: true, value: null });
  });

  it.each([
    ['a missing field', {}],
    ['an unknown action id', { enabled: ['format.disk'] }],
    ['a wrong type', 'settings.open'],
    ['an extra key', { enabled: [], extra: true }],
    ['a label for an action that takes none', { enabled: [], labels: { 'settings.open': 'Open' } }],
    ['an empty label', { enabled: [], labels: { 'edit.undo': '' } }],
    ['a label that is too long', { enabled: [], labels: { 'edit.undo': 'x'.repeat(201) } }],
    ['a label that is not text', { enabled: [], labels: { 'edit.redo': 3 } }],
    ['a text focus flag that is not a boolean', { enabled: [], textFocus: 'yes' }],
  ])('returns invalid-payload for %s without calling the handler', async (_name, payload) => {
    let called = false;
    const run = createHandler('menu:setState', () => {
      called = true;
      return null;
    });
    const result = await run(payload);
    expect(result).toEqual({ ok: false, error: { code: 'invalid-payload', message: expect.any(String) as string } });
    expect(called).toBe(false);
  });

  it('accepts undo and redo labels in the menu state', async () => {
    const run = createHandler('menu:setState', () => null);
    expect(await run({ enabled: ['edit.undo'], labels: { 'edit.undo': 'Undo Move', 'edit.redo': 'Redo' } })).toEqual({ ok: true, value: null });
  });

  it('accepts the text focus flag in the menu state', async () => {
    const run = createHandler('menu:setState', () => null);
    expect(await run({ enabled: ['edit.copy'], textFocus: true })).toEqual({ ok: true, value: null });
  });

  it('accepts no payload only on channels that take none', async () => {
    const run = createHandler('app:version', () => '1.2.3');
    expect(await run(null)).toEqual({ ok: true, value: '1.2.3' });
    expect(await run({ any: 1 })).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
  });

  it.each([
    ['en', true],
    ['pt-BR', true],
    ['zh-Hant-TW', true],
    ['abcd', false],
    ['en-x', false],
    ['en_GB', false],
    ['', false],
    ['x'.repeat(36), false],
  ])('takes the language %j as a setting: %s', async (language, taken) => {
    const run = createHandler('settings:set', () => ({ appearance: 'system', language }));
    expect((await run({ language })).ok).toBe(taken);
  });

  it('passes bytes to the SVG handler', async () => {
    const run = createHandler('svg:rasterise', (bytes) => ({ refused: bytes.byteLength > 2 ? 'too-large' : 'not-drawable' }));
    expect(await run(new Uint8Array(3))).toEqual({ ok: true, value: { refused: 'too-large' } });
  });

  it('passes bytes to the HEIC handler', async () => {
    const run = createHandler('heic:decode', (bytes) => ({ refused: bytes.byteLength > 2 ? 'file-too-large' : 'unreadable' }));
    expect(await run(new Uint8Array(3))).toEqual({ ok: true, value: { refused: 'file-too-large' } });
  });

  describe.each(['svg:rasterise', 'heic:decode'] as const)('%s', (channel) => {
    it.each([
      ['text', '<svg/>'],
      ['an array of numbers', [60, 115, 118, 103, 47, 62]],
      ['an ArrayBuffer', new ArrayBuffer(4)],
      ['another typed array', new Uint16Array(4)],
      ['an object shaped like bytes', { byteLength: 4, length: 4, 0: 60 }],
      ['nothing', null],
    ])('refuses %s as a payload without calling the handler', async (_name, payload) => {
      let called = false;
      const run = createHandler(channel, () => {
        called = true;
        return { refused: 'too-slow' };
      });
      expect(await run(payload)).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
      expect(called).toBe(false);
    });
  });

  const star = { id: '00000000-0000-4000-8000-000000000001', name: 'Star', type: 'shape', kind: 'star', x: 0, y: 0, w: 10, h: 10, rotation: 0, opacity: 1, locked: false, hidden: false };

  it('passes a shape on to be saved and an id to be removed', async () => {
    const empty = { elements: [], skipped: 0 };
    expect(await createHandler('elements:save', () => empty)(star)).toEqual({ ok: true, value: empty });
    expect(await createHandler('elements:remove', () => empty)({ id: star.id })).toEqual({ ok: true, value: empty });
    expect(await createHandler('elements:list', () => empty)(null)).toEqual({ ok: true, value: empty });
  });

  it.each([
    ['elements:save', 'nothing', null],
    ['elements:save', 'an unknown field', { ...star, file: '/etc/passwd' }],
    ['elements:save', 'a number that is none', { ...star, x: NaN }],
    ['elements:save', 'a layer of another kind', { ...star, type: 'group', children: [] }],
    ['elements:save', 'a layer without a type', { ...star, type: undefined }],
    ['elements:remove', 'a path as the id', { id: '../settings.json' }],
    ['elements:remove', 'a file beside the id', { id: star.id, file: 'mine.json' }],
    ['elements:remove', 'a bare id', star.id],
    ['elements:list', 'a file name', 'mine.json'],
  ] as const)('refuses to run %s for %s', async (channel, _name, payload) => {
    let called = false;
    const run = createHandler(channel, () => {
      called = true;
      return { unreadable: true };
    });
    expect(await run(payload)).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
    expect(called).toBe(false);
  });

  it.each(['folder:choose', 'folder:next', 'folder:refresh', 'folder:stop'] as const)('refuses every payload on %s, so the page can name no folder and no file', async (channel) => {
    let called = false;
    const run = createHandler(channel, () => {
      called = true;
      throw new Error('called');
    });
    for (const payload of ['/etc', '../x.png', 'C:\\Users', '', { path: '/etc' }, { name: 'x.png' }, ['/etc'], 1, true]) {
      expect(await run(payload)).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
    }
    expect(called).toBe(false);
  });

  const shots = { id: 1, name: 'Shots', state: 'watching' } as const;

  it('gives the page a file of the watched folder', async () => {
    const answer = { folder: shots, file: { name: "it's 100% (é).png", bytes: new Uint8Array(3) } };
    expect(await createHandler('folder:next', () => answer)(null)).toEqual({ ok: true, value: answer });
    expect(await createHandler('folder:next', () => ({ folder: null, file: null }))(null)).toEqual({ ok: true, value: { folder: null, file: null } });
    expect(await createHandler('folder:choose', () => shots)(null)).toEqual({ ok: true, value: shots });
  });

  it.each(['/Users/me/x.png', 'a/x.png', 'a\\x.png', 'C:\\x.png', '..', '.', '.hidden.png', ''])('sends no file under the name %j', async (name) => {
    const run = createHandler('folder:next', () => ({ folder: shots, file: { name, bytes: new Uint8Array(3) } }));
    expect(await run(null)).toMatchObject({ ok: false, error: { code: 'internal' } });
  });

  it.each([
    ['a path as the name of the folder', { ...shots, name: '/Users/me/Shots' }],
    ['a Windows path as the name of the folder', { ...shots, name: 'C:\\Shots' }],
    ['a path beside the name', { ...shots, path: '/Users/me/Shots' }],
  ])('sends no answer with %s', async (_name, folder) => {
    expect(await createHandler('folder:choose', () => folder)(null)).toMatchObject({ ok: false, error: { code: 'internal' } });
    expect(await createHandler('folder:next', () => ({ folder, file: null }))(null)).toMatchObject({ ok: false, error: { code: 'internal' } });
  });

  it.each([['another word', 'watch'], ['a list of arguments', ['simulator', '--display=1']], ['an object', { source: 'android', path: '/bin/sh' }], ['nothing', null]])('starts no capture for %s', async (_name, payload) => {
    const captured = vi.fn(() => ({ refused: 'failed' as const }));
    expect(await createHandler('capture:take', captured)(payload)).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
    expect(captured).not.toHaveBeenCalled();
  });

  it('sends the page no words of a capture tool', async () => {
    const answer = { refused: 'failed' as const, errors: '/Users/me/adb: closed' };
    expect(await createHandler('capture:take', () => answer)('android')).toMatchObject({ ok: false, error: { code: 'internal' } });
  });

  // A broken rule would otherwise show only when its channel gets a message.
  it.each([...Object.entries(payloadSchemas).map((entry) => ['payload', ...entry] as const), ...Object.entries(answerSchemas).map((entry) => ['answer', ...entry] as const)])('has %s rules for %s that compile', (_kind, _channel, schema) => {
    expect(() => ajv.compile(schema)).not.toThrow();
  });

  it('compiles the rules of a channel on its first message, not when the handler is made', async () => {
    const compile = vi.spyOn(ajv, 'compile');
    try {
      const run = createHandler('folder:next', () => ({ folder: null, file: null }));
      expect(compile).not.toHaveBeenCalled();
      expect(await run('x')).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
      expect(compile).toHaveBeenCalled();
    } finally {
      compile.mockRestore();
    }
  });

  it('turns a thrown error into an internal error without its details', async () => {
    const run = createHandler('settings:get', () => {
      throw new Error('EACCES: /secret/path');
    });
    const result = await run(null);
    expect(result).toMatchObject({ ok: false, error: { code: 'internal' } });
    expect(JSON.stringify(result)).not.toContain('secret');
  });
});

describe('registerHandler', () => {
  type Listener = Parameters<IpcMain['handle']>[1];

  const register = (trusted: boolean) => {
    const calls: unknown[] = [];
    let listener: Listener | undefined;
    const ipcMain = {
      handle: (_channel: string, registered: Listener) => {
        listener = registered;
      },
    };
    registerHandler(ipcMain, () => trusted, 'menu:setState', (payload) => {
      calls.push(payload);
      return null;
    });
    const invoke = async (...args: unknown[]): Promise<unknown> => {
      if (!listener) throw new Error('no handler registered');
      return (await listener({} as IpcMainInvokeEvent, ...args)) as unknown;
    };
    return { calls, invoke };
  };

  it('runs the handler for a trusted sender with one valid payload', async () => {
    const { calls, invoke } = register(true);
    expect(await invoke({ enabled: [] })).toEqual({ ok: true, value: null });
    expect(calls).toEqual([{ enabled: [] }]);
  });

  it('rejects a sender that is not the app page without calling the handler', async () => {
    const { calls, invoke } = register(false);
    expect(await invoke({ enabled: [] })).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
    expect(calls).toEqual([]);
  });

  it('rejects more than one argument without calling the handler', async () => {
    const { calls, invoke } = register(true);
    expect(await invoke({ enabled: [] }, 'extra')).toMatchObject({ ok: false, error: { code: 'invalid-payload' } });
    expect(calls).toEqual([]);
  });
});

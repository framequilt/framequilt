import { Ajv } from 'ajv';
import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { payloadSchemas, type InvokeChannel, type IpcContract, type IpcErrorCode, type Result } from '../shared/ipc';
import { t } from './i18n';

type Request<C extends InvokeChannel> = IpcContract[C]['request'];
type Response<C extends InvokeChannel> = IpcContract[C]['response'];
type Handler<C extends InvokeChannel> = (payload: Request<C>) => Response<C> | Promise<Response<C>>;

const ajv = new Ajv();
// Byte payloads arrive through structured clone as Uint8Array, which no JSON type describes.
ajv.addKeyword({ keyword: 'uint8Array', schemaType: 'boolean', validate: (_schema: boolean, data: unknown) => data instanceof Uint8Array });

const failure = (code: IpcErrorCode): Result<never> => ({
  ok: false,
  error: { code, message: t(code === 'invalid-payload' ? 'error.invalidPayload' : 'error.internal') },
});

export const createHandler = <C extends InvokeChannel>(channel: C, handler: Handler<C>) => {
  const validate = ajv.compile<Request<C>>(payloadSchemas[channel]);
  return async (payload: unknown): Promise<Result<Response<C>>> => {
    if (!validate(payload)) return failure('invalid-payload');
    try {
      return { ok: true, value: await handler(payload) };
    } catch (error) {
      console.error(`${channel} failed`, error);
      return failure('internal');
    }
  };
};

export const registerHandler = <C extends InvokeChannel>(
  ipcMain: Pick<IpcMain, 'handle'>,
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean,
  channel: C,
  handler: Handler<C>,
): void => {
  const run = createHandler(channel, handler);
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    if (!isTrustedSender(event) || args.length > 1) return failure('invalid-payload');
    // A channel without a payload is invoked with no argument, which arrives as undefined.
    return run(args[0] ?? null);
  });
};

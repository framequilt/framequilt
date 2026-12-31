import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import { answerSchemas, payloadSchemas, type InvokeChannel, type IpcContract, type IpcErrorCode, type Result } from '../shared/ipc';
import { t } from './i18n';
import { ajv } from './validation/layer-rules';

type Request<C extends InvokeChannel> = IpcContract[C]['request'];
type Response<C extends InvokeChannel> = IpcContract[C]['response'];
type Handler<C extends InvokeChannel> = (payload: Request<C>) => Response<C> | Promise<Response<C>>;

// Byte payloads arrive through structured clone as Uint8Array, which no JSON type describes.
ajv.addKeyword({ keyword: 'uint8Array', schemaType: 'boolean', validate: (_schema: boolean, data: unknown) => data instanceof Uint8Array });

const failure = (code: IpcErrorCode): Result<never> => ({
  ok: false,
  error: { code, message: t(code === 'invalid-payload' ? 'error.invalidPayload' : 'error.internal') },
});

export const createHandler = <C extends InvokeChannel>(channel: C, handler: Handler<C>) => {
  const answers = answerSchemas[channel];
  return async (payload: unknown): Promise<Result<Response<C>>> => {
    // Compiled on the first message, then kept by ajv, so rules that a session never needs take no memory: 8 MB for saved elements.
    if (!ajv.validate<Request<C>>(payloadSchemas[channel], payload)) return failure('invalid-payload');
    try {
      const value = await handler(payload);
      if (answers !== undefined && !ajv.validate(answers, value)) throw new Error('The answer breaks the rules of its channel');
      return { ok: true, value };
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

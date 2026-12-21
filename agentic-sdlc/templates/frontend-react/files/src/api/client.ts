// The typed gateway client. The browser holds no credentials: the gateway adds them on the way to the backend.
import { send } from './transport';

export { GatewayError } from './transport';

export const gateway = {
  get: (path: string): Promise<unknown> => send('GET', path),
  post: (path: string, body: unknown): Promise<unknown> => send('POST', path, body),
};

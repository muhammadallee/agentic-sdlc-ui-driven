// The only place that touches the network. Everything else goes through the typed gateway client in client.ts.
export class GatewayError extends Error {
  readonly status: number;
  readonly detail: string | null;
  constructor(status: number, detail: string | null) {
    super(detail ?? `The server answered ${status}`);
    this.name = 'GatewayError';
    this.status = status;
    this.detail = detail;
  }
}

export async function send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method,
    headers: { Accept: 'application/json, application/problem+json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  const parsed: unknown = text === '' ? null : JSON.parse(text);
  if (!response.ok) {
    const detail = typeof parsed === 'object' && parsed !== null && 'detail' in parsed && typeof parsed.detail === 'string' ? parsed.detail : null;
    throw new GatewayError(response.status, detail);
  }
  return parsed;
}

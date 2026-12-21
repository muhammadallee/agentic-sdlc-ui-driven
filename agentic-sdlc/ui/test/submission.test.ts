import { afterEach, expect, it, vi } from 'vitest';
import { api, createSubmissionKeys } from '../src/api.ts';

afterEach(() => vi.unstubAllGlobals());

it('reuses create keys only for the same wizard and payload after a lost reply', async () => {
  const keys: string[] = [];
  vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => {
    keys.push(new Headers(init.headers).get('idempotency-key')!);
    return Promise.reject(new Error('lost reply'));
  }));
  const keyFor = createSubmissionKeys();
  const input = { workspace_id: 'w', title: 'Bookmarks', flow: 'feature', requirements: 'Save a link' };
  for (let i = 0; i < 2; i++) {
    await expect(api.createWorkspace('Links', keyFor({ name: 'Links' }))).rejects.toThrow('lost reply');
    await expect(api.createIteration(input, keyFor({ ...input }))).rejects.toThrow('lost reply');
  }
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toBe(keys[2]);
  expect(keys[1]).toBe(keys[3]);
  expect(keys[0]).not.toBe(keys[1]);
  expect(keyFor({ ...input, title: 'Other' })).not.toBe(keys[1]);
  expect(createSubmissionKeys()(input)).not.toBe(keys[1]);
});

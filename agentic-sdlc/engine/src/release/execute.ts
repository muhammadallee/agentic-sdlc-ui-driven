/**
 * The two parts of a release that change GitLab: tagging, then publishing (plan section 7.3, steps 6 to 9).
 *
 * GitLab has no transaction across repositories, so both are written to be run again. Each run reads
 * what is already there, refuses anything that does not match the frozen intent, and creates only what
 * is missing. Nothing is ever moved, replaced or deleted.
 */
import { createHash } from 'node:crypto';
import type { ReleaseClient, ReleaseLink } from '../gitlab/release-client.ts';
import type { Role } from './scope.ts';

/** What was decided before the first tag. Persisted by the caller, and the same on every retry. */
export interface ReleaseIntent {
  release_id: string;
  version: string;
  /** The changed repositories, each with the exact commit to tag. */
  components: { role: Role; project_id: number; sha: string }[];
}

export type TagResult =
  | { status: 'tagged' }
  | { status: 'conflict'; reason: string }
  | { status: 'failed'; reason: string }
  | { status: 'partial'; reason: string; done: Role[]; missing: Role[] };

export const PACKAGE = 'agentic-release';
export const MANIFEST_FILE = 'release-manifest.json';
const tagName = (intent: ReleaseIntent) => `v${intent.version}`;
/** Every release tag matches this, so one protection covers all of them. Only Maintainers may create a tag that matches. */
const TAG_PATTERN = 'v*';
const MAINTAINER = 40;
/** Written into the tag. It is how a later run knows the tag is this release's own. */
const tagMessage = (intent: ReleaseIntent) => `Agentic-SDLC release ${intent.release_id}, version ${intent.version}`;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

type Component = ReleaseIntent['components'][number];

/** 'ours' if the intended tag exists, 'missing' if no tag exists, otherwise why it cannot be used. */
async function inspectTag(client: ReleaseClient, intent: ReleaseIntent, component: Component): Promise<'ours' | 'missing' | { conflict: string }> {
  const found = await client.tag(component.project_id, tagName(intent));
  if (!found) return 'missing';
  if (found.sha !== component.sha) return { conflict: `${component.role}: tag ${tagName(intent)} already exists at ${found.sha.slice(0, 12)}, but this release verified ${component.sha.slice(0, 12)}. A person has to look at it; it will not be moved.` };
  if (found.message.trim() !== tagMessage(intent)) return { conflict: `${component.role}: tag ${tagName(intent)} already exists and was not created by this release. A person has to look at it.` };
  return 'ours';
}

/**
 * Whether the release tags are protected well enough. GitLab cannot change a protection in place, and removing
 * one to replace it would leave the tags open in between, so one that is too wide is for a person to narrow.
 */
async function protection(client: ReleaseClient, component: Component): Promise<'strict' | 'none' | { tooWide: string }> {
  const current = await client.tagProtection(component.project_id, TAG_PATTERN);
  if (!current) return 'none';
  // Level 0 is "no one". Anything that is not a plain level, such as a single user, counts as too wide.
  if (current.create.length > 0 && current.create.every((level) => level === 0 || level >= MAINTAINER)) return 'strict';
  return { tooWide: `${component.role}: the ${TAG_PATTERN} tags in GitLab are open to more than Maintainers, or to a single user, group or key. Restrict them to Maintainers under Settings > Repository > Protected tags, then continue the release.` };
}

export async function tagRelease(client: ReleaseClient, intent: ReleaseIntent, beforeWrite?: () => Promise<string | null>): Promise<TagResult> {
  const missing: Component[] = [];
  const done: Role[] = [];
  /** Repositories that have their tag, but whose protection was taken away since. */
  const unprotected: Component[] = [];
  try {
    // Every repository is inspected before the first tag, so a conflict in the last one costs nothing.
    for (const component of intent.components) {
      const state = await inspectTag(client, intent, component);
      if (state === 'ours') done.push(component.role);
      else if (state === 'missing') missing.push(component);
      else return { status: 'conflict', reason: state.conflict };
    }
    // Also those that have their tag already: the rule keeps that tag, and covers every later release.
    for (const component of intent.components) {
      const found = await protection(client, component);
      if (found === 'none' && !missing.includes(component)) unprotected.push(component);
      if (typeof found === 'object') return done.length === 0
        ? { status: 'failed', reason: found.tooWide }
        : { status: 'partial', reason: found.tooWide, done, missing: missing.map((c) => c.role) };
    }
  } catch (error) {
    return { status: 'failed', reason: messageOf(error) };
  }

  for (const component of unprotected) {
    let failure: string | null;
    try {
      failure = await beforeWrite?.() ?? null;
      if (!failure) await client.protectTags(component.project_id, TAG_PATTERN, MAINTAINER);
    } catch (error) {
      failure = messageOf(error);
    }
    if (failure) return { status: 'partial', reason: failure, done, missing: missing.map((c) => c.role) };
  }

  for (const [index, component] of missing.entries()) {
    let failure: string | null = null;
    try {
      const found = await protection(client, component);
      if (typeof found === 'object') throw new Error(found.tooWide);
      const writes = [
        ...(found === 'none' ? [() => client.protectTags(component.project_id, TAG_PATTERN, MAINTAINER)] : []),
        () => client.createTag(component.project_id, tagName(intent), component.sha, tagMessage(intent)),
      ];
      for (const write of writes) {
        // Earlier writes and repositories may have taken time. Check again before each one.
        const blocked = await beforeWrite?.();
        if (blocked) return done.length === 0
          ? { status: 'failed', reason: blocked }
          : { status: 'partial', reason: blocked, done, missing: missing.slice(index).map((c) => c.role) };
        await write();
      }
    } catch (error) {
      failure = messageOf(error);
    }
    // Read it back whether or not the call succeeded: a lost reply is not a missing tag.
    let state: Awaited<ReturnType<typeof inspectTag>>;
    try {
      state = await inspectTag(client, intent, component);
    } catch (error) {
      state = { conflict: messageOf(error) };
    }
    if (state === 'ours') {
      done.push(component.role);
      continue;
    }
    const reason = state === 'missing' ? (failure ?? `${component.role}: the tag was not there after creating it`) : state.conflict;
    if (done.length === 0) return { status: 'failed', reason };
    return { status: 'partial', reason, done, missing: missing.slice(index).map((c) => c.role) };
  }
  return { status: 'tagged' };
}

export interface PublishedAsset {
  name: string;
  sha256: string;
  url: string;
}
export type PublishResult =
  | { status: 'published'; assets: PublishedAsset[] }
  | { status: 'conflict'; reason: string }
  | { status: 'partial'; reason: string };

const sha256 = (content: Uint8Array) => createHash('sha256').update(content).digest('hex');

export async function publishRelease(client: ReleaseClient, intent: ReleaseIntent, options: { hostProjectId: number; description: string; assets: { name: string; content: Uint8Array }[] }): Promise<PublishResult> {
  const host = options.hostProjectId;
  const published: PublishedAsset[] = options.assets.map((asset) => ({ name: asset.name, sha256: sha256(asset.content), url: client.packageFileUrl(host, PACKAGE, intent.version, asset.name) }));
  const links: ReleaseLink[] = published.map(({ name, url }) => ({ name, url }));
  const sameRelease = (found: { description: string; links: ReleaseLink[] }) =>
    found.description === options.description && JSON.stringify([...found.links].sort((a, b) => a.name.localeCompare(b.name))) === JSON.stringify([...links].sort((a, b) => a.name.localeCompare(b.name)));

  try {
    for (const component of intent.components) {
      const state = await inspectTag(client, intent, component);
      if (state === 'missing') return { status: 'conflict', reason: `${component.role}: tag ${tagName(intent)} does not exist, so this release cannot be published.` };
      if (state !== 'ours') return { status: 'conflict', reason: state.conflict };
    }
    const toUpload: { name: string; content: Uint8Array }[] = [];
    for (const asset of options.assets) {
      const existing = await client.packageFile(host, PACKAGE, intent.version, asset.name);
      if (existing === null) toUpload.push(asset);
      else if (sha256(existing) !== sha256(asset.content)) return { status: 'conflict', reason: `${asset.name} already exists for version ${intent.version} with different content. It will not be replaced.` };
    }
    const toRelease: Component[] = [];
    for (const component of intent.components) {
      const existing = await client.release(component.project_id, tagName(intent));
      if (existing === null) toRelease.push(component);
      else if (!sameRelease(existing)) return { status: 'conflict', reason: `${component.role}: a GitLab release for ${tagName(intent)} already exists with other content. It will not be changed.` };
    }

    for (const asset of toUpload) {
      await client.putPackageFile(host, PACKAGE, intent.version, asset.name, asset.content);
      const stored = await client.packageFile(host, PACKAGE, intent.version, asset.name);
      if (stored === null || sha256(stored) !== sha256(asset.content)) return { status: 'partial', reason: `${asset.name} did not download as it was uploaded.` };
    }
    for (const component of toRelease) {
      await client.createRelease(component.project_id, { tag: tagName(intent), name: intent.version, description: options.description, links });
    }
    for (const component of intent.components) {
      const found = await client.release(component.project_id, tagName(intent));
      if (!found || !sameRelease(found)) return { status: 'partial', reason: `${component.role}: the GitLab release could not be verified after creating it.` };
    }
  } catch (error) {
    return { status: 'partial', reason: messageOf(error) };
  }
  return { status: 'published', assets: published };
}

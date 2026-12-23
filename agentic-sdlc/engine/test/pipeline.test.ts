/** The pipeline a real run adds to a repository that has none. */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { renderPipeline } from '../src/live/pipeline.ts';

const templates = fileURLToPath(new URL('../../templates', import.meta.url));
const render = async (files: Record<string, string>) => {
  const text = await renderPipeline(templates, (path) => Promise.resolve(files[path] ?? null));
  expect(text ?? '').not.toContain('{{');
  return text === null ? null : parse(text) as { image: string; test: { script: string[] } };
};

describe('renderPipeline', () => {
  it('runs the scripts a Node project has, and only those', async () => {
    const pipeline = await render({ 'package.json': JSON.stringify({ engines: { node: '>=20.1' }, scripts: { build: 'vite build', test: 'vitest run', e2e: 'playwright test' } }), 'package-lock.json': '{}' });
    expect(pipeline).toMatchObject({ image: 'node:20', test: { script: ['npm ci --cache .npm --prefer-offline', 'npm run test', 'npm run build'] } });
  });
  it('uses the Java version of a Maven project', async () => {
    const pipeline = await render({ 'pom.xml': '<properties><java.version>17</java.version></properties>' });
    expect(pipeline).toMatchObject({ image: 'maven:3-eclipse-temurin-17', test: { script: ['mvn --batch-mode --no-transfer-progress test'] } });
  });
  it('uses the wrapper of a Gradle project', async () => {
    expect((await render({ 'build.gradle.kts': 'languageVersion = JavaLanguageVersion.of(21)', gradlew: '#!/bin/sh' }))?.test.script).toEqual(['chmod +x gradlew', './gradlew --no-daemon test']);
    expect(await render({ 'build.gradle': '' })).toBeNull();
  });
  it('adds none when it is not clear what to run', async () => {
    expect(await render({ 'README.md': 'x' })).toBeNull();
    expect(await render({ 'package.json': 'not json' })).toBeNull();
    expect(await render({ 'package.json': JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) })).toBeNull();
  });
  it('lets nothing but a version number through from the repository', async () => {
    const pipeline = await render({ 'package.json': JSON.stringify({ engines: { node: '22\nscript: [rm -rf /]' }, scripts: { test: 'x' } }) });
    expect(pipeline?.image).toBe('node:22');
  });
});

/**
 * The row config (src/config.ts) and the bundle patch's DSH_ALWAYS_ON_CDN
 * default. DSH sends a plugin's top-level `volatile()` fields to the browser,
 * so `cdn` must stay one; the patch's `!!js` scalar is evaluated here the way
 * the Loader does (`with (ctx) { return eval(expr) }`, cordis-plugin-loader).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Config } from '../src/config.ts';

test('cdn defaults to true and accepts false', () => {
  assert.equal(Config({}).cdn.get(), true);
  assert.equal(Config({ cdn: true }).cdn.get(), true);
  assert.equal(Config({ cdn: false }).cdn.get(), false);
});

test('cdn refuses a non-boolean, so a typo fails the row instead of guessing', () => {
  // What a hand-written profile patch could hold; the schema's type rules it out.
  const raw = (value: unknown) => ({ cdn: value }) as unknown as Parameters<typeof Config>[0];
  assert.throws(() => Config(raw('false')));
  assert.throws(() => Config(raw(0)));
});

test('cdn is a top-level volatile field, the only kind DSH syncs to the browser', () => {
  const field = (Config as unknown as { dict: Record<string, { meta: { volatile?: boolean } }> })
    .dict.cdn;
  assert.equal(field?.meta.volatile, true);
});

const patch = readFileSync(join(import.meta.dirname, '../cordis.patch.yml'), 'utf8');
const cdnExpression = /^\s*cdn: !!js "([^"]*)"$/m.exec(patch)?.[1];
const evaluate = new Function('ctx', 'expr', 'with (ctx) { return eval(expr) }') as (
  ctx: object,
  expr: string,
) => unknown;
const cdnFor = (env: Record<string, string>) => {
  assert.ok(cdnExpression, 'the bundle patch sets cdn from a !!js expression');
  return evaluate({ process: { env } }, cdnExpression);
};

test('DSH_ALWAYS_ON_CDN=0 turns the CDN off; unset or anything else leaves it on', () => {
  assert.equal(cdnFor({ DSH_ALWAYS_ON_CDN: '0' }), false);
  assert.equal(cdnFor({}), true);
  for (const value of ['1', '', 'false', 'no']) {
    assert.equal(cdnFor({ DSH_ALWAYS_ON_CDN: value }), true, JSON.stringify(value));
  }
});

test('the patch value is a boolean the schema accepts, for every env value', () => {
  const envs: Record<string, string>[] = [
    {},
    { DSH_ALWAYS_ON_CDN: '0' },
    { DSH_ALWAYS_ON_CDN: '1' },
  ];
  for (const env of envs) {
    const value = cdnFor(env);
    assert.ok(typeof value === 'boolean', `boolean for ${JSON.stringify(env)}`);
    assert.equal(Config({ cdn: value }).cdn.get(), value);
  }
});

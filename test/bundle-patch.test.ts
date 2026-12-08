/**
 * The bundle patch's DSH_ALWAYS_ON switch. Off ("0"), the patch must leave DSH
 * exactly as stock: the plugin row disabled, `nativeOpen` undefined (DSH then
 * detects a desktop by itself) and `open-in-app` enabled. Anything else keeps
 * today's behaviour. The Loader evaluates each `!!js` scalar as
 * `with (ctx) { return eval(expr) }` (cordis-plugin-loader); the expressions
 * below run the same way, against a context whose `process.env` is the case.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const patch = readFileSync(join(import.meta.dirname, '../cordis.patch.yml'), 'utf8');

/** The `!!js "…"` expression on the first line of the patch starting with `key:` after `- id: <row>` / `id: <row>`. */
function expression(row: string, key: string): string {
  const start = patch.search(new RegExp(`^\\s*-?\\s*id: ${row}$`, 'm'));
  assert.ok(start >= 0, `row ${row} in cordis.patch.yml`);
  const match = new RegExp(`^\\s*${key}: !!js "([^"]*)"$`, 'm').exec(patch.slice(start));
  assert.ok(match, `${row}.${key} is a !!js expression`);
  return match[1] as string;
}

const evaluate = new Function('ctx', 'expr', 'with (ctx) { return eval(expr) }') as (
  ctx: object,
  expr: string,
) => unknown;

/** The three switched values, as the Loader would resolve them under `env`. */
function resolve(env: Record<string, string>) {
  const ctx = { process: { env } };
  return {
    pluginDisabled: Boolean(evaluate(ctx, expression('dsh-always-on', 'disabled'))),
    nativeOpen: evaluate(ctx, expression('workspace-files', 'nativeOpen')),
    openInAppDisabled: Boolean(evaluate(ctx, expression('open-in-app', 'disabled'))),
  };
}

const ON = { pluginDisabled: false, nativeOpen: false, openInAppDisabled: true };
const STOCK = { pluginDisabled: true, nativeOpen: undefined, openInAppDisabled: false };

test('DSH_ALWAYS_ON unset: on, as before the switch existed', () => {
  assert.deepEqual(resolve({}), ON);
});

test('DSH_ALWAYS_ON=1: on', () => {
  assert.deepEqual(resolve({ DSH_ALWAYS_ON: '1' }), ON);
});

test('DSH_ALWAYS_ON=0: plugin off, and DSH left exactly as stock', () => {
  assert.deepEqual(resolve({ DSH_ALWAYS_ON: '0' }), STOCK);
});

test('any other DSH_ALWAYS_ON value counts as on', () => {
  for (const value of ['', 'yes', 'false', 'off', ' 0']) {
    assert.deepEqual(resolve({ DSH_ALWAYS_ON: value }), ON, JSON.stringify(value));
  }
});

test('the switch never sets nativeOpen to true: off is "undefined", so DSH detects the desktop', () => {
  for (const value of [undefined, '0', '1', 'yes']) {
    const env: Record<string, string> = value === undefined ? {} : { DSH_ALWAYS_ON: value };
    assert.notEqual(resolve(env).nativeOpen, true);
  }
});

test('nativeOpen is set on workspace-files only: DSH >= 0.2.3-alpha.4 refuses it on session-controller', () => {
  assert.equal(patch.search(/^\s*-?\s*id: session-controller$/m), -1);
});

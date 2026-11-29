import assert from 'node:assert/strict';
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';
import { test } from 'node:test';
import {
  admitCrossSiteNavigation,
  allowCrossSiteNavigation,
  isCrossSiteNavigation,
  type NavigationContext,
  type WebRequestListener,
} from '../src/navigation.ts';

/** The headers of a top-level link click, a PWA launch, or a sign-in return. */
const NAVIGATE = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' };

test('a safe top-level navigation from another site is admitted', () => {
  for (const method of ['GET', 'HEAD', 'get']) {
    assert.equal(isCrossSiteNavigation(method, NAVIGATE), true, method);
    assert.equal(
      isCrossSiteNavigation(method, { ...NAVIGATE, 'sec-fetch-dest': 'document' }),
      true,
    );
  }
});

test('a same-site or clientless request was never refused', () => {
  for (const site of ['none', 'same-origin', 'same-site', undefined]) {
    assert.equal(
      isCrossSiteNavigation('GET', {
        ...NAVIGATE,
        'sec-fetch-site': site,
      } as unknown as IncomingHttpHeaders),
      false,
    );
  }
  assert.equal(isCrossSiteNavigation('GET', {}), false);
});

test('only a navigation is admitted: not a fetch, a form post nor a frame', () => {
  // A fetch keeps its refusal, and so does a forged form: unsafe methods.
  assert.equal(
    isCrossSiteNavigation('GET', {
      ...NAVIGATE,
      'sec-fetch-mode': 'cors',
    } as unknown as IncomingHttpHeaders),
    false,
  );
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal(isCrossSiteNavigation(method, NAVIGATE), false, method);
  }
  // An embedded frame can read what it loads: not a page the user asked for.
  for (const dest of ['iframe', 'frame', 'empty']) {
    assert.equal(
      isCrossSiteNavigation('GET', {
        ...NAVIGATE,
        'sec-fetch-dest': dest,
      } as unknown as IncomingHttpHeaders),
      false,
      dest,
    );
  }
});

test('a repeated header is not the single value being matched', () => {
  assert.equal(
    isCrossSiteNavigation('GET', {
      'sec-fetch-site': ['cross-site', 'cross-site'],
      'sec-fetch-mode': 'navigate',
    } as unknown as IncomingHttpHeaders),
    false,
  );
});

test('the flag comes from the patch row, or from the environment', () => {
  assert.equal(allowCrossSiteNavigation(undefined, {}), false);
  assert.equal(allowCrossSiteNavigation({}, {}), false);
  assert.equal(allowCrossSiteNavigation(undefined, { DSH_ALLOW_CROSS_SITE_NAVIGATION: '1' }), true);
  assert.equal(
    allowCrossSiteNavigation(undefined, { DSH_ALLOW_CROSS_SITE_NAVIGATION: 'true' }),
    false,
    'only 1 turns it on',
  );
  assert.equal(
    allowCrossSiteNavigation(
      { allowCrossSiteNavigation: true },
      { DSH_ALLOW_CROSS_SITE_NAVIGATION: '0' },
    ),
    true,
  );
  assert.equal(
    allowCrossSiteNavigation(
      { allowCrossSiteNavigation: false },
      { DSH_ALLOW_CROSS_SITE_NAVIGATION: '1' },
    ),
    false,
    'the row wins over the environment',
  );
});

/** A Host context that records the one listener the plugin registers. */
function fakeCtx(): { listener: WebRequestListener | undefined; on: NavigationContext['on'] } {
  const seen: WebRequestListener[] = [];
  return {
    get listener() {
      return seen[0];
    },
    on(_name, listener) {
      seen.push(listener);
      return () => true;
    },
  };
}

test('the listener drops only Sec-Fetch-Site, and hands the request on', async () => {
  const ctx = fakeCtx();
  admitCrossSiteNavigation(ctx);
  const listener = ctx.listener;
  assert.ok(listener, 'one listener is registered');
  let served = 0;
  const next = async () => {
    served += 1;
  };
  const request = {
    method: 'GET',
    url: '/',
    headers: { ...NAVIGATE, 'sec-fetch-dest': 'document', cookie: 'dsh=1' },
  };
  await listener(request as unknown as IncomingMessage, {} as ServerResponse, next);
  // Everything but Sec-Fetch-Site is exactly as it arrived.
  assert.equal('sec-fetch-site' in request.headers, false);
  assert.deepEqual(request.headers, {
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
    cookie: 'dsh=1',
  });
  assert.equal(served, 1, 'the request still reaches dsh');

  // A request the fence may judge on its own is left exactly as it arrived.
  const kept = {
    method: 'POST',
    url: '/',
    headers: { ...NAVIGATE, origin: 'https://elsewhere.example' },
  };
  await listener(kept as unknown as IncomingMessage, {} as ServerResponse, next);
  assert.equal(kept.headers['sec-fetch-site'], 'cross-site');
  assert.equal(served, 2);
});

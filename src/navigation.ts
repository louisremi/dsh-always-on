/**
 * The opt-in relaxation of dsh's request-source fence, for one shape of
 * request: a top-level page navigation the browser marks `cross-site`.
 *
 * dsh 0.2.x answers every request whose `Sec-Fetch-Site` header says
 * `cross-site` with a bare `403 forbidden`, before any route runs (the
 * Connection plugin's source check). A Harness in a container is entered from
 * another site every day, because the browser-visible address is not where
 * the user came from:
 *
 *  - the Android home-screen app (a PWA) launches and re-navigates, and its
 *    last page was the sign-in site;
 *  - a link or bookmark lives on another site the user already trusts (an
 *    identity provider's own dashboard, a notes or chat app);
 *  - the sign-in round trip ends on another site's address, which is the norm
 *    under Tailscale's `*.ts.net` names: `.ts.net` is on the public suffix
 *    list, so `app.<tailnet>.ts.net` and `auth.<tailnet>.ts.net` are different
 *    sites to Chrome even inside one tailnet.
 *
 * Each of those arrives as `cross-site` and gets a 403 with no explanation,
 * which reads as "this deployment is broken". Setting
 * `allowCrossSiteNavigation` admits them. It stays off by default: the header
 * is a real cross-site request forgery signal, and only the case below is
 * given up. A cross-site form post, a `fetch` (`Sec-Fetch-Mode: cors`), an
 * embedded frame, and every unsafe method keep dsh's answer.
 */
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http';

/** Methods that change nothing on the Host, so a forged one achieves nothing. */
const SAFE_METHODS = new Set(['GET', 'HEAD']);

/** The plugin's own configuration, as written in a cordis patch row. */
export interface NavigationConfig {
  /**
   * Admit a top-level `GET`/`HEAD` navigation the browser marks `cross-site`
   * (see the module comment). Defaults to false, which keeps dsh's refusal.
   * `DSH_ALLOW_CROSS_SITE_NAVIGATION=1` sets it for a deployment that has no
   * patch file to edit.
   */
  allowCrossSiteNavigation?: boolean | undefined;
}

/** What resolving the flag reads besides the patch row. */
export type NavigationEnv = Record<string, string | undefined>;

/** The flag, resolved from the patch row over the environment fallback. */
export function allowCrossSiteNavigation(
  config: NavigationConfig | undefined,
  env: NavigationEnv = process.env,
): boolean {
  return config?.allowCrossSiteNavigation ?? env.DSH_ALLOW_CROSS_SITE_NAVIGATION === '1';
}

/** One header value; a repeated header is not the single value being matched. */
function header(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Whether the request is a top-level, safe-method page navigation the browser
 * marked `cross-site`: the shape of "the user followed a link, opened the
 * home-screen app, or came back from the sign-in site". A `POST` (a forged
 * form), a `fetch` (`Sec-Fetch-Mode: cors`), and a frame (`Sec-Fetch-Dest`)
 * are not it, and a client that sends no `Sec-Fetch-*` at all is not
 * cross-site by definition.
 */
export function isCrossSiteNavigation(
  method: string | undefined,
  headers: IncomingHttpHeaders,
): boolean {
  if (method === undefined || !SAFE_METHODS.has(method.toUpperCase())) return false;
  if (header(headers, 'sec-fetch-site') !== 'cross-site') return false;
  if (header(headers, 'sec-fetch-mode') !== 'navigate') return false;
  const destination = header(headers, 'sec-fetch-dest');
  return destination === undefined || destination === 'document';
}

/** One `webserver/request` waterfall listener, as dsh's web server dispatches it. */
export type WebRequestListener = (
  request: IncomingMessage,
  response: ServerResponse,
  next: () => Promise<void>,
) => Promise<void>;

/** What registering the listener needs from the Host context. */
export interface NavigationContext {
  on(
    name: 'webserver/request',
    listener: WebRequestListener,
    options?: { prepend?: boolean },
  ): () => boolean;
}

/**
 * Hide `Sec-Fetch-Site: cross-site` from dsh's source check on the requests
 * {@link isCrossSiteNavigation} selects, then hand the request on untouched:
 * the Host's own routes, its authentication and its own file fence all still
 * apply. Registered first (`prepend`), so a later listener cannot see the
 * header the fence would have refused on.
 * @returns what removes the listener again.
 */
export function admitCrossSiteNavigation(ctx: NavigationContext): () => void {
  const dispose = ctx.on(
    'webserver/request',
    async (request, _response, next) => {
      if (isCrossSiteNavigation(request.method, request.headers)) {
        delete request.headers['sec-fetch-site'];
      }
      await next();
    },
    { prepend: true },
  );
  return () => {
    dispose();
  };
}

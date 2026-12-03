/**
 * The plugin's row config. Its one field is read by the browser half, so it is
 * `volatile()`: DSH sends a plugin's top-level volatile fields to the owner's
 * page with the client module graph, and updates them there in place when the
 * row changes. Nothing on the Host reads it.
 *
 * `@deepseek-ai/schemastery` is the schema library DSH itself ships; a profile
 * plugin resolves it from the DSH installation, so this package declares no
 * dependency on it.
 */
import z from '@deepseek-ai/schemastery';

/**
 * `cdn`: whether the editor loads Monaco from jsDelivr. `false` opens files
 * straight in the plain-text editor and never contacts the CDN, for networks
 * that cannot or must not reach it. The bundle patch sets it from the
 * `DSH_ALWAYS_ON_CDN` environment variable (`0` turns it off).
 */
export const Config = z.object({
  cdn: z
    .boolean()
    .default(true)
    .description(
      'Load the Monaco code editor from cdn.jsdelivr.net (false: plain-text editor, no CDN request).',
    )
    .volatile(),
});

/** The resolved config, as `apply` receives it: a volatile field is a reference. */
export interface PluginConfig {
  cdn: { get(): boolean };
}

import type {
  ChangeSummary,
  ConnectionService,
  DownloadFs,
  LiveSession,
  SandboxPolicy,
  SaveFs,
  SessionPersistence,
  SessionQueryService,
  WorkspaceFilesService,
} from './context.ts';
import {
  CREATE_FILE_PATH,
  CREATE_FOLDER_PATH,
  handleCreateFile,
  handleCreateFolder,
} from './create-route.ts';
import { registerDownloadRoute } from './download-route.ts';
import {
  DELETE_FILE_PATH,
  DELETE_FOLDER_PATH,
  handleDeleteFile,
  handleDeleteFolder,
  handleRenameFile,
  handleRenameFolder,
  handleRestore,
  RENAME_FILE_PATH,
  RENAME_FOLDER_PATH,
  RESTORE_PATH,
} from './entry-route.ts';
import {
  DOWNLOAD_FOLDER_PATH,
  handleDownloadFolder,
  handleFolderSummary,
  SUMMARY_PATH,
} from './folder-route.ts';
import { registerRoute } from './http.ts';
import {
  admitCrossSiteNavigation,
  allowCrossSiteNavigation,
  type NavigationConfig,
  type NavigationContext,
} from './navigation.ts';
import { startPurge } from './purge.ts';
import { registerSaveRoute } from './save-route.ts';
import { sweepUploadParts } from './sweep.ts';
import { handleUpload, UPLOAD_FILE_PATH } from './upload-route.ts';

/** Services the routes need: auth fence, filesystem, session lookups. */
export const inject = [
  'connection',
  'fs',
  'sessionQuery',
  'workspaceFiles',
  'sandboxPolicy',
  'workspaceChanges',
  'sessions',
  // For the `webserver/request` waterfall (src/navigation.ts), which dsh
  // dispatches on its WebServer instance.
  'webServer',
];

/** Host half of the plugin: the cordis context the routes consume. */
export interface PluginContext extends NavigationContext {
  connection: ConnectionService;
  fs: DownloadFs & SaveFs;
  sessionQuery: SessionQueryService;
  workspaceFiles: WorkspaceFilesService;
  workspaceChanges: { summary(sessionId: string, seq: number): ChangeSummary | undefined };
  sandboxPolicy: {
    workspaceRoot: string;
    additionalWritableRoots?: readonly string[] | undefined;
    defaultMode: string;
    resolve(input: { session: LiveSession }): SandboxPolicy;
  };
  sessions?: { get(sessionId: string): LiveSession | undefined } | undefined;
  get(name: string): SessionPersistence | undefined;
  effect(callback: () => void | (() => void | Promise<void>), label?: string): unknown;
}

/**
 * Host half: serves authenticated file and folder downloads
 * (/api/download.file, /api/download.folder), folder summaries, guarded text
 * saves at /api/save.file, new empty files and folders, uploads (/api/upload.file), rename/move and
 * delete (to a trash, with restore) for files and folders. The Client half
 * (src/client.ts) swaps the "Show file location" buttons for download
 * buttons, adds the Files tree's menu entries and the sidebar editor.
 * With `allowCrossSiteNavigation` it also admits the page navigations dsh's
 * source check refuses for a container deployment (src/navigation.ts).
 */
export function apply(ctx: PluginContext, config?: NavigationConfig): void {
  if (allowCrossSiteNavigation(config)) {
    // Announced on every start: this widens who may reach the Host, so it
    // should be visible in the container's log, not only in its files.
    ctx.effect(() => {
      // dsh 0.2.3 does not carry a plugin's own logger to the container's
      // stdout, and an operator looks there for this.
      console.warn('[dsh-always-on] admitting cross-site page navigations');
      return admitCrossSiteNavigation(ctx);
    }, 'always-on: cross-site navigations');
  }
  ctx.effect(() => registerDownloadRoute(ctx), 'always-on: /api/download.file');
  ctx.effect(() => registerSaveRoute(ctx), 'always-on: /api/save.file');
  // The purge (src/purge.ts) learns each trash a delete uses; it lives as
  // long as the plugin, like the routes that report to it.
  const purge = startPurge(ctx);
  ctx.effect(() => purge.stop, 'always-on: trash purge');
  // Uploads a crash abandoned: their temporary files go at the next start.
  void sweepUploadParts(ctx).catch((error) => {
    console.warn('[dsh-always-on] upload sweep failed:', error);
  });
  const mutations = [
    [CREATE_FILE_PATH, handleCreateFile],
    [CREATE_FOLDER_PATH, handleCreateFolder],
    [RENAME_FILE_PATH, handleRenameFile],
    [DELETE_FILE_PATH, (c: PluginContext, r: Request) => handleDeleteFile(c, r, purge.trashUsed)],
    [RENAME_FOLDER_PATH, handleRenameFolder],
    [
      DELETE_FOLDER_PATH,
      (c: PluginContext, r: Request) => handleDeleteFolder(c, r, purge.trashUsed),
    ],
    [RESTORE_PATH, handleRestore],
  ] as const;
  for (const [path, handle] of mutations) {
    ctx.effect(() => registerRoute(ctx, { path, methods: ['POST'], handle }), `always-on: ${path}`);
  }
  // The only streaming route: a file's bytes are never held whole in memory.
  ctx.effect(
    () =>
      registerRoute(ctx, {
        path: UPLOAD_FILE_PATH,
        methods: ['POST'],
        requestBody: 'streaming',
        handle: handleUpload,
      }),
    `always-on: ${UPLOAD_FILE_PATH}`,
  );
  const reads = [
    [SUMMARY_PATH, handleFolderSummary],
    [DOWNLOAD_FOLDER_PATH, (c: PluginContext, r: Request) => handleDownloadFolder(c, r)],
  ] as const;
  for (const [path, handle] of reads) {
    ctx.effect(
      () => registerRoute(ctx, { path, methods: ['GET', 'HEAD'], handle }),
      `always-on: ${path}`,
    );
  }
}

import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { MarkdownView, Notice, WorkspaceTabs, type App, type TFile, type WorkspaceLeaf } from 'obsidian';
import type { FileRequest } from './host-contract';
import { containsDirectory } from './scope';

export const notePlacements = {
  tab: 'Same tab group',
  'split-group': 'Shared tab group beside T3',
  split: 'Split beside T3',
} as const;
export type NotePlacement = keyof typeof notePlacements;

const siblingGroups = new WeakMap<WorkspaceLeaf, WorkspaceTabs>();

function isTabGroup(parent: unknown): parent is WorkspaceTabs {
  if (!parent || typeof parent !== 'object') return false;
  return typeof WorkspaceTabs !== 'function' || parent instanceof WorkspaceTabs;
}

function targetRootFor(app: App, anchor: WorkspaceLeaf): unknown {
  const root = anchor.getRoot?.();
  if (!root) return undefined;
  if (root === app.workspace.leftSplit || root === app.workspace.rightSplit) return app.workspace.rootSplit;
  return root;
}

function findSiblingTabGroup(app: App, anchor: WorkspaceLeaf | undefined): WorkspaceTabs | null {
  if (!anchor || typeof app.workspace.iterateAllLeaves !== 'function') return null;
  const anchorGroup = anchor.parent;
  const targetRoot = targetRootFor(app, anchor);
  const remembered = siblingGroups.get(anchor);
  let rememberedAlive = false;
  let directSibling: WorkspaceTabs | null = null;
  let directMarkdownSibling: WorkspaceTabs | null = null;
  let anySibling: WorkspaceTabs | null = null;
  let anyMarkdownSibling: WorkspaceTabs | null = null;
  const anchorSplit = isTabGroup(anchorGroup) ? anchorGroup.parent : undefined;

  app.workspace.iterateAllLeaves(leaf => {
    const parent = leaf.parent;
    if (!isTabGroup(parent) || parent === anchorGroup) return;
    if (targetRoot !== undefined && leaf.getRoot?.() !== targetRoot) return;
    if (parent === remembered) { rememberedAlive = true; return; }
    const isMarkdown = leaf.view instanceof MarkdownView;
    if (anchorSplit && parent.parent === anchorSplit) {
      if (!directSibling) directSibling = parent;
      if (isMarkdown && !directMarkdownSibling) directMarkdownSibling = parent;
    }
    if (!anySibling) anySibling = parent;
    if (isMarkdown && !anyMarkdownSibling) anyMarkdownSibling = parent;
  });

  if (remembered && rememberedAlive) return remembered;
  if (remembered) siblingGroups.delete(anchor);
  const found = directMarkdownSibling ?? directSibling ?? anyMarkdownSibling ?? anySibling;
  if (found) siblingGroups.set(anchor, found);
  return found;
}

function createMarkdownLeaf(app: App, anchor: WorkspaceLeaf | undefined, placement: NotePlacement): WorkspaceLeaf {
  if (placement === 'split-group') {
    const sibling = findSiblingTabGroup(app, anchor);
    if (sibling && typeof app.workspace.createLeafInParent === 'function') {
      return app.workspace.createLeafInParent(sibling, -1);
    }
    if (anchor) app.workspace.setActiveLeaf(anchor, {focus: false});
    const leaf = app.workspace.getLeaf('split', 'vertical');
    if (anchor && isTabGroup(leaf.parent) && leaf.parent !== anchor.parent) {
      siblingGroups.set(anchor, leaf.parent);
    }
    return leaf;
  }
  if (anchor) app.workspace.setActiveLeaf(anchor, {focus: false});
  return placement === 'tab' ? app.workspace.getLeaf('tab') : app.workspace.getLeaf('split', 'vertical');
}

// Obsidian's desktop external-file lookup is isolated here for compatibility tests.
export function externalMarkdownFile(app: App, absolutePath: string): TFile | null {
  return app.vault.getFileByPath('file:' + absolutePath);
}

const DEFAULT_OBSIDIAN_EXTENSIONS: Readonly<Record<string, string>> = {
  md: 'markdown',
  pdf: 'pdf',
  canvas: 'canvas',
  base: 'bases',
  avif: 'image',
  bmp: 'image',
  gif: 'image',
  jpeg: 'image',
  jpg: 'image',
  png: 'image',
  svg: 'image',
  webp: 'image',
  flac: 'audio',
  m4a: 'audio',
  mp3: 'audio',
  ogg: 'audio',
  wav: 'audio',
  '3gp': 'audio',
  mkv: 'video',
  mov: 'video',
  mp4: 'video',
  ogv: 'video',
  webm: 'video',
};

interface ViewRegistryLike {
  getTypeByExtension?: (extension: string) => string | null | undefined;
  isExtensionRegistered?: (extension: string) => boolean;
  typeByExtension?: Record<string, unknown>;
}

function fileExtension(filePath: string): string {
  const ext = path.extname(filePath);
  return ext.startsWith('.') ? ext.slice(1).toLowerCase() : '';
}

export function obsidianViewType(app: App, extension: string): string | null {
  const ext = extension.replace(/^\./, '').toLowerCase();
  if (!ext || ext === 't3draft') return null;
  const registry = (app as App & { viewRegistry?: ViewRegistryLike }).viewRegistry;
  if (registry) {
    if (typeof registry.getTypeByExtension === 'function') {
      const type = registry.getTypeByExtension(ext);
      return typeof type === 'string' && type.length > 0 ? type : null;
    }
    if (registry.typeByExtension && typeof registry.typeByExtension === 'object') {
      const type = Object.hasOwn(registry.typeByExtension, ext) ? registry.typeByExtension[ext] : undefined;
      return typeof type === 'string' && type.length > 0 ? type : null;
    }
    if (typeof registry.isExtensionRegistered === 'function') {
      return registry.isExtensionRegistered(ext) ? (DEFAULT_OBSIDIAN_EXTENSIONS[ext] ?? ext) : null;
    }
  }
  return Object.hasOwn(DEFAULT_OBSIDIAN_EXTENSIONS, ext) ? DEFAULT_OBSIDIAN_EXTENSIONS[ext]! : null;
}

interface ResolvedVaultFile {
  resolved: string;
  file: TFile;
  viewType: string;
}

async function resolveVaultFile(
  app: App,
  vaultRoot: string,
  localEnvironmentId: string,
  environmentId: string,
  filePath: string,
): Promise<ResolvedVaultFile | null> {
  if (environmentId !== localEnvironmentId || !path.isAbsolute(filePath)) return null;
  if (!obsidianViewType(app, fileExtension(filePath))) return null;
  let resolved: string;
  try {
    resolved = await realpath(filePath);
    if (!(await stat(resolved)).isFile()) return null;
  } catch {
    return null;
  }
  if (!containsDirectory(vaultRoot, resolved)) return null;
  const resolvedViewType = obsidianViewType(app, fileExtension(resolved));
  if (!resolvedViewType) return null;
  const relativePath = path.relative(vaultRoot, resolved).split(path.sep).join('/');
  const file = app.vault.getFileByPath(relativePath);
  if (!file) return null;
  const ext = typeof file.extension === 'string' && file.extension ? file.extension : fileExtension(resolved);
  const viewType = obsidianViewType(app, ext);
  if (!viewType) return null;
  return { resolved, file, viewType };
}

async function findExistingLeaf(
  app: App,
  vaultRoot: string,
  resolved: string,
  file: TFile,
  viewType: string,
): Promise<WorkspaceLeaf | undefined> {
  const candidates: WorkspaceLeaf[] = [];
  if (typeof app.workspace.iterateAllLeaves === 'function') {
    app.workspace.iterateAllLeaves(leaf => { candidates.push(leaf); });
  } else if (typeof app.workspace.getLeavesOfType === 'function') {
    candidates.push(...app.workspace.getLeavesOfType(viewType));
    if (viewType !== 'markdown') candidates.push(...app.workspace.getLeavesOfType('markdown'));
  }
  for (const candidate of candidates) {
    const view = candidate.view as { file?: TFile | null; getState?: () => unknown } | undefined;
    if (!view) continue;
    const opened = view.file ?? null;
    if (opened === file) return candidate;
    const state: unknown = typeof view.getState === 'function' ? view.getState() : null;
    const statePath = state && typeof state === 'object' && 'file' in state && typeof state.file === 'string' ? state.file : null;
    const openedPath = opened?.path ?? statePath;
    if (!openedPath) continue;
    const physicalPath = openedPath.startsWith('file:/') ? openedPath.slice(5) : path.join(vaultRoot, openedPath);
    try {
      if (await realpath(physicalPath) === resolved) return candidate;
    } catch { /* Missing and virtual views cannot establish filesystem identity. */ }
  }
  return undefined;
}

async function resolveExternalMarkdown(
  app: App,
  vaultRoot: string,
  localEnvironmentId: string,
  environmentId: string,
  filePath: string,
): Promise<ResolvedVaultFile | null> {
  if (environmentId !== localEnvironmentId || !path.isAbsolute(filePath) || !/\.md$/i.test(filePath)) return null;
  // Never follow a symlink inside the vault to an external file.
  if (containsDirectory(vaultRoot, path.resolve(filePath))) return null;
  let resolved: string;
  try {
    resolved = await realpath(filePath);
    if (!(await stat(resolved)).isFile()) return null;
  } catch {
    return null;
  }
  if (!/\.md$/i.test(resolved) || containsDirectory(vaultRoot, resolved)) return null;
  const file = externalMarkdownFile(app, resolved);
  if (!file) {
    new Notice('Could not open Markdown file in Obsidian.');
    return null;
  }
  return { resolved, file, viewType: 'markdown' };
}

export async function canOpenLocalFile(
  app: App,
  vaultRoot: string,
  localEnvironmentId: string,
  filePath: string,
  environmentId = localEnvironmentId,
): Promise<boolean> {
  return (await resolveVaultFile(app, vaultRoot, localEnvironmentId, environmentId, filePath)) !== null;
}

export async function openLocalFile(
  app: App,
  vaultRoot: string,
  localEnvironmentId: string,
  request: FileRequest,
  isCurrent: () => boolean = () => true,
  anchor?: WorkspaceLeaf,
  placement: NotePlacement = 'tab',
): Promise<boolean> {
  const target =
    (await resolveVaultFile(app, vaultRoot, localEnvironmentId, request.environmentId, request.path)) ??
    (await resolveExternalMarkdown(app, vaultRoot, localEnvironmentId, request.environmentId, request.path));
  if (!target || !isCurrent()) return false;
  const { resolved, viewType } = target;
  let { file } = target;
  const existing = request.newTab ? undefined : await findExistingLeaf(app, vaultRoot, resolved, file, viewType);
  if (existing) {
    const opened = (existing.view as { file?: TFile | null } | undefined)?.file;
    if (opened) file = opened;
  }
  const isMarkdown = viewType === 'markdown';
  let position: { line: number; ch: number } | undefined;
  if (isMarkdown && request.line !== undefined) {
    const contents = existing?.view instanceof MarkdownView
      ? existing.view.editor.getValue() : await app.vault.read(file);
    const lines = contents.split(/\r\n?|\n/);
    const line = Math.max(0, Math.min(lines.length - 1, request.line - 1));
    position = { line, ch: Math.max(0, Math.min(lines[line]!.length, (request.column ?? 1) - 1)) };
  }
  if (!isCurrent()) return false;
  // newTab prevents editor reuse; the placement setting chooses where to create it.
  const leaf = existing ?? createMarkdownLeaf(app, anchor, placement);
  // The editor can finish loading after openFile resolves. Include the location in
  // its open state so initialization cannot restore a different cursor afterward.
  const location = position && { line: position.line, col: position.ch };
  await leaf.openFile(file, {
    active: true,
    ...(position ? {
      eState: {
        line: position.line,
        cursor: { from: position, to: position },
        startLoc: location,
        endLoc: location,
      },
    } : {}),
  });
  await app.workspace.revealLeaf(leaf);
  const view = leaf.view;
  if (isMarkdown && request.line !== undefined && view instanceof MarkdownView) {
    const line = Math.max(0, Math.min(view.editor.lineCount() - 1, request.line - 1));
    const ch = Math.max(0, Math.min(view.editor.getLine(line).length, (request.column ?? 1) - 1));
    view.editor.setCursor({ line, ch });
    view.editor.scrollIntoView({ from: { line, ch }, to: { line, ch } }, true);
  }
  return true;
}

export const openLocalMarkdown = openLocalFile;

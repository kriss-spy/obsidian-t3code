import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { MarkdownView, type App, type TFile, type WorkspaceLeaf } from 'obsidian';
import type { FileRequest } from './host-contract';
import { containsDirectory } from './scope';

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
  placement: 'tab' | 'split' = 'tab',
): Promise<boolean> {
  const target = await resolveVaultFile(app, vaultRoot, localEnvironmentId, request.environmentId, request.path);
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
  if (!existing && anchor) app.workspace.setActiveLeaf(anchor, { focus: false });
  // newTab prevents editor reuse; the placement setting chooses where to create it.
  const leaf = existing ?? (placement === 'tab' ? app.workspace.getLeaf('tab') : app.workspace.getLeaf('split', 'vertical'));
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

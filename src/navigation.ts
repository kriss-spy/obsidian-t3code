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
export async function openLocalMarkdown(app: App, vaultRoot: string, localEnvironmentId: string, request: FileRequest, isCurrent: () => boolean = () => true, anchor?: WorkspaceLeaf, placement: NotePlacement = 'tab'): Promise<boolean> {
  if (request.environmentId !== localEnvironmentId || !path.isAbsolute(request.path) || !/\.md$/i.test(request.path)) return false;
  let resolved: string;
  try {
    resolved = await realpath(request.path);
    if (!(await stat(resolved)).isFile()) throw new Error('Not a file');
  } catch { new Notice('Markdown file not found: ' + request.path); return true; }
  if (!isCurrent()) return false;
  let file = containsDirectory(vaultRoot, resolved)
    ? app.vault.getFileByPath(path.relative(vaultRoot, resolved).split(path.sep).join('/'))
    : externalMarkdownFile(app, resolved);
  if (!file) { new Notice('Obsidian could not open: ' + resolved); return true; }
  let existing: WorkspaceLeaf | undefined;
  if (!request.newTab) for (const candidate of app.workspace.getLeavesOfType('markdown')) {
    const opened = candidate.view instanceof MarkdownView ? candidate.view.file : null;
    const state: unknown = candidate.view.getState();
    const statePath = state && typeof state === 'object' && 'file' in state && typeof state.file === 'string' ? state.file : null;
    const openedPath = opened?.path ?? statePath;
    if (!openedPath) continue;
    const physicalPath = openedPath.startsWith('file:/') ? openedPath.slice(5) : path.join(vaultRoot, openedPath);
    try { if (await realpath(physicalPath) === resolved) { existing = candidate; if (opened) file = opened; break; } } catch { /* Missing and virtual editors cannot establish filesystem identity. */ }
  }
  let position: {line:number; ch:number} | undefined;
  if (request.line !== undefined) {
    const contents = existing?.view instanceof MarkdownView
      ? existing.view.editor.getValue() : await app.vault.read(file);
    const lines = contents.split(/\r\n?|\n/);
    const line = Math.max(0, Math.min(lines.length - 1, request.line - 1));
    position = {line,ch:Math.max(0, Math.min(lines[line]!.length, (request.column ?? 1) - 1))};
  }
  if (!isCurrent()) return false;
  // newTab prevents editor reuse; the placement setting chooses where to create it.
  const leaf = existing ?? createMarkdownLeaf(app, anchor, placement);
  // The editor can finish loading after openFile resolves. Include the location in
  // its open state so initialization cannot restore a different cursor afterward.
  const location = position && {line:position.line,col:position.ch};
  await leaf.openFile(file, {active:true, ...(position ? {eState:{
    line:position.line, cursor:{from:position,to:position}, startLoc:location, endLoc:location,
  }} : {})});
  await app.workspace.revealLeaf(leaf);
  const view = leaf.view;
  if (request.line !== undefined && view instanceof MarkdownView) {
    const line = Math.max(0, Math.min(view.editor.lineCount() - 1, request.line - 1));
    const ch = Math.max(0, Math.min(view.editor.getLine(line).length, (request.column ?? 1) - 1));
    view.editor.setCursor({line, ch});
    view.editor.scrollIntoView({from:{line,ch},to:{line,ch}}, true);
  }
  return true;
}

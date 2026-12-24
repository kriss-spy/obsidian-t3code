import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp as makeTempDirectory, realpath, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { canOpenLocalFile as CanOpenLocalFile, openLocalFile as OpenLocalFile, openLocalMarkdown as OpenLocalMarkdown } from '../src/navigation';

const nativeRequire = createRequire(import.meta.url);
// Match the plugin's canonical vaultRoot, including redirected runner temp paths
// and macOS /var -> /private/var aliases.
const mkdtemp = async (prefix: string) => realpath(await makeTempDirectory(prefix));
const bundle = buildSync({entryPoints:['src/navigation.ts'],bundle:true,write:false,platform:'node',format:'cjs',external:['obsidian']}).outputFiles[0].text;
const module = {exports:{} as {canOpenLocalFile:typeof CanOpenLocalFile;openLocalFile:typeof OpenLocalFile;openLocalMarkdown:typeof OpenLocalMarkdown}};
class MarkdownView { file: { path: string } | null = null; getState() { return { file: this.file?.path }; } }
class WorkspaceTabs { constructor(public parent: unknown = null) {} }
new Function('require','module','exports',bundle)(
  (name:string) => name === 'obsidian' ? {MarkdownView,WorkspaceTabs,Notice:class{}} : nativeRequire(name), module, module.exports);

for (const placement of ['tab','split'] as const) for (const newTab of [false,true]) {
  test(`${placement} placement is respected when newTab=${newTab}`, async () => {
    const root = await mkdtemp(path.join(tmpdir(),'threecode-navigation-'));
    try {
      const filename = path.join(root,'note.md');
      await writeFile(filename,'# Note');
      const file = {path:'note.md'};
      const anchor = {};
      const calls:unknown[] = [];
      const leaf = {view:{},openFile:async (...args:unknown[]) => {calls.push(['open',...args]);}};
      const app = {
        vault:{getFileByPath:() => file},
        workspace:{
          getLeavesOfType:() => [],
          setActiveLeaf:(...args:unknown[]) => {calls.push(['activate',...args]);},
          getLeaf:(...args:unknown[]) => {calls.push(['create',...args]);return leaf;},
          revealLeaf:async (target:unknown) => {calls.push(['reveal',target]);},
        },
      };
      assert.equal(await module.exports.openLocalMarkdown(app as any,root,'local',{
        type:'file',id:'1',generation:'g',environmentId:'local',path:filename,newTab,
      },() => true,anchor as any,placement),true);
      assert.deepEqual(calls,[
        ['activate',anchor,{focus:false}],
        placement === 'split' ? ['create','split','vertical'] : ['create','tab'],
        ['open',file,{active:true}],
        ['reveal',leaf],
      ]);
    } finally {await rm(root,{recursive:true,force:true});}
  });
}

test('new editors retain the requested location after asynchronous editor initialization', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'threecode-navigation-'));
  try {
    const filename = path.join(root, 'note.md');
    await writeFile(filename, Array.from({length:110}, () => 'some text').join('\n'));
    let cursor = {line:0,ch:0};
    let openState: any;
    const view = Object.assign(new MarkdownView(), {editor:{
      lineCount:() => 1,
      getLine:() => '',
      setCursor:(value:typeof cursor) => {cursor = value;},
      scrollIntoView:() => {},
    }});
    const leaf = {view, openFile:async (_file:unknown, state:unknown) => {openState = state;}};
    const app = {
      vault:{getFileByPath:() => ({path:'note.md'}),read:async () => Array.from({length:110}, () => 'some text').join('\n')},
      workspace:{getLeaf:() => leaf,revealLeaf:async () => {}},
    };
    await module.exports.openLocalMarkdown(app as any,root,'local',{
      type:'file',id:'1',generation:'g',environmentId:'local',path:filename,line:65,column:4,newTab:true,
    });
    // Obsidian applies the open location after its editor has loaded the document.
    cursor = openState.eState?.cursor?.from ?? {line:67,ch:0};
    assert.deepEqual(cursor,{line:64,ch:3});
    assert.deepEqual(openState.eState.startLoc,{line:64,col:3});
    assert.deepEqual(openState.eState.endLoc,{line:64,col:3});
    assert.equal(openState.eState.line,64,'Reading view must receive the target line');
  } finally {await rm(root,{recursive:true,force:true});}
});

test('open state clamps stale references before a new editor loads', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'threecode-navigation-'));
  try {
    const filename = path.join(root, 'note.md');
    await writeFile(filename, 'short\r\nlast');
    let openState: any;
    const leaf = {view:{},openFile:async (_file:unknown, state:unknown) => {openState=state;}};
    const app = {
      vault:{getFileByPath:() => ({path:'note.md'}),read:async () => 'short\r\nlast'},
      workspace:{getLeaf:() => leaf,revealLeaf:async () => {}},
    };
    await module.exports.openLocalMarkdown(app as any,root,'local',{
      type:'file',id:'1',generation:'g',environmentId:'local',path:filename,line:1000,column:1000,newTab:true,
    });
    assert.deepEqual(openState.eState.cursor,{from:{line:1,ch:4},to:{line:1,ch:4}});
    assert.equal(openState.eState.line,1);
  } finally {await rm(root,{recursive:true,force:true});}
});

function createWorkspaceHarness(root: string, files: Record<string, { path: string }>) {
  const rootSplit = { kind: 'root' };
  const leftSplit = { kind: 'left' };
  const rightSplit = { kind: 'right' };
  const anchorGroup = new WorkspaceTabs(rootSplit);
  const leaves: any[] = [];
  const calls: unknown[] = [];

  function makeLeaf(parent: WorkspaceTabs, rootNode: unknown = rootSplit, view: any = {}) {
    const leaf: any = {
      parent,
      view,
      getRoot: () => rootNode,
      openFile: async (file: { path: string }, state: unknown) => {
        calls.push(['open', leaf, file.path, state]);
        if (!(leaf.view instanceof MarkdownView)) leaf.view = new MarkdownView();
        leaf.view.file = file;
      },
      detach: () => {
        const idx = leaves.indexOf(leaf);
        if (idx >= 0) leaves.splice(idx, 1);
      },
    };
    leaves.push(leaf);
    return leaf;
  }

  const anchor = makeLeaf(anchorGroup, rootSplit, { getState: () => ({}) });
  const app = {
    vault: {
      getFileByPath: (rel: string) => files[rel] ?? null,
    },
    workspace: {
      rootSplit,
      leftSplit,
      rightSplit,
      getLeavesOfType: (type: string) => type === 'markdown' ? leaves.filter(l => l.view instanceof MarkdownView) : [],
      iterateAllLeaves: (cb: (leaf: any) => void) => { for (const leaf of leaves) cb(leaf); },
      setActiveLeaf: (target: unknown, opts: unknown) => { calls.push(['activate', target, opts]); },
      getLeaf: (mode: string, dir?: string) => {
        calls.push(dir ? ['create', mode, dir] : ['create', mode]);
        if (mode === 'split') return makeLeaf(new WorkspaceTabs(rootSplit), rootSplit);
        return makeLeaf(anchor.parent, rootSplit);
      },
      createLeafInParent: (parent: WorkspaceTabs, index: number) => {
        calls.push(['createInParent', parent, index]);
        return makeLeaf(parent, rootSplit);
      },
      revealLeaf: async (target: unknown) => { calls.push(['reveal', target]); },
    },
  };
  const open = (rel: string, placement: 'tab' | 'split' | 'split-group', newTab = false) =>
    module.exports.openLocalMarkdown(app as any, root, 'local', {
      type: 'file', id: rel, generation: 'g', environmentId: 'local', path: path.join(root, rel), newTab,
    }, () => true, anchor as any, placement);

  return { app, anchor, anchorGroup, rootSplit, leftSplit, rightSplit, leaves, calls, makeLeaf, open };
}

test('split-group creates a split beside T3 first, then reuses that sibling tab group and activates already-open tabs', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'threecode-navigation-'));
  try {
    await writeFile(path.join(root, 'a.md'), '# A');
    await writeFile(path.join(root, 'b.md'), '# B');
    const files = { 'a.md': { path: 'a.md' }, 'b.md': { path: 'b.md' } };
    const h = createWorkspaceHarness(root, files);

    // 1. First open creates a split beside T3.
    assert.equal(await h.open('a.md', 'split-group'), true);
    const leafA = h.leaves[1];
    assert.ok(leafA);
    assert.notEqual(leafA.parent, h.anchorGroup);
    const siblingGroup = leafA.parent;
    assert.deepEqual(h.calls.slice(0, 2), [
      ['activate', h.anchor, { focus: false }],
      ['create', 'split', 'vertical'],
    ]);

    // 2. Second open of another note reuses the sibling tab group via createLeafInParent.
    h.calls.length = 0;
    assert.equal(await h.open('b.md', 'split-group'), true);
    const leafB = h.leaves[2];
    assert.ok(leafB);
    assert.equal(leafB.parent, siblingGroup);
    assert.deepEqual(h.calls, [
      ['createInParent', siblingGroup, -1],
      ['open', leafB, 'b.md', { active: true }],
      ['reveal', leafB],
    ]);

    // 3. Re-opening an already-open note activates the existing tab without creating a new one.
    h.calls.length = 0;
    assert.equal(await h.open('a.md', 'split-group', false), true);
    assert.equal(h.leaves.length, 3);
    assert.deepEqual(h.calls, [
      ['open', leafA, 'a.md', { active: true }],
      ['reveal', leafA],
    ]);

    // 4. Opening an already-open note with newTab=true opens a new tab in the same sibling group.
    h.calls.length = 0;
    assert.equal(await h.open('a.md', 'split-group', true), true);
    assert.equal(h.leaves.length, 4);
    const leafA2 = h.leaves[3];
    assert.equal(leafA2.parent, siblingGroup);
    assert.deepEqual(h.calls, [
      ['createInParent', siblingGroup, -1],
      ['open', leafA2, 'a.md', { active: true }],
      ['reveal', leafA2],
    ]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('split-group creates a fresh split after the sibling tab group is closed, then reuses the new group', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'threecode-navigation-'));
  try {
    await writeFile(path.join(root, 'a.md'), '# A');
    await writeFile(path.join(root, 'b.md'), '# B');
    await writeFile(path.join(root, 'c.md'), '# C');
    const files = { 'a.md': { path: 'a.md' }, 'b.md': { path: 'b.md' }, 'c.md': { path: 'c.md' } };
    const h = createWorkspaceHarness(root, files);

    await h.open('a.md', 'split-group');
    const firstLeaf = h.leaves[1];
    const firstGroup = firstLeaf.parent;

    // Close the sibling tab group completely.
    firstLeaf.detach();
    h.calls.length = 0;

    // Opening b.md must create a new split beside T3.
    await h.open('b.md', 'split-group');
    const secondLeaf = h.leaves[1];
    assert.notEqual(secondLeaf.parent, firstGroup);
    assert.notEqual(secondLeaf.parent, h.anchorGroup);
    assert.deepEqual(h.calls.slice(0, 2), [
      ['activate', h.anchor, { focus: false }],
      ['create', 'split', 'vertical'],
    ]);

    // Subsequent open reuses the new sibling group.
    h.calls.length = 0;
    await h.open('c.md', 'split-group');
    const thirdLeaf = h.leaves[2];
    assert.equal(thirdLeaf.parent, secondLeaf.parent);
    assert.deepEqual(h.calls[0], ['createInParent', secondLeaf.parent, -1]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('split-group ignores sidebar and popout groups, reuses an existing sibling group, and splits if T3 moves into it', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'threecode-navigation-'));
  try {
    await writeFile(path.join(root, 'a.md'), '# A');
    await writeFile(path.join(root, 'b.md'), '# B');
    const files = { 'a.md': { path: 'a.md' }, 'b.md': { path: 'b.md' } };
    const h = createWorkspaceHarness(root, files);

    // Sidebar and popout window leaves must be ignored.
    h.makeLeaf(new WorkspaceTabs(h.leftSplit), h.leftSplit, new MarkdownView());
    h.makeLeaf(new WorkspaceTabs(h.rightSplit), h.rightSplit, new MarkdownView());
    const popoutRoot = { kind: 'popout' };
    h.makeLeaf(new WorkspaceTabs(popoutRoot), popoutRoot, new MarkdownView());

    await h.open('a.md', 'split-group');
    const leafA = h.leaves.at(-1);
    assert.equal(leafA.getRoot(), h.rootSplit);
    assert.deepEqual(h.calls.slice(0, 2), [
      ['activate', h.anchor, { focus: false }],
      ['create', 'split', 'vertical'],
    ]);

    // If T3 is moved into the remembered sibling group, opening another note splits again.
    h.anchor.parent = leafA.parent;
    h.calls.length = 0;
    await h.open('b.md', 'split-group');
    const leafB = h.leaves.at(-1);
    assert.notEqual(leafB.parent, h.anchor.parent);
    assert.deepEqual(h.calls.slice(0, 2), [
      ['activate', h.anchor, { focus: false }],
      ['create', 'split', 'vertical'],
    ]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('split-group adopts an already-open sibling tab group in the same root', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'threecode-navigation-'));
  try {
    await writeFile(path.join(root, 'a.md'), '# A');
    const files = { 'a.md': { path: 'a.md' } };
    const h = createWorkspaceHarness(root, files);

    const existingSiblingGroup = new WorkspaceTabs(h.rootSplit);
    h.makeLeaf(existingSiblingGroup, h.rootSplit, new MarkdownView());

    await h.open('a.md', 'split-group');
    const leafA = h.leaves.at(-1);
    assert.equal(leafA.parent, existingSiblingGroup);
    assert.deepEqual(h.calls[0], ['createInParent', existingSiblingGroup, -1]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('split placement still creates a separate split for each new note', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'threecode-navigation-'));
  try {
    await writeFile(path.join(root, 'a.md'), '# A');
    await writeFile(path.join(root, 'b.md'), '# B');
    const files = { 'a.md': { path: 'a.md' }, 'b.md': { path: 'b.md' } };
    const h = createWorkspaceHarness(root, files);

    await h.open('a.md', 'split');
    await h.open('b.md', 'split');
    assert.notEqual(h.leaves[1].parent, h.anchorGroup);
    assert.notEqual(h.leaves[2].parent, h.anchorGroup);
    assert.notEqual(h.leaves[1].parent, h.leaves[2].parent);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('canOpenLocalFile and openLocalFile support registered vault viewers and reject unsupported or outside-vault files', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'threecode-navigation-'));
  const vault = path.join(base, 'vault');
  const outside = path.join(base, 'vault-backup');
  try {
    await mkdir(vault, {recursive:true});
    await mkdir(outside, {recursive:true});
    const supported = ['note.md', 'manual.pdf', 'diagram.PNG', 'board.canvas', 'tasks.base', 'sketch.excalidraw'];
    for (const name of supported) await writeFile(path.join(vault, name), 'data');
    await writeFile(path.join(vault, 'code.ts'), 'export {};');
    await writeFile(path.join(vault, 'temp.t3draft'), 'draft');
    await writeFile(path.join(vault, 'unindexed.pdf'), 'hidden');
    await mkdir(path.join(vault, 'folder.md'));
    await writeFile(path.join(outside, 'secret.pdf'), 'secret');
    await writeFile(path.join(outside, 'external.md'), '# External');
    await symlink(path.join(outside, 'secret.pdf'), path.join(vault, 'escape.pdf'));
    await symlink(path.join(vault, 'code.ts'), path.join(vault, 'fake.md'));

    const files = new Map(supported.map(name => [name, {path:name, extension:path.extname(name).slice(1).toLowerCase()}]));
    const registry: Record<string, string> = {md:'markdown', pdf:'pdf', png:'image', canvas:'canvas', base:'bases', excalidraw:'excalidraw', t3draft:'markdown'};
    const opened: Array<{file:unknown;state:unknown}> = [];
    let readCalls = 0;
    const leaf = {view:{}, openFile:async (file:unknown, state:unknown) => {opened.push({file, state});}};
    const app = {
      viewRegistry:{getTypeByExtension:(ext:string) => registry[ext] ?? null},
      vault:{
        getFileByPath:(rel:string) => files.get(rel) ?? null,
        read:async () => {readCalls++; return '';},
      },
      workspace:{
        iterateAllLeaves:() => {},
        getLeaf:() => leaf,
        revealLeaf:async () => {},
      },
    };

    for (const name of supported) {
      const full = path.join(vault, name);
      assert.equal(await module.exports.canOpenLocalFile(app as any, vault, 'local', full), true, `should allow ${name}`);
      assert.equal(await module.exports.openLocalFile(app as any, vault, 'local', {
        type:'file', id:'1', generation:'g', environmentId:'local', path:full, line:5, newTab:true,
      }), true, `should open ${name}`);
    }
    assert.equal(readCalls, 1, 'only Markdown files should read text for line positioning');
    assert.equal(opened.length, supported.length);
    assert.deepEqual(opened[1]!.state, {active:true}, 'non-Markdown files should open without Markdown editor state');

    for (const rejected of [
      path.join(vault, 'code.ts'),
      path.join(vault, 'temp.t3draft'),
      path.join(vault, 'unindexed.pdf'),
      path.join(vault, 'folder.md'),
      path.join(vault, 'missing.pdf'),
      path.join(outside, 'secret.pdf'),
      path.join(outside, 'external.md'),
      path.join(vault, 'escape.pdf'),
      path.join(vault, 'fake.md'),
      'note.md',
    ]) {
      assert.equal(await module.exports.canOpenLocalFile(app as any, vault, 'local', rejected), false, `should reject check for ${rejected}`);
      assert.equal(await module.exports.openLocalFile(app as any, vault, 'local', {
        type:'file', id:'1', generation:'g', environmentId:'local', path:rejected, newTab:false,
      }), false, `should reject open for ${rejected}`);
    }
    const externalFile = {path:'file:' + path.join(outside, 'external.md'), extension:'md'};
    const appWithExternal = {
      ...app,
      vault:{
        ...app.vault,
        getFileByPath:(rel:string) => rel === externalFile.path ? externalFile : (files.get(rel) ?? null),
      },
    };
    assert.equal(await module.exports.canOpenLocalFile(appWithExternal as any, vault, 'local', path.join(outside, 'external.md')), false, 'Open menu should keep external Markdown excluded');
    assert.equal(await module.exports.openLocalFile(appWithExternal as any, vault, 'local', {
      type:'file', id:'1', generation:'g', environmentId:'local', path:path.join(outside, 'external.md'), newTab:true,
    }), true, 'explicit Markdown opening should support external local Markdown via file: adapter');
    assert.equal(await module.exports.openLocalFile(appWithExternal as any, vault, 'local', {
      type:'file', id:'1', generation:'g', environmentId:'local', path:path.join(vault, 'escape.pdf'), newTab:false,
    }), false);
    assert.equal(await module.exports.canOpenLocalFile(app as any, vault, 'local', path.join(vault, 'manual.pdf'), 'remote'), false);

    delete registry.canvas;
    assert.equal(await module.exports.canOpenLocalFile(app as any, vault, 'local', path.join(vault, 'board.canvas')), false, 'unregistered extensions should be rejected');
  } finally {await rm(base, {recursive:true, force:true});}
});

test('openLocalFile reuses an existing non-Markdown leaf when newTab is false', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'threecode-navigation-'));
  try {
    const filename = path.join(root, 'manual.pdf');
    await writeFile(filename, '%PDF-1.7');
    const file = {path:'manual.pdf', extension:'pdf'};
    const calls: string[] = [];
    const existingLeaf = {
      view:{file, getState:() => ({file:'manual.pdf'})},
      openFile:async () => {calls.push('reuse-open');},
    };
    const app = {
      viewRegistry:{getTypeByExtension:(ext:string) => ext === 'pdf' ? 'pdf' : null},
      vault:{getFileByPath:() => file},
      workspace:{
        iterateAllLeaves:(cb:(leaf:unknown) => void) => cb(existingLeaf),
        getLeaf:() => {calls.push('create'); return existingLeaf;},
        revealLeaf:async (target:unknown) => {calls.push(target === existingLeaf ? 'reveal-existing' : 'reveal-other');},
      },
    };
    assert.equal(await module.exports.openLocalFile(app as any, root, 'local', {
      type:'file', id:'1', generation:'g', environmentId:'local', path:filename, newTab:false,
    }), true);
    assert.deepEqual(calls, ['reuse-open', 'reveal-existing']);
  } finally {await rm(root, {recursive:true, force:true});}
});

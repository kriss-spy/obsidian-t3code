import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { canOpenLocalFile as CanOpenLocalFile, openLocalFile as OpenLocalFile, openLocalMarkdown as OpenLocalMarkdown } from '../src/navigation';

const nativeRequire = createRequire(import.meta.url);
const bundle = buildSync({entryPoints:['src/navigation.ts'],bundle:true,write:false,platform:'node',format:'cjs',external:['obsidian']}).outputFiles[0].text;
const module = {exports:{} as {canOpenLocalFile:typeof CanOpenLocalFile;openLocalFile:typeof OpenLocalFile;openLocalMarkdown:typeof OpenLocalMarkdown}};
class MarkdownView {}
new Function('require','module','exports',bundle)(
  (name:string) => name === 'obsidian' ? {MarkdownView,Notice:class{}} : nativeRequire(name), module, module.exports);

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

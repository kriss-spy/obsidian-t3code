import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type T3Plugin from '../src/main';
import type { T3View } from '../src/view';
import { COMPONENT_ASSETS } from '../src/component-release';
import type { App, PluginManifest } from 'obsidian';

// Exercise the production plugin with only the Obsidian runtime boundary mocked.
const bundle = buildSync({ stdin: {contents: "export { default } from './src/main'; export { T3View } from './src/view';", resolveDir: process.cwd()}, bundle: true, write: false,
  platform: 'node', format: 'cjs', external: ['obsidian', 'electron', './component-release'] }).outputFiles[0].text;
const nativeRequire = createRequire(import.meta.url);
const viewClasses = new WeakMap<T3Plugin, typeof T3View>();
function createPlugin(coreVersion = COMPONENT_ASSETS.core.version) {
  const module = { exports: {} as { default: typeof T3Plugin; T3View: typeof T3View } };
  const obsidian = { Plugin: class {}, PluginSettingTab: class {}, ItemView: class {}, FileSystemAdapter: class {} };
  new Function('require', 'module', 'exports', bundle)(
    (name: string) => name === 'obsidian' ? obsidian : name === './component-release'
      ? {COMPONENT_ASSETS:{...COMPONENT_ASSETS,core:{...COMPONENT_ASSETS.core,version:coreVersion}}}
      : nativeRequire(name), module, module.exports);
  const plugin = new module.exports.default({} as App, {} as PluginManifest);
  viewClasses.set(plugin, module.exports.T3View);
  return plugin;
}

test('component storage follows the archive version and reuses a 0.3.1-only installation', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'threecode-components-'));
  try {
    function plugin(version: string) {
      const instance = createPlugin('0.3.0');
      instance.vaultRoot = root;
      Object.defineProperty(instance, 'manifest', { value: { dir: 'threecode', version } });
      return instance;
    }
    const current = createPlugin();
    current.vaultRoot = root;
    Object.defineProperty(current, 'manifest', {value:{dir:'threecode', version:'0.3.2'}});
    assert.equal(current.componentDirectory, path.join(root, 'threecode', 'components', COMPONENT_ASSETS.core.version));
    const shared = path.join(root, 'threecode', 'components', '0.3.0');
    const legacy = path.join(root, 'threecode', 'components', '0.3.1');
    assert.equal(plugin('0.3.2').componentDirectory, shared);
    await mkdir(legacy, { recursive: true });
    assert.equal(plugin('0.3.2').componentDirectory, shared);
    await writeFile(path.join(legacy, '.obsidian-t3-core.json'), '{}');
    const upgraded = plugin('0.3.2');
    assert.equal(upgraded.componentDirectory, legacy);
    await mkdir(shared, { recursive: true });
    assert.equal(upgraded.componentDirectory, legacy);
    assert.equal(plugin('0.3.2').componentDirectory, shared);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function fixture() {
  const plugin = createPlugin();
  const windowA = {} as Document;
  const windowB = {} as Document;
  let owner = windowA;
  type Leaf = { view: { containerEl: { ownerDocument: Document } }; setViewState: () => Promise<void> };
  const leaves: Leaf[] = [];
  const revealed: Leaf[] = [];
  const pending: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  const workspace = {
    getMostRecentLeaf: () => ({ view: { containerEl: { ownerDocument: owner } } }),
    getLeavesOfType: () => leaves,
    getLeaf: () => {
      const leaf: Leaf = {
        view: { containerEl: { ownerDocument: owner } },
        setViewState: () => new Promise<void>((resolve, reject) => pending.push({ resolve, reject })),
      };
      leaves.push(leaf);
      return leaf;
    },
    setActiveLeaf: () => {},
    revealLeaf: async (leaf: Leaf) => { revealed.push(leaf); },
  };
  Object.defineProperty(plugin, 'app', { value: { workspace } });
  const loadedView = (properties: object) => Object.assign(Object.create(viewClasses.get(plugin)!.prototype), properties);
  return { plugin, windowA, windowB, leaves, revealed, pending, loadedView, activate: (document: Document) => { owner = document; } };
}

test('overlapping Open requests deduplicate within each window and remain independent across windows', async () => {
  const f = fixture();
  const a = f.plugin.openWorkspace();
  assert.equal(f.plugin.openWorkspace(), a);
  f.activate(f.windowB);
  const b = f.plugin.openWorkspace();
  assert.notEqual(a, b);
  assert.equal(f.plugin.openWorkspace(), b);
  assert.equal(f.leaves.length, 2);
  f.activate(f.windowA);
  assert.equal(f.plugin.openWorkspace(), a);
  // Complete B first to exercise completion while another window remains pending.
  f.pending[1].resolve();
  assert.equal(await b, f.leaves[1].view);
  assert.equal(f.plugin.openWorkspace(), a);
  f.pending[0].resolve();
  assert.equal(await a, f.leaves[0].view);
  assert.deepEqual(f.revealed, [f.leaves[1], f.leaves[0]]);
  assert.equal(await f.plugin.openWorkspace(), f.leaves[0].view);
  assert.equal(f.leaves.length, 2);
});

test('failed Open releases only its own window pending operation and permits retry', async () => {
  const f = fixture();
  const a = f.plugin.openWorkspace();
  f.activate(f.windowB);
  const b = f.plugin.openWorkspace();
  f.pending[0].reject(new Error('Fixture open failure'));
  await assert.rejects(a, /Fixture open failure/);
  assert.equal(f.plugin.openWorkspace(), b);
  f.leaves.shift(); // Obsidian removed the failed leaf.
  f.activate(f.windowA);
  const retry = f.plugin.openWorkspace();
  assert.notEqual(retry, a);
  f.pending[2].resolve();
  await retry;
  f.pending[1].resolve();
  await b;
});

test('unload releases guests without removing the workspace tabs needed for restoration', () => {
  const f = fixture();
  let disconnected = 0;
  let detached = 0;
  f.leaves.push({view:f.loadedView({containerEl:{ownerDocument:f.windowA},disconnect:()=>disconnected++}),detach:()=>detached++} as any);
  f.leaves.push({view:{containerEl:{ownerDocument:f.windowA}},isDeferred:true} as any);
  f.plugin.onunload();
  assert.equal(disconnected, 1);
  assert.equal(detached, 0);
});

test('changing server resets each view target while an ordinary reconnect retains it', async () => {
  const f = fixture();
  let route = '/draft/previous-server';
  const connected: string[] = [];
  f.leaves.push({view:f.loadedView({containerEl:{ownerDocument:f.windowA},resetTarget:()=>{route='/';},connect:async()=>{connected.push(route);}})} as any);
  f.leaves.push({view:{containerEl:{ownerDocument:f.windowA}},isDeferred:true} as any);
  await f.plugin.reconnect();
  await f.plugin.reconnect(true);
  assert.deepEqual(connected, ['/draft/previous-server','/']);
});

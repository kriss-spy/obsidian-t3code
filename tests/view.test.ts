import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import type { T3View } from '../src/view';

const bundle = buildSync({entryPoints:['src/view.ts'],bundle:true,write:false,platform:'node',format:'cjs',external:['obsidian','electron','./fonts']}).outputFiles[0].text;
const nativeRequire = createRequire(import.meta.url);
function fixture(readFonts:()=>Promise<string>=async()=>':root{--font-sans:test-font}') {
  const module = {exports:{} as {T3View:new (...args:any[])=>T3View}};
  const body = {};
  const listeners = new Set<(leaf:unknown)=>void>();
  const workspace = {on:(_event:string,callback:(leaf:unknown)=>void)=>{listeners.add(callback);return callback;}};
  class ItemView {
    app={workspace};
    contentEl={removeClass:()=>{},ownerDocument:{body,defaultView:{setTimeout,clearTimeout,getComputedStyle:()=>({fontFamily:'test-font'})}}};
    cleanups:Array<()=>void>=[];
    constructor(public leaf:unknown) {}
    addAction() {}
    onload() {}
    registerEvent(callback:(leaf:unknown)=>void) {this.cleanups.push(()=>listeners.delete(callback));}
    unload() {for(const fn of this.cleanups)fn();}
  }
  new Function('require','module','exports',bundle)((name:string)=>name==='obsidian'?{ItemView}:name==='./fonts'?{readObsidianFontCSS:readFonts}:nativeRequire(name),module,module.exports);
  const plugin = {settings:{origin:'http://127.0.0.1:39176',followAppearance:true}};
  const leaf = {};
  const view = new module.exports.T3View(leaf,plugin);
  // The real boundary is Electron's asynchronous stylesheet API.
  const pending:Array<(key:string)=>void>=[];
  const removed:string[]=[];
  let focusCount=0;
  const guest={focus:()=>{focusCount++;},classList:{add:()=>{}},insertCSS:()=>new Promise<string>(resolve=>pending.push(resolve)),removeInsertedCSS:async(key:string)=>{removed.push(key);},remove:()=>{}};
  Object.assign(view,{guest});
  return {view,plugin,pending,removed,leaf,listeners,focusCount:()=>focusCount};
}

test('activating the T3 leaf restores guest focus and releases the listener on unload',()=>{
  const f=fixture();
  f.view.onload();
  const activate=(leaf:unknown)=>{for(const callback of f.listeners)callback(leaf);};
  activate({});
  assert.equal(f.focusCount(),0,'another note must keep its focus');
  activate(f.leaf);
  assert.equal(f.focusCount(),1);
  f.view.disconnect();
  activate(f.leaf);
  assert.equal(f.focusCount(),1,'a disconnected view has no guest to focus');
  f.view.unload();
  assert.equal(f.listeners.size,0);
});

test('overlapping appearance updates remove superseded styles, including after disconnect', async () => {
  const f=fixture();
  // Match the legacy global style API as well as the owning window's API.
  const old=Object.getOwnPropertyDescriptor(globalThis,'getComputedStyle');
  Object.defineProperty(globalThis,'getComputedStyle',{configurable:true,value:()=>({fontFamily:'test-font'})});
  try {
    const first=f.view.syncAppearance();
    await Promise.resolve();
    f.plugin.settings.followAppearance=false;
    const second=f.view.syncAppearance();
    f.pending[1]('new');await second;
    f.pending[0]('old');await first;
    assert.deepEqual(f.removed,['old']);
    f.plugin.settings.followAppearance=true;
    const third=f.view.syncAppearance();
    await Promise.resolve();
    assert.deepEqual(f.removed,['old']);
    f.view.disconnect();
    f.pending[2]('closing');await third;
    assert.deepEqual(f.removed,['old','closing']);
  } finally {
    if(old)Object.defineProperty(globalThis,'getComputedStyle',old);
    else Reflect.deleteProperty(globalThis,'getComputedStyle');
  }
});

test('disabling font following cancels an older font-resource read before stylesheet insertion', async()=>{
  let ready!:(css:string)=>void;
  const f=fixture(()=>new Promise(resolve=>{ready=resolve;}));
  const loading=f.view.syncAppearance();
  f.plugin.settings.followAppearance=false;
  const disabled=f.view.syncAppearance();
  assert.equal(f.pending.length,1);
  f.pending[0]('disabled');await disabled;
  ready(':root{--font-sans:stale-font}');await loading;
  assert.equal(f.pending.length,1);
  f.view.disconnect();
});

test('appearance updates retain the active font stylesheet until its replacement is installed',async()=>{
  const f=fixture();
  const first=f.view.syncAppearance();await Promise.resolve();
  f.pending[0]('initial');await first;
  f.plugin.settings.followAppearance=false;
  const next=f.view.syncAppearance();await Promise.resolve();
  assert.deepEqual(f.removed,[],'pending replacement must not expose native T3 fonts');
  f.pending[1]('replacement');await next;
  assert.deepEqual(f.removed,['initial']);
});

test('unrelated appearance updates do not replace an unchanged stylesheet',async()=>{
  const f=fixture();
  const first=f.view.syncAppearance();await Promise.resolve();f.pending[0]('initial');await first;
  await f.view.syncAppearance();
  assert.equal(f.pending.length,1);assert.deepEqual(f.removed,[]);
});

test('openThread navigates in-page when connected, enforces environment match, and falls back to connect', async () => {
  const f = fixture();
  const envId = 'a3e15b91-4469-48c9-a595-7d9031003099';
  const threadId = '77f859c9-4b68-4d72-83bd-8eb2805a665a';
  const target = { environmentId: envId, threadId, route: `/${envId}/${threadId}`, hosted: true };
  let saved = 0;
  Object.assign(f.plugin, { saveSettings: async () => { saved++; } });
  const opened: Array<[string, string]> = [];
  let inPageResult = true;
  Object.assign(f.view, {
    environmentId: envId,
    bridge: {
      openThread: async (env: string, thread: string) => {
        opened.push([env, thread]);
        return inPageResult;
      },
    },
  });

  await f.view.openThread(target);
  assert.deepEqual(opened, [[envId, threadId]]);
  assert.equal(f.view.getState().target, `/${envId}/${threadId}`);
  assert.equal(saved, 1);
  assert.equal(f.focusCount(), 1);

  await assert.rejects(
    f.view.openThread({ ...target, environmentId: 'other-env', route: `/other-env/${threadId}` }),
    /different T3 environment/,
  );

  inPageResult = false;
  const connectedRoutes: Array<string | undefined> = [];
  Object.assign(f.view, {
    connect: async (route?: string) => {
      connectedRoutes.push(route);
    },
  });
  await f.view.openThread(target);
  assert.deepEqual(connectedRoutes, [`/${envId}/${threadId}`]);
});

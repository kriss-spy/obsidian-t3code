import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { openLocalMarkdown as OpenLocalMarkdown } from '../src/navigation';

const nativeRequire = createRequire(import.meta.url);
const bundle = buildSync({entryPoints:['src/navigation.ts'],bundle:true,write:false,platform:'node',format:'cjs',external:['obsidian']}).outputFiles[0].text;
const module = {exports:{} as {openLocalMarkdown:typeof OpenLocalMarkdown}};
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

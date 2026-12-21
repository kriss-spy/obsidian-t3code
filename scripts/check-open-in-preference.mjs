// Exercise the patched picker with persistent storage and native-open responses.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
const [checkout] = process.argv.slice(2);
if (!checkout) throw Error('Usage: node scripts/check-open-in-preference.mjs <patched T3 checkout>');
const source = readFileSync(resolve(checkout, 'apps/web/src/components/chat/OpenInPicker.tsx'), 'utf8');
const storage = new Map();
let nativeFile = true, accepted = true, canOperate = true, menuDisabled;
const nativeCalls = [], editorCalls = [];
const component = name => name;
const messages = (text, ...rest) => {
  if (text && typeof text === 'object' && !Array.isArray(text)) return messages;
  if (Array.isArray(text)) {
    return text.reduce((out, part, i) => {
      const val = i < rest.length ? rest[i] : '';
      return out + part + (val && typeof val === 'object' ? Object.values(val).join('') : String(val ?? ''));
    }, '');
  }
  const values = rest[0] ?? {};
  return text.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? key);
};
const jsx = (type, props) => ({type, props});
const module = {exports:{}};
const code = transformSync(source, {loader:'tsx', format:'cjs', jsx:'automatic'}).code;
vm.runInNewContext(code, {
  module, exports:module.exports, navigator:{platform:'Linux'},
  require(name) {
    if (name === 'react/jsx-runtime') return {jsx, jsxs:jsx, Fragment:'Fragment'};
    if (name === 'react') return {memo:fn=>fn, use:()=>false, useRef:()=>({current:null})};
    if (name.endsWith('/useObsidianMarkdown')) return {useObsidianFile:()=>nativeFile, useObsidianMarkdown:()=>nativeFile};
    if (name.endsWith('/obsidianHost')) return {
      openObsidianFile:async input=>{nativeCalls.push(input);return accepted;},
      openObsidianMarkdown:async input=>{nativeCalls.push(input);return accepted;},
    };
    if (name.endsWith('/useLocalStorage')) return {useLocalStorage:(key, fallback)=>[storage.get(key) ?? fallback, value=>storage.set(key,value)]};
    if (name.endsWith('/editorPreferences')) return {usePreferredEditor:()=>[storage.get('editor') ?? 'file-manager', value=>storage.set('editor',value)]};
    if (name.endsWith('/editorLabels')) return {editorLabelForPlatform:id=>id};
    if (name.endsWith('/editorIcons')) return {
      editorIconOptions:()=>[
        {value:'vscode', label:'VS Code', Icon:component('VscodeIcon'), kind:'brand'},
        {value:'file-manager', label:'Files', Icon:component('FolderIcon'), kind:'system'},
      ],
    };
    if (name.endsWith('/remoteOpen')) return {
      useRemoteOpenState:()=>({mode:'local-exec'}), useRemoteCapableEditors:()=>[],
      useRemoteOpenHint:()=>[false,()=>{}],
    };
    if (name === '@effect/atom-react') {
      const catalog = {entries: new Map([['local', {target:{label:'Local'}}]])};
      return {useAtomValue:(_atom, selector)=>selector ? selector(catalog) : catalog};
    }
    if (name.endsWith('/connection/catalog')) return {environmentCatalog:{catalogValueAtom:{}}};
    if (name.endsWith('/state/session')) return {useEnvironmentScope:()=>canOperate, readEnvironmentScope:()=>canOperate};
    if (name.endsWith('/state/environments')) return {useEnvironment:()=>({label:'Local'})};
    if (name.endsWith('/state/use-atom-command')) return {useAtomCommand:()=>input=>{editorCalls.push(input);return Promise.resolve({_tag:'Success'});}};
    if (name.endsWith('/useComposerMenuState')) return {useComposerMenuState:disabled=>{menuDisabled=disabled;return [false,()=>{}];}};
    if (name === 'gt-react') return {T:'T', Var:'Var',useGT:()=>messages,useMessages:()=>messages};
    if (name.endsWith('/lib/utils')) return {cn:(...args)=>args.filter(Boolean).join(' '),isMacPlatform:()=>false,isWindowsPlatform:()=>false};
    if (name.endsWith('/keybindings')) return {shortcutLabelForCommand:()=>null};
    if (name.endsWith('/lib/announce')) return {announce:()=>{}};
    if (name.endsWith('/state/shell')) return {shellEnvironment:{openInEditor:{}}};
    return new Proxy({}, {get:(_, key)=>component(String(key))});
  },
});
const props = {environmentId:'local',keybindings:{},availableEditors:['vscode','file-manager'],openInCwd:'/vault/note.md',openInCwdIsFile:true,openInLine:12,compact:true};
const render = extra => module.exports.OpenInPicker({...props,...extra});
function nodes(node) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(nodes);
  return [node,...nodes(node.props?.children),...nodes(node.props?.render)];
}
const primary = tree => nodes(tree).find(node=>node.props?.part === 'primary');
const item = (tree, label) => nodes(tree).find(node=>node.type === 'MenuItem' && nodes(node).some(child=>child.type === 'MenuItemLabel' && (child.props.children === label || nodes(child).some(n=>n.props?.children === label))));
const flush = async () => {for(let i=0;i<5;i++) await Promise.resolve();};
assert.equal(primary(render()).props['aria-label'], 'Open file in preferred editor');
canOperate=false;
for (const presentation of ['toolbar','menu']) {
  const denied=render({presentation});
  assert.equal(menuDisabled,false,'Native Obsidian selection must remain accessible without host permission');
  const trigger=nodes(denied).find(node=>node.type === (presentation === 'menu' ? 'MenuSubTrigger' : 'MenuTrigger'));
  assert.equal(trigger.props.disabled,false);
  assert.equal(item(denied,'vscode').props.disabled,true,'Host editors must retain their permission check');
  assert.equal(item(denied,'Obsidian').props.disabled,undefined);
}
canOperate=true;
await item(render(), 'Obsidian').props.onClick();
await flush();
let tree = render();
assert.equal(primary(tree).props['aria-label'], 'Open in Obsidian');
assert.equal(nodes(primary(tree)).some(node=>node.type === 'GemIcon'), true);
primary(tree).props.onClick(); await flush();
assert.equal(nativeCalls.length,2);
assert.equal(nativeCalls[1].path,'/vault/note.md');
assert.equal(nativeCalls[1].line,12);
assert.equal(editorCalls.length,0);
canOperate=false;
assert.equal(primary(render()).props.disabled,false);
canOperate=true;
for (const openInCwd of ['/vault/manual.pdf', '/vault/diagram.png', '/vault/board.canvas', '/vault/tasks.base']) {
  const fileTree = render({openInCwd, openInLine:undefined});
  assert.equal(primary(fileTree).props['aria-label'], 'Open in Obsidian');
  assert.ok(item(fileTree, 'Obsidian'), `Obsidian menu item should appear for ${openInCwd}`);
  primary(fileTree).props.onClick(); await flush();
  assert.equal(nativeCalls.at(-1).path, openInCwd);
  assert.equal(nativeCalls.at(-1).line, undefined);
}
nativeFile=false;
assert.equal(primary(render()).props['aria-label'],'Open file in preferred editor');
for (const extra of [{openInCwd:'/vault/code.ts'},{openInCwd:'/vault',openInCwdIsFile:false}]) {
  primary(render(extra)).props.onClick(); await flush();
  assert.equal(storage.get('t3code:prefer-obsidian'),true,'Fallback opens must preserve the Obsidian preference');
}
canOperate=false;
render();
assert.equal(menuDisabled,true,'Unsupported files must retain the host permission gate');
canOperate=true;
nativeFile=true;
assert.equal(primary(render()).props['aria-label'],'Open in Obsidian');
await item(render(), 'vscode').props.onClick();
assert.equal(storage.get('editor'),'vscode');
assert.equal(storage.get('t3code:prefer-obsidian'),false);
assert.equal(primary(render()).props['aria-label'],'Open file in preferred editor');
primary(render()).props.onClick(); await flush();
assert.equal(editorCalls.at(-1).input.editor,'vscode');
accepted=false;
await item(render(), 'Obsidian').props.onClick();
await flush();
assert.equal(primary(render()).props['aria-label'],'Open file in preferred editor');
accepted=true;
await item(render({presentation:'menu'}), 'Obsidian').props.onClick();
await flush();
tree=render({presentation:'menu'});
const favorite=nodes(tree).find(node=>node.type === 'MenuItem' && node.props.onClick && nodes(node).some(n=>n.type === 'GemIcon'));
await favorite.props.onClick();
assert.equal(nativeCalls.at(-1).path,'/vault/note.md');
console.log('Passed: saved Obsidian choice, primary action, remount, fallback, editor replacement, refusal, menu, and host permissions.');

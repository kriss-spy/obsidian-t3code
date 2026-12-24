import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { attachLocalClient } from '../../src/client-session';
import { electronHost } from '../../src/electron-host';
import { readObsidianTheme } from '../../src/theme';
import { paletteViolations } from '../theme-invariants';
import { readObsidianFontCSS } from '../../src/fonts';
import { createGuest } from '../../src/guest';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
  console.log('threecode-compat: '+message);
}
async function until(condition:()=>boolean) {
  const deadline=Date.now()+15000;
  while(!condition()){
    if(Date.now()>deadline)throw Error('Obsidian UI did not settle: '+document.body.textContent?.slice(-1800));
    await new Promise(resolve=>window.setTimeout(resolve,50));
  }
}
export async function checkCompatibility(app: any, componentOrigin: string) {
  const host = app as {plugins:{plugins:Record<string,any>;disablePlugin(id:string):Promise<void>;enablePlugin(id:string):Promise<void>};setting:any};
  let plugin=host.plugins.plugins.threecode;
  check(plugin,'Plugin must load');
  host.setting.open();host.setting.openTabById('threecode');
  await until(()=>!!host.setting.modalEl.textContent?.includes('Download necessary files'));
  check(host.setting.modalEl.textContent?.includes('Download necessary files'),'Settings must render');
  await plugin.setDraftFormatting(true);
  await host.plugins.disablePlugin('threecode');await host.plugins.enablePlugin('threecode');
  plugin=host.plugins.plugins.threecode;
  check(plugin?.settings.formatDraftLinks===true,'Setting must survive reload');
  const palette=readObsidianTheme(document.body);
  check(Object.keys(palette.colors).length===61,'Theme must resolve all palette roles');
  const violations=paletteViolations(palette);
  check(violations.length===0,'Theme palette must satisfy contrast invariants: '+violations.join('; '));
  check((await readObsidianFontCSS(document.body)).includes('--font-composer:'),'Fonts must resolve');
  check(typeof (app.metadataCache as any).computeMetadataAsync==='function','Draft metadata parser must exist');
  const parsed=await (app.metadataCache as any).computeMetadataAsync(new TextEncoder().encode('[[Example]]').buffer);
  check(parsed.links?.[0]?.link==='Example','Draft parser must parse wikilinks');
  host.setting.close();
  // Missing components must produce the setup state without attempting a server connection.
  console.log('threecode-compat: Opening workspace');
  const view=await plugin.openWorkspace();
  check(view.contentEl.textContent?.includes('Download'),'Missing components must show setup guidance');
  const placementFile=await app.vault.create('placement-check.md',Array.from({length:110},(_,i)=>'Line '+(i+1)+' with $x^2$').join('\n'));
  const previousPlacement=plugin.settings.notePlacement;
  const placementLeaves:any[]=[];
  try {
    plugin.settings.notePlacement='split';
    await plugin.openFile({type:'file',id:'placement',generation:'fixture',environmentId:'local',path:path.join(app.vault.adapter.getBasePath(),placementFile.path),line:65,column:4,newTab:true},'local',()=>true,view.leaf);
    const split=app.workspace.activeLeaf;
    placementLeaves.push(split);
    check(split?.view.file===placementFile,'Explicit native opening must open the requested Markdown');
    check(split.parent!==view.leaf.parent,'Split placement with newTab must create a separate tab group');
    const t3Rect=view.leaf.containerEl.getBoundingClientRect();
    const noteRect=split.containerEl.getBoundingClientRect();
    check(t3Rect.width>0 && noteRect.width>0 && noteRect.left>=t3Rect.right-2,'Split note must appear to the right of T3');
    await until(()=>split.view.editor.lineCount()===110 && split.view.editor.getCursor().line!==0);
    check(split.view.editor.getCursor().line===64 && split.view.editor.getCursor().ch===3,'New split editor must retain line 65 column 4 after loading');
    plugin.settings.notePlacement='split-group';
    await plugin.openFile({type:'file',id:'placement-shared-split',generation:'fixture',environmentId:'local',path:path.join(app.vault.adapter.getBasePath(),placementFile.path),newTab:true},'local',()=>true,view.leaf);
    const shared=app.workspace.activeLeaf;
    placementLeaves.push(shared);
    check(shared?.view.file===placementFile && shared.parent===split.parent && shared!==split,'Shared split placement must open a new tab in the sibling tab group beside T3');
    plugin.settings.notePlacement='tab';
    await plugin.openFile({type:'file',id:'placement-tab',generation:'fixture',environmentId:'local',path:path.join(app.vault.adapter.getBasePath(),placementFile.path),line:1000,column:1000,newTab:true},'local',()=>true,view.leaf);
    const tab=app.workspace.activeLeaf;
    placementLeaves.push(tab);
    check(tab?.view.file===placementFile && tab.parent===view.leaf.parent,'Tab placement must create a tab in the T3 group');
    await until(()=>tab.view.editor.lineCount()===110 && tab.view.editor.getCursor().line!==0);
    check(tab.view.editor.getCursor().line===109 && tab.view.editor.getCursor().ch===tab.view.editor.getLine(109).length,'New tab editor must clamp stale line and column references');
  } finally {
    for(const leaf of placementLeaves)leaf?.detach();
    plugin.settings.notePlacement=previousPlacement;
    await app.vault.delete(placementFile);
  }
  const returned:string[]=[];
  const origin={leaf:view.leaf,current:()=>true,focus:async()=>{},bridge:{
    beginDraft:async()=>({id:crypto.randomUUID(),text:'original',cwd:app.vault.adapter.getBasePath()}),
    returnDraft:async(_id:string,text:string)=>{returned.push(text);},cancelDraft:async()=>{},
  }};
  for(const cancel of [false,true]){
    await plugin.draftNotes.open(origin);
    const editor=app.workspace.activeLeaf?.view;
    check(editor?.file,'Draft must open in native Markdown view');
    const file=editor.file;
    editor.editor.setValue('edited');
    await plugin.draftNotes.finish(editor,cancel);
    check(!app.vault.getAbstractFileByPath(file.path),'Completed draft must leave the vault');
    check(await app.vault.adapter.exists('.trash/'+file.name),'Draft removal must use local trash');
  }
  check(returned.length===1 && returned[0]==='edited','Return must deliver once; Cancel must not deliver');
  // Reproduce issue 37 with Obsidian's actual DeferredView, not a mocked leaf.
  const background = await app.vault.create('component-download-background.md', 'Keep T3 in the background');
  await app.workspace.getLeaf('tab').openFile(background);
  await host.plugins.disablePlugin('threecode');
  await host.plugins.enablePlugin('threecode');
  plugin = host.plugins.plugins.threecode;
  const deferred = app.workspace.getLeavesOfType('t3-code-workspace')[0];
  check(deferred?.isDeferred === true, 'Restored background T3 tab must be deferred');
  check(typeof deferred.view.disconnect === 'undefined', 'Deferred placeholder must have no T3 disconnect method');
  plugin.settings.origin = componentOrigin;
  await host.setting.open(); await host.setting.openTabById('threecode');
  const clickButton = async (label: string) => {
    // Settings may reopen in a pop-out window after the initial modal closes.
    const root: HTMLElement = host.setting.modalEl;
    const find = () => Array.from(root.querySelectorAll('button')).find(button => button.textContent === label);
    await until(() => !!find() && !find()!.disabled);
    const button = find();
    check(button && !button.disabled, 'Settings must offer ' + label);
    button.click();
    await until(() => !plugin.downloading);
  };
  await clickButton('Download necessary files');
  check(plugin.componentsInstalled && plugin.componentMessage === 'Required files are installed.', 'Core download must succeed with a deferred T3 tab: ' + plugin.componentMessage);
  check(await readFile(path.join(plugin.componentDirectory, 'index.html'), 'utf8') === '<h1>CI component client</h1>', 'Downloaded core archive must be installed on disk');
  check(deferred.isDeferred, 'Core download must leave the background T3 tab deferred');
  await clickButton('Download extra fonts');
  check(plugin.fontsInstalled && plugin.fontMessage === 'Extra fonts are installed.', 'Font download must succeed with a deferred T3 tab: ' + plugin.fontMessage);
  check(await readFile(path.join(plugin.componentDirectory, 'fonts/ci.woff2'), 'utf8') === 'CI font fixture', 'Downloaded font archive must be installed on disk');
  check(deferred.isDeferred, 'Font download must leave the background T3 tab deferred');
  check(await plugin.checkComponents() === null, 'Installed components must pass receipt and checksum validation');
  host.setting.close();
  const restored = await plugin.openWorkspace();
  await restored.connecting;
  check(!deferred.isDeferred && typeof restored.disconnect === 'function', 'Opening the restored tab must initialize a real T3 view');
  // The fixture intentionally has no T3 server. Reaching its descriptor request
  // proves restoration passed the installed-component check.
  check(plugin.diagnostic === 'T3 descriptor unavailable.', 'Restored T3 tab must recognize installed components and attempt the server connection: ' + plugin.diagnostic);
  const partition = 'threecode-ci-' + crypto.randomUUID();
  const protocol = electronHost().remote?.session?.fromPartition(partition).protocol;
  check(protocol, 'Electron session protocol must be available');
  check(protocol.interceptBufferProtocol('http', (_request, done) => {
    done({ data: Buffer.from('Previous client') });
  }) === true, 'Fixture must register a previous client');
  const directory = app.vault.adapter.getBasePath();
  await writeFile(path.join(directory, 'index.html'), '<h1>Recovered T3 client</h1>');
  const server = 'http://127.0.0.1:37733';
  const release = await attachLocalClient(partition, server, directory);
  const guest = createGuest(document, partition, server);
  try{
    await new Promise<void>((resolve,reject)=>{
      const timer=window.setTimeout(()=>reject(Error('Webview failed to load')),15000);
      guest.addEventListener('dom-ready',()=>{window.clearTimeout(timer);resolve();},{once:true});
      document.body.append(guest);
    });
    const globals=await guest.executeJavaScript('({require:typeof require,process:typeof process})') as {require:string;process:string};
    check(globals.require==='undefined' && globals.process==='undefined','Guest must not expose Node globals');
    const heading = await guest.executeJavaScript('document.querySelector("h1")?.textContent');
    check(heading === 'Recovered T3 client', 'Guest must load after recovering a previous registration');
  } finally {
    guest.remove();
    await release();
  }
  await host.plugins.disablePlugin('threecode');
  return {checks:['plugin load/reload','settings persistence','theme and font resolution','draft metadata','missing component state','native Markdown split/tab placement','native draft Return/Cancel and trash','deferred tab core/font settings downloads and restoration','sandboxed webview','client session recovery','plugin disable']};
}

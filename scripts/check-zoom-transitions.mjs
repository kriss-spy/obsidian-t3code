// Exercises the actual appearance stylesheet in Obsidian's Chromium renderer.
// Adds a temporary offscreen iframe, then removes it. No vault files are changed.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {basename} from 'node:path';
import {buildSync} from 'esbuild';

const expectedVault=process.argv[2];
if(!expectedVault?.startsWith('/'))throw Error('Supply the absolute path of the running Obsidian vault.');
const bundle=buildSync({entryPoints:['src/view.ts'],bundle:true,write:false,platform:'node',format:'cjs',external:['obsidian','electron','./fonts']}).outputFiles[0].text;
const nativeRequire=createRequire(import.meta.url);
const module={exports:{}};
class ItemView {
  contentEl={ownerDocument:{defaultView:{clearTimeout,setTimeout}}};
}
new Function('require','module','exports',bundle)(name=>name==='obsidian'?{ItemView}:name==='./fonts'?{}:nativeRequire(name),module,module.exports);
const view=new module.exports.T3View({}, {settings:{followAppearance:false}});
let css;
Object.assign(view,{guest:{insertCSS:async value=>{css=value;return 'probe';}}});
await view.syncAppearance();
assert.equal(typeof css,'string');

async function check(expectedVault,css) {
  if(app.vault.adapter.getBasePath()!==expectedVault)throw Error('The running vault does not match the requested vault.');
  if(!matchMedia('(prefers-reduced-motion:reduce)').matches)throw Error('This regression check requires reduced motion in the OS.');
  const frame=document.createElement('iframe');
  frame.style.cssText='position:fixed;left:-10000px;top:0;width:200px;height:200px';
  document.body.append(frame);
  try {
    const doc=frame.contentDocument,win=frame.contentWindow;
    const style=doc.createElement('style');style.textContent=css;doc.head.append(style);
    for(let i=0;i<100;i++){const row=doc.createElement('div');row.textContent='Zoom regression sample';doc.body.append(row);}
    win.getComputedStyle(doc.body).fontSize;
    await new Promise(resolve=>win.requestAnimationFrame(()=>win.requestAnimationFrame(resolve)));
    doc.body.style.fontSize='20px';
    const animations=doc.getAnimations();
    const transitions=animations.filter(a=>a instanceof win.CSSTransition);
    return {reducedMotion:true,elements:100,transitions:transitions.length,properties:[...new Set(transitions.map(a=>a.transitionProperty))]};
  } finally {frame.remove();}
}
const expression=`(${check.toString()})(${JSON.stringify(expectedVault)},${JSON.stringify(css)}).then(value=>JSON.stringify(value))`;
const output=execFileSync('obsidian',[`vault=${basename(expectedVault)}`,'eval',`code=${expression}`],{encoding:'utf8',timeout:15000});
const line=output.split('\n').find(line=>line.startsWith('=> '));
if(!line)throw Error(output);
const result=JSON.parse(line.slice(3));
console.log(JSON.stringify(result));
assert.equal(result.transitions,0,'Reduced motion must not activate transitions on ordinary elements.');

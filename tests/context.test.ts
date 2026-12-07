import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureContext, encodeContext } from '../src/context';
import type { Editor } from 'obsidian';
test('context captures unsaved content and preserves raw Markdown after a source header', () => {
  let value = '# Unsaved\n```md\n秘密\\notes\n```\n';
  const editor = {getValue:()=>value, getSelection:()=>value, getCursor:(which:string)=>which === 'from' ? {line:2,ch:0} : {line:5,ch:0}} as Editor;
  const captured = captureContext(editor, '空 格#.md', false);
  value = 'changed after capture';
  assert.equal(captured.markdown.startsWith('# Unsaved'), true);
  const encoded = encodeContext(captured);
  assert.equal(encoded, `Source: [空 格#](<空 格%23.md>)\n\n<selection>\n${captured.markdown}\n</selection>\n\n`);
  const selection = captureContext(editor, 'note.md', true);
  assert.deepEqual(selection.lines, {from:3,to:5});
  assert.equal(encodeContext(selection), 'Source: [note](<note.md>) (lines 3–5)\n\n<selection>\nchanged after capture\n</selection>\n\n');
  value = ''; assert.throws(() => captureContext(editor, 'note.md', true));
});
test('external file sources become links with spaces and literal selected text', () => {
  const source = 'file:/home/krisspy/past exam questions/2024.md';
  const markdown = '已知 $\\{x_n\\}$\n\n```md\noriginal text\n```';
  assert.equal(encodeContext({source, markdown, lines:{from:212,to:224}}),
    `Source: [2024](</home/krisspy/past exam questions/2024.md>) (lines 212–224)\n\n<selection>\n${markdown}\n</selection>\n\n`);
});

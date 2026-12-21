import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureContext, encodeContext, encodeNoteLink } from '../src/context';
import type { Editor } from 'obsidian';

test('current note context encodes a T3 file mention link without reading note content', () => {
  const editor = {
    getValue: () => { throw new Error('Note content must not be read when adding current note link.'); },
    getSelection: () => '',
    getCursor: () => ({line:0, ch:0}),
  } as unknown as Editor;
  const captured = captureContext(editor, 'Notes/Daily Plan.md', false);
  assert.deepEqual(captured, {source: 'Notes/Daily Plan.md'});
  assert.equal(encodeContext(captured), '[Daily Plan.md](Notes/Daily%20Plan.md) ');
  assert.equal(encodeNoteLink('note.md'), '[note.md](note.md) ');
});

test('note links encode spaces, Unicode, and special characters for T3 mention highlighting', () => {
  assert.equal(encodeNoteLink('空 格#.md'), '[空 格#.md](%E7%A9%BA%20%E6%A0%BC%23.md) ');
  assert.equal(
    encodeNoteLink('Notes/100% __init__ [v2] (draft) *a*.md'),
    '[100% \\_\\_init\\_\\_ \\[v2\\] (draft) \\*a\\*.md](Notes/100%25%20__init__%20%5Bv2%5D%20%28draft%29%20*a*.md) ',
  );
  assert.equal(
    encodeNoteLink('file:/home/krisspy/past exam questions/2024.md'),
    '[2024.md](/home/krisspy/past%20exam%20questions/2024.md) ',
  );
  assert.equal(
    encodeNoteLink('C:\\Users\\krisspy\\My Notes\\test.md'),
    '[test.md](C:/Users/krisspy/My%20Notes/test.md) ',
  );
});

test('selection context captures unsaved text and preserves raw Markdown after a source header', () => {
  let value = '# Unsaved\n```md\n秘密\\notes\n```\n';
  const editor = {getValue:()=>value, getSelection:()=>value, getCursor:(which:string)=>which === 'from' ? {line:2,ch:0} : {line:5,ch:0}} as Editor;
  const selection = captureContext(editor, '空 格#.md', true);
  value = 'changed after capture';
  assert.equal(selection.markdown?.startsWith('# Unsaved'), true);
  assert.deepEqual(selection.lines, {from:3,to:5});
  assert.equal(encodeContext(selection), `Source: [空 格#](<空 格%23.md>) (lines 3–5)\n\n<selection>\n${selection.markdown}\n</selection>\n\n`);
  const second = captureContext(editor, 'note.md', true);
  assert.equal(encodeContext(second), 'Source: [note](<note.md>) (lines 3–5)\n\n<selection>\nchanged after capture\n</selection>\n\n');
  value = ''; assert.throws(() => captureContext(editor, 'note.md', true));
});

test('external file selection sources become links with spaces and literal selected text', () => {
  const source = 'file:/home/krisspy/past exam questions/2024.md';
  const markdown = '已知 $\\{x_n\\}$\n\n```md\noriginal text\n```';
  assert.equal(encodeContext({source, markdown, lines:{from:212,to:224}}),
    `Source: [2024](</home/krisspy/past exam questions/2024.md>) (lines 212–224)\n\n<selection>\n${markdown}\n</selection>\n\n`);
});

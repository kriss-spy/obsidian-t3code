import type { Editor } from 'obsidian';
export interface EditorContext { source: string; markdown?: string; lines?: {from:number; to:number} }
const encodePath = (value: string) => value.replace(/\\/g, '/').split('/').map((part, index) =>
  index === 0 && /^[A-Za-z]:$/.test(part)
    ? part
    : encodeURIComponent(part).replace(/[()]/g, character => character === '(' ? '%28' : '%29'),
).join('/');
export function captureContext(editor: Editor, source: string, selection: boolean): EditorContext {
  if (!selection) return {source};
  const markdown = editor.getSelection();
  if (!markdown) throw new Error('Select text before adding it to T3.');
  const from = editor.getCursor('from'), to = editor.getCursor('to');
  return {source, markdown, lines:{from:from.line + 1, to:to.ch === 0 && to.line > from.line ? to.line : to.line + 1}};
}
export function encodeNoteLink(rawSource: string): string {
  const source = rawSource.replace(/^file:(?=\/|[A-Za-z]:[\\/])/, '').replace(/\\/g, '/');
  const filename = source.split('/').pop() ?? source;
  const label = filename.replace(/[\\[\]*_]/g, '\\$&');
  return `[${label}](${encodePath(source)}) `;
}
export function encodeContext(context: EditorContext): string {
  if (context.markdown === undefined) return encodeNoteLink(context.source);
  const source = context.source.replace(/^file:(?=\/)/, '');
  const name = (source.split(/[\\/]/).pop() ?? source).replace(/\.md$/i, '').replace(/[\\[\]]/g, '\\$&');
  const destination = source.replace(/[%<>#?\r\n]/g, character => encodeURIComponent(character));
  const lines = context.lines ? ` (lines ${context.lines.from}–${context.lines.to})` : '';
  return `Source: [${name}](<${destination}>)${lines}\n\n<selection>\n${context.markdown}\n</selection>\n\n`;
}

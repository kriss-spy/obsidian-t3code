import { MarkdownView } from 'obsidian';
import { serverOrigin } from './connection';
import type T3Plugin from './main';

export const HOSTED_T3_ORIGIN = 'https://app.t3.codes';

const HOSTED_SEGMENT = /^[A-Za-z0-9_%-]+(?:\.+[A-Za-z0-9_%-]+)*$/;
const NON_THREAD_SEGMENTS = new Set([
  'api',
  'assets',
  'attachments',
  'draft',
  'mcp',
  'oauth',
  'pair',
  'projects',
  'settings',
  'thread',
  'threads',
  'usage',
  'workflows',
  '.well-known',
]);
const UNSAFE_ID_CHARS = /[\\/\s\x00-\x1f\x7f]/;

export interface ParsedThreadUrl {
  readonly environmentId: string;
  readonly threadId: string;
  readonly route: string;
  readonly hosted: boolean;
}

export function encodeThreadSegment(id: string): string {
  return encodeURIComponent(id).replace(
    /[.!~*'()]/g,
    ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase(),
  );
}

function decodeSegment(raw: string): string | null {
  if (!HOSTED_SEGMENT.test(raw)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (!decoded || decoded.length > 200 || decoded === '.' || decoded === '..' || UNSAFE_ID_CHARS.test(decoded)) {
    return null;
  }
  return decoded;
}

export function parseThreadUrl(input: string, configuredOrigin: string): ParsedThreadUrl | null {
  if (typeof input !== 'string' || !/^https?:\/\//i.test(input) || /[\s\x00-\x1f\x7f]/.test(input)) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;

  let normalizedConfigured: string | null = null;
  try {
    normalizedConfigured = serverOrigin(configuredOrigin);
  } catch {
    // An invalid configured origin never matches.
  }

  const hosted = url.origin === HOSTED_T3_ORIGIN;
  const configured = normalizedConfigured !== null && url.origin === normalizedConfigured;
  if (!hosted && !configured) return null;

  const isThreadsPrefix = url.pathname.startsWith('/threads/');
  if (!isThreadsPrefix && !configured) return null;

  const rest = isThreadsPrefix ? url.pathname.slice('/threads/'.length) : url.pathname.slice(1);
  const parts = rest.split('/');
  if (parts.length !== 2) return null;

  const environmentId = decodeSegment(parts[0]!);
  const threadId = decodeSegment(parts[1]!);
  if (!environmentId || !threadId) return null;
  if (!isThreadsPrefix && NON_THREAD_SEGMENTS.has(environmentId.toLowerCase())) return null;

  return {
    environmentId,
    threadId,
    route: `/${encodeThreadSegment(environmentId)}/${encodeThreadSegment(threadId)}`,
    hosted,
  };
}

export function formatObsidianThreadLink(
  ref: { readonly environmentId: string; readonly threadId: string },
  title?: string,
  origin = HOSTED_T3_ORIGIN,
): string {
  const baseOrigin = origin === HOSTED_T3_ORIGIN ? HOSTED_T3_ORIGIN : serverOrigin(origin);
  const href = `${baseOrigin}/threads/${encodeThreadSegment(ref.environmentId)}/${encodeThreadSegment(ref.threadId)}`;
  const cleaned = title
    ?.replace(/\s+/g, ' ')
    .trim()
    .replace(/[[\]\\*_`~<&|$]/g, '\\$&');
  return cleaned ? `[${cleaned}](${href})` : href;
}

const TRAILING_BARE_PUNCTUATION = /[?!.,:;*_~'")\]]+$/;
const MARKDOWN_LINK_OR_URL =
  /\[(?:\\.|[^\\[\]\r\n])*\]\(\s*(?:<([^<>\r\n]+)>|([^\s)\r\n]+))(?:\s+(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'))?\s*\)|<(https?:\/\/[^<>\s]+)>|(https?:\/\/[^\s<>)\]]+)/g;

export function markdownLinkAtOffset(lineText: string, offset: number): string | null {
  if (offset < 0 || offset > lineText.length + 1) return null;
  MARKDOWN_LINK_OR_URL.lastIndex = 0;
  for (let match = MARKDOWN_LINK_OR_URL.exec(lineText); match !== null; match = MARKDOWN_LINK_OR_URL.exec(lineText)) {
    const start = match.index;
    const raw = match[1] ?? match[2] ?? match[3] ?? match[4];
    if (!raw) continue;
    const url = match[4] ? raw.replace(TRAILING_BARE_PUNCTUATION, '') : raw;
    const end = match[4] ? start + url.length : start + match[0].length;
    // Allow +1 past the end for Obsidian Live Preview's trailing .external-link icon widget.
    if (offset >= start && offset <= end + 1) {
      return url;
    }
  }
  return null;
}

interface CmEditorView {
  posAtCoords?: (coords: { x: number; y: number }) => number | null;
  posAtDOM?: (node: Node) => number;
  state?: { doc: { lineAt: (pos: number) => { from: number; text: string } } };
}

function editorThreadUrl(plugin: T3Plugin, target: Element, event: MouseEvent): string | null {
  const leaf = plugin.app.workspace
    .getLeavesOfType('markdown')
    .find(candidate => candidate.view.containerEl.contains(target));
  const cm =
    leaf?.view instanceof MarkdownView
      ? (leaf.view.editor as unknown as { cm?: CmEditorView }).cm
      : undefined;
  if (cm?.state?.doc) {
    let pos: number | null = null;
    try {
      pos = cm.posAtCoords?.({ x: event.clientX, y: event.clientY }) ?? null;
    } catch {
      pos = null;
    }
    if (pos === null && cm.posAtDOM) {
      try {
        pos = cm.posAtDOM(target);
      } catch {
        pos = null;
      }
    }
    if (pos !== null) {
      const line = cm.state.doc.lineAt(pos);
      const url = markdownLinkAtOffset(line.text, pos - line.from);
      if (url) return url;
    }
  }
  const bareUrl = target.closest('.cm-url')?.textContent?.trim();
  return bareUrl || null;
}

export function registerThreadLinkClicks(plugin: T3Plugin, doc: Document) {
  plugin.registerDomEvent(
    doc,
    'click',
    event => {
      if (event.button !== 0 || event.defaultPrevented) return;
      const ElementCtor = doc.defaultView?.Element;
      if (!ElementCtor || !(event.target instanceof ElementCtor)) return;
      if (event.target.closest('.t3-code-workspace')) return;

      const anchor = event.target.closest('a[href]');
      if (anchor) {
        const href = anchor.getAttribute('href');
        if (href && parseThreadUrl(href, plugin.settings.origin)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          void plugin.openThreadUrl(href);
        }
        return;
      }

      if (!event.target.closest('.cm-editor')) return;
      if (!event.target.closest('.cm-link, .cm-url, .external-link')) return;
      const isOpenIntent =
        event.ctrlKey || event.metaKey || Boolean(event.target.closest('.external-link'));
      if (!isOpenIntent) return;

      const href = editorThreadUrl(plugin, event.target, event);
      if (href && parseThreadUrl(href, plugin.settings.origin)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        void plugin.openThreadUrl(href);
      }
    },
    { capture: true },
  );
}

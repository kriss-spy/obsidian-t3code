import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { createRequire } from 'node:module';
import type * as ThreadLinksModule from '../src/thread-links';

const bundle = buildSync({
  entryPoints: ['src/thread-links.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['obsidian'],
}).outputFiles[0].text;
const nativeRequire = createRequire(import.meta.url);

class FakeMarkdownView {
  constructor(
    public containerEl: { contains: (node: unknown) => boolean },
    public editor: unknown,
  ) {}
}

function loadThreadLinks(): typeof ThreadLinksModule {
  const mod = { exports: {} as typeof ThreadLinksModule };
  new Function('require', 'module', 'exports', bundle)(
    (name: string) => (name === 'obsidian' ? { MarkdownView: FakeMarkdownView } : nativeRequire(name)),
    mod,
    mod.exports,
  );
  return mod.exports;
}

const {
  HOSTED_T3_ORIGIN,
  formatObsidianThreadLink,
  markdownLinkAtOffset,
  parseThreadUrl,
  registerThreadLinkClicks,
} = loadThreadLinks();

test('parseThreadUrl accepts hosted and configured server thread URLs', () => {
  const envId = 'a3e15b91-4469-48c9-a595-7d9031003099';
  const threadId = '77f859c9-4b68-4d72-83bd-8eb2805a665a';
  const origin = 'http://127.0.0.1:3773';

  assert.deepEqual(
    parseThreadUrl(`https://app.t3.codes/threads/${envId}/${threadId}`, origin),
    {
      environmentId: envId,
      threadId,
      route: `/${envId}/${threadId}`,
      hosted: true,
    },
  );
  assert.deepEqual(
    parseThreadUrl(`${origin}/threads/${envId}/${threadId}`, origin),
    {
      environmentId: envId,
      threadId,
      route: `/${envId}/${threadId}`,
      hosted: false,
    },
  );
  assert.deepEqual(
    parseThreadUrl(`${origin}/${envId}/${threadId}`, origin),
    {
      environmentId: envId,
      threadId,
      route: `/${envId}/${threadId}`,
      hosted: false,
    },
  );
  assert.deepEqual(
    parseThreadUrl('https://t3.example.com/threads/env%3Alocal/thread.1', 'https://t3.example.com'),
    {
      environmentId: 'env:local',
      threadId: 'thread.1',
      route: '/env%3Alocal/thread%2E1',
      hosted: false,
    },
  );
  // Hosted URLs still parse even if configuredOrigin is malformed.
  assert.equal(
    parseThreadUrl(`https://app.t3.codes/threads/${envId}/${threadId}`, 'not-a-url')?.threadId,
    threadId,
  );
});

test('parseThreadUrl rejects untrusted origins, credentials, queries, traversal, and non-thread routes', () => {
  const envId = 'a3e15b91-4469-48c9-a595-7d9031003099';
  const threadId = '77f859c9-4b68-4d72-83bd-8eb2805a665a';
  const origin = 'http://127.0.0.1:3773';

  const rejected = [
    `http://app.t3.codes/threads/${envId}/${threadId}`,
    `https://app.t3.codes/${envId}/${threadId}`,
    `https://evil.example/threads/${envId}/${threadId}`,
    `https://app.t3.codes.evil.test/threads/${envId}/${threadId}`,
    `http://127.0.0.1:9999/threads/${envId}/${threadId}`,
    `https://user:secret@app.t3.codes/threads/${envId}/${threadId}`,
    `https://app.t3.codes/threads/${envId}/${threadId}?token=secret`,
    `https://app.t3.codes/threads/${envId}/${threadId}#fragment`,
    `https://app.t3.codes/threads/${envId}/${threadId}/extra`,
    `https://app.t3.codes/threads/${envId}/`,
    `https://app.t3.codes/threads/../${threadId}`,
    `https://app.t3.codes/threads/%2e%2e/${threadId}`,
    `https://app.t3.codes/threads/${envId}/a%2fb`,
    `https://app.t3.codes/threads/${envId}/a%5cb`,
    `https://app.t3.codes/threads/${envId}/a%00b`,
    `${origin}/settings/general`,
    `${origin}/api/threads`,
    `${origin}/draft/abc-123`,
    `${origin}/pair/token`,
    'javascript:alert(1)',
    'file:///threads/a/b',
    'obsidian://open?vault=test',
    ` https://app.t3.codes/threads/${envId}/${threadId}`,
  ];
  for (const url of rejected) {
    assert.equal(parseThreadUrl(url, origin), null, `expected rejection for ${url}`);
  }
});

test('formatObsidianThreadLink formats Markdown links and round-trips with parseThreadUrl', () => {
  const ref = {
    environmentId: 'a3e15b91-4469-48c9-a595-7d9031003099',
    threadId: '77f859c9-4b68-4d72-83bd-8eb2805a665a',
  };
  const formatted = formatObsidianThreadLink(ref, 'Fix [login] *bug*\nnow');
  assert.equal(
    formatted,
    `[Fix \\[login\\] \\*bug\\* now](${HOSTED_T3_ORIGIN}/threads/${ref.environmentId}/${ref.threadId})`,
  );
  const extracted = markdownLinkAtOffset(formatted, 4);
  assert.equal(extracted, `${HOSTED_T3_ORIGIN}/threads/${ref.environmentId}/${ref.threadId}`);
  const parsed = parseThreadUrl(extracted!, 'http://127.0.0.1:3773');
  assert.deepEqual(parsed, {
    environmentId: ref.environmentId,
    threadId: ref.threadId,
    route: `/${ref.environmentId}/${ref.threadId}`,
    hosted: true,
  });

  // Empty title falls back to bare URL.
  assert.equal(
    formatObsidianThreadLink(ref, '   '),
    `${HOSTED_T3_ORIGIN}/threads/${ref.environmentId}/${ref.threadId}`,
  );
  // Custom server origin.
  assert.equal(
    formatObsidianThreadLink({ environmentId: 'env.1', threadId: 't:2' }, 'Demo', 'http://127.0.0.1:3773'),
    '[Demo](http://127.0.0.1:3773/threads/env%2E1/t%3A2)',
  );
});

test('markdownLinkAtOffset extracts Markdown, autolink, and bare URLs at cursor/click offsets', () => {
  const url = 'https://app.t3.codes/threads/env-1/thread-1';
  const md = `See [Thread \\[1\\]](${url}) for details.`;
  assert.equal(markdownLinkAtOffset(md, md.indexOf('Thread')), url);
  assert.equal(markdownLinkAtOffset(md, md.indexOf(')') + 1), url);
  assert.equal(markdownLinkAtOffset(md, 0), null);
  assert.equal(markdownLinkAtOffset(md, md.length), null);

  const angled = `Check [Thread](<${url}>)!`;
  assert.equal(markdownLinkAtOffset(angled, angled.indexOf('Thread')), url);

  const auto = `Link <${url}>.`;
  assert.equal(markdownLinkAtOffset(auto, auto.indexOf('https')), url);

  const bare = `Open ${url}.`;
  assert.equal(markdownLinkAtOffset(bare, bare.indexOf('threads')), url);
});

test('registerThreadLinkClicks intercepts Reading View and Live Preview thread URLs without hijacking unrelated clicks', () => {
  class FakeElement {
    constructor(
      public attrs: Record<string, string> = {},
      public classes: string[] = [],
      public parent: FakeElement | null = null,
      public textContent = '',
    ) {}
    matches(selector: string): boolean {
      return selector.split(',').map(s => s.trim()).some(part => {
        if (part === 'a[href]') return this.attrs.href !== undefined;
        if (part.startsWith('.')) return this.classes.includes(part.slice(1));
        return false;
      });
    }
    closest(selector: string): FakeElement | null {
      let cur: FakeElement | null = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parent;
      }
      return null;
    }
    getAttribute(name: string) {
      return this.attrs[name] ?? null;
    }
  }

  let clickHandler: ((event: any) => void) | undefined;
  const opened: string[] = [];
  const threadUrl = 'https://app.t3.codes/threads/a3e15b91-4469-48c9-a595-7d9031003099/77f859c9-4b68-4d72-83bd-8eb2805a665a';
  const mdLine = `Note about [My Thread](${threadUrl}) here`;
  const cmEditorRoot = new FakeElement({}, ['cm-editor']);
  const mdView = new FakeMarkdownView(
    { contains: (node: unknown) => node instanceof FakeElement && node.closest('.cm-editor') === cmEditorRoot },
    {
      cm: {
        posAtCoords: () => mdLine.indexOf('My Thread'),
        state: { doc: { lineAt: () => ({ from: 0, text: mdLine }) } },
      },
    },
  );
  const plugin: any = {
    settings: { origin: 'http://127.0.0.1:3773' },
    app: { workspace: { getLeavesOfType: () => [{ view: mdView }] } },
    registerDomEvent: (_doc: unknown, _event: string, cb: (event: any) => void) => {
      clickHandler = cb;
    },
    openThreadUrl: async (url: string) => {
      opened.push(url);
      return true;
    },
  };
  const doc: any = { defaultView: { Element: FakeElement } };
  registerThreadLinkClicks(plugin, doc);
  assert.ok(clickHandler);

  const fire = (target: FakeElement, init: Partial<MouseEvent> = {}) => {
    let prevented = false;
    let stopped = false;
    clickHandler!({
      button: 0,
      defaultPrevented: false,
      ctrlKey: false,
      metaKey: false,
      clientX: 10,
      clientY: 10,
      target,
      preventDefault: () => { prevented = true; },
      stopImmediatePropagation: () => { stopped = true; },
      ...init,
    });
    return { prevented, stopped };
  };

  // Reading view anchor with thread URL -> intercepted.
  const readingAnchor = new FakeElement({ href: threadUrl }, ['external-link']);
  assert.deepEqual(fire(readingAnchor), { prevented: true, stopped: true });
  assert.deepEqual(opened, [threadUrl]);

  // Reading view anchor with normal external URL -> not intercepted.
  const externalAnchor = new FakeElement({ href: 'https://example.com/docs' }, ['external-link']);
  assert.deepEqual(fire(externalAnchor), { prevented: false, stopped: false });

  // Click inside .t3-code-workspace -> not intercepted.
  const workspaceEl = new FakeElement({}, ['t3-code-workspace']);
  const insideWorkspace = new FakeElement({ href: threadUrl }, [], workspaceEl);
  assert.deepEqual(fire(insideWorkspace), { prevented: false, stopped: false });

  // Live Preview plain click on .cm-link -> not intercepted (cursor edit).
  const cmLink = new FakeElement({}, ['cm-link'], cmEditorRoot);
  assert.deepEqual(fire(cmLink), { prevented: false, stopped: false });

  // Live Preview Cmd/Ctrl+click on .cm-link -> intercepted.
  assert.deepEqual(fire(cmLink, { ctrlKey: true }), { prevented: true, stopped: true });
  assert.deepEqual(opened, [threadUrl, threadUrl]);

  // Live Preview plain click on .external-link icon -> intercepted.
  const cmExternalIcon = new FakeElement({}, ['external-link'], cmEditorRoot);
  assert.deepEqual(fire(cmExternalIcon), { prevented: true, stopped: true });
  assert.deepEqual(opened, [threadUrl, threadUrl, threadUrl]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { buildSync } from 'esbuild';
import { localClientPath, type attachLocalClient } from '../src/client-session';

const nativeRequire = createRequire(import.meta.url);
const sessionBundle = buildSync({
  entryPoints: ['src/client-session.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
}).outputFiles[0].text;
test('local client routing separates UI files from server APIs, previews, uploads and authentication', () => {
  const local=(path:string)=>localClientPath(new URL('http://127.0.0.1:3773'+path));
  for(const path of ['/','/pair?token=fixture','/settings/providers','/draft/d1','/12345678-1234-1234-1234-123456789abc/t1']) assert.equal(local(path),'index.html');
  assert.equal(local('/assets/main.js'),'assets/main.js');
  assert.equal(local('/fonts/inter.woff2'),'fonts/inter.woff2');
  for(const path of ['/api/attachments','/.well-known/t3/environment','/oauth/token','/ws','/api/preview/session','/assets/x%2Fy.js','/assets/a%5Cb.js']) assert.equal(local(path),null);
});

function sessionFixture(stale = false) {
  let intercepted = stale;
  let registrations = 0;
  let removals = 0;
  let beforeRemoval: (() => Promise<void>) | undefined;
  const protocol = {
    interceptBufferProtocol() {
      registrations++;
      if (intercepted) return false;
      intercepted = true;
      return true;
    },
    async uninterceptProtocol() {
      removals++;
      await beforeRemoval?.();
      intercepted = false;
    },
  };
  const electron = {
    remote: { session: { fromPartition: () => ({ protocol, fetch: async () => new Response('server') }) } },
  };
  const filesystem = { ...nativeRequire('node:fs/promises'), realpath: async (path: string) => path };
  const mockRequire = (name: string) => {
    if (name === 'electron') return electron;
    if (name === 'node:fs/promises') return filesystem;
    return nativeRequire(name);
  };
  const module = { exports: {} as { attachLocalClient: typeof attachLocalClient } };
  new Function('require', 'module', 'exports', sessionBundle)(mockRequire, module, module.exports);
  return {
    attach: () => module.exports.attachLocalClient('persist:test', 'http://127.0.0.1:3773', process.cwd()),
    delayRemoval: (callback: () => Promise<void>) => { beforeRemoval = callback; },
    stats: () => ({ intercepted, registrations, removals }),
  };
}

test('a session left intercepted by an unloaded renderer recovers on connect', async () => {
  const fixture = sessionFixture(true);
  const release = await fixture.attach();
  assert.deepEqual(fixture.stats(), { intercepted: true, registrations: 2, removals: 1 });
  await release();
  assert.equal(fixture.stats().intercepted, false);
});

test('reconnect waits for asynchronous protocol removal', async () => {
  const fixture = sessionFixture();
  const release = await fixture.attach();
  let finish!: () => void;
  const waitForFinish = new Promise<void>(resolve => { finish = resolve; });
  fixture.delayRemoval(() => waitForFinish);
  const releasing = release();
  const attaching = fixture.attach();
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(fixture.stats(), { intercepted: true, registrations: 1, removals: 1 });
  } finally {
    finish();
    await releasing;
  }
  const nextRelease = await attaching;
  assert.equal(fixture.stats().intercepted, true);
  await nextRelease();
});

test('concurrent views share a handler and duplicate release keeps the other view connected', async () => {
  const fixture = sessionFixture();
  const [first, second] = await Promise.all([fixture.attach(), fixture.attach()]);
  await Promise.all([first(), first()]);
  assert.deepEqual(fixture.stats(), { intercepted: true, registrations: 1, removals: 0 });
  await second();
  assert.deepEqual(fixture.stats(), { intercepted: false, registrations: 1, removals: 1 });
});

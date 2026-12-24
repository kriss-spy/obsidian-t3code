import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { copyFile, mkdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { build } from 'esbuild';

// Only release metadata and archive contents are fixtures. The installed plugin,
// requestUrl transport, checksum validation, installer, and views are production code.
export async function componentFixture(directory) {
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const files = {
    core: {'index.html': '<h1>CI component client</h1>', 'obsidian-host-client.json': '{}', 'obsidian-extra-fonts.css': '/* System fonts */'},
    fonts: {'fonts/ci.woff2': 'CI font fixture', 'obsidian-extra-fonts.css': '/* CI extra fonts */'},
  };
  const archives = Object.fromEntries(Object.entries(files).map(([kind, contents]) => [kind, gzipSync(JSON.stringify({
    version: 'ci', kind, files: Object.entries(contents).map(([path, data]) => ({path, data: Buffer.from(data).toString('base64'), sha256: hash(data)})),
  }))]));
  const requests = [];
  const server = createServer((request, response) => {
    const kind = request.url === '/core.json.gz' ? 'core' : request.url === '/fonts.json.gz' ? 'fonts' : undefined;
    if (!kind) { response.writeHead(404); response.end(); return; }
    requests.push(kind);
    response.writeHead(200, {'Content-Type': 'application/octet-stream'});
    response.end(archives[kind]);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const assets = Object.fromEntries(Object.entries(archives).map(([kind, bytes]) => [kind, {
      version: 'ci', kind, url: `${origin}/${kind}.json.gz`, sha256: hash(bytes), bytes: bytes.length,
    }]));
    await mkdir(directory, {recursive: true});
    await Promise.all(['manifest.json', 'styles.css'].map(file => copyFile(file, path.join(directory, file))));
    await build({entryPoints: ['src/main.ts'], outfile: path.join(directory, 'main.js'), bundle: true,
      platform: 'node', format: 'cjs', target: 'es2022', external: ['obsidian', 'electron'],
      plugins: [{name: 'ci-component-release', setup(build) {
        build.onLoad({filter: /[\\/]component-release\.ts$/}, () => ({contents: `export const COMPONENT_ASSETS = ${JSON.stringify(assets)};`, loader: 'ts'}));
      }}],
    });
    return {origin, requests, close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))};
  } catch (error) { server.close(); throw error; }
}

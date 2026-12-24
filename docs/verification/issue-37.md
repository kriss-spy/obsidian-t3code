# Issue 37: component download with restored background tabs

Verified on Windows in the running `cloudnotes` vault on 2026-12-24 (Obsidian 1.14.5).

The issue screenshot reports `r.view.disconnect is not a function`. Obsidian returns restored background T3 leaves from `getLeavesOfType`, even when their view is still a `DeferredView`. That placeholder does not implement T3 lifecycle methods.

Plugin-wide component installation, removal, reconnect, reset, appearance, alias invalidation, and unload now operate on initialized `T3View` instances. Deferred tabs stay unloaded and connect through their normal lifecycle when opened.

Live verification:

- Installed the built `main.js` in `cloudnotes/.obsidian/plugins/threecode/` and reloaded with a Markdown tab active.
- Confirmed the restored T3 leaf had `isDeferred: true` and no `disconnect` method.
- Ran the production core download. It completed with `componentsInstalled: true` and `Required files are installed.`, while the T3 leaf remained deferred.
- Opened the T3 tab. It became non-deferred, created its webview, and reported `Connected to standard T3. Pair to verify local vault access.`
- Developer error and error-level console capture were empty.

Automated verification:

- Build and 21 focused component/settings/workspace tests passed.
- Full suite: 150 passed, 1 skipped, 2 failed because Windows denied symlink creation (`EPERM`) in existing folder-action and navigation tests.
- Regression coverage includes core/font installation and deletion with mixed initialized and deferred leaves, reconnecting initialized views, leaving deferred leaves unloaded, and safe unload.

## Real Obsidian CI regression (2026-12-25)

The existing real Obsidian CI matrix now runs the restored-tab download scenario on Windows, macOS, and Linux for both `earliest` and `latest` app versions. The runner stages production plugin source with fixture release metadata and serves small, checksummed archives over loopback HTTP; it does not mock workspace leaves, the download transport, or installation.

The scenario opens T3, switches to Markdown, disables and enables the plugin, and requires Obsidian to restore the T3 leaf as a real deferred placeholder without `disconnect`. It clicks both settings download buttons, verifies installed files and receipts, checks that downloads leave the tab deferred, and then opens the restored tab and verifies that connection proceeds beyond component validation. Both HTTP archive requests must reach the fixture server.

Local Windows runs passed on Obsidian 1.13.4 and 1.16.2, and the build passed. Restoring the old unguarded disconnect loop in the staged test plugin made this scenario fail with `Core download must succeed with a deferred T3 tab: leaf.view.disconnect is not a function`. The temporary mutation was removed after verification.

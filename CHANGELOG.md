# Changelog

## 0.4.1

- Fix required-file and optional-font downloads failing with `disconnect is not a function` when T3 tabs are restored in the background (#37).
- Handle deferred T3 tabs safely during component deletion, reconnect, connection reset, appearance updates, alias refresh, and plugin unload.
- Add real Obsidian CI coverage for downloading components with restored background tabs across Windows, macOS, and Linux.
- Reuse existing `components-0.4.0` files. No component re-download is required if they are already installed.

## 0.4.0

- Update the embedded T3 client to upstream `v0.1.17` (`7d83e0cad934e53da313b1e4e410695d9706669d`), packaged under `components-0.4.0`.
- Fix severe typing lag in the embedded `v0.1.17` composer caused by re-entrant synchronous draft storage flushes.
- Add **Obsidian** to the top-bar **Open** menu and file context menus for all local vault files with a registered Obsidian viewer (Markdown, PDFs, images, audio/video, Canvas, Bases, and plugin-registered viewers) (#31).
- Open T3 thread URLs (`https://app.t3.codes/threads/...` and configured server-origin thread URLs) directly inside the Obsidian T3 Code tab, and add a **Copy Markdown link** action to the thread context menu (#30).
- Add a **Shared tab group beside T3** placement option so opening multiple notes reuses one sibling tab group beside T3 (#35).
- Change **Add current note to T3** to insert a T3 file-mention link instead of pasting the entire note body, using canonical paths so nested projects and worktrees resolve the exact note (#36).
- Format **Add selection to T3** with a linked `Source:` header and `<selection>` boundaries.
- Fix Obsidian theme palette mapping for citation highlights, settings switches, and composer surfaces (#33, #34).
- Block remote linked-thread views and unscoped thread metadata lookups inside the embedded vault workspace, and handle deleted/unavailable thread routes cleanly.
- After updating the plugin, select **Download necessary files** in T3 Code settings to install `components-0.4.0`.

## 0.3.2

- Fix Ctrl-click and Cmd-click opening Markdown at the wrong line while a new Obsidian editor loads.
- Respect the configured split placement for Ctrl-click and Cmd-click Markdown opens and folder notes.
- Copy rendered formulas with Obsidian-compatible `$...$` and `$$...$$` delimiters.
- Fix delayed zoom updates when reduced motion is enabled by disabling unintended transitions across the embedded T3 interface.
- Remember Obsidian as the main “Open in” button choice for supported Markdown files. Opening other file types or folders preserves the choice. Selecting another editor replaces it.
- Keep the Obsidian editor menu accessible when the connection lacks permission to open host editors.
- Download the updated T3 client from `components-0.3.2`. After updating the plugin, download necessary files in its settings.

## 0.3.1

- Fix opening T3 Code when an Obsidian reload leaves the previous client session registered.
- Wait for session cleanup before reconnecting. Existing 0.3.0 components work with this release.

## 0.3.0

- Support desktop Obsidian 1.13.4 and add earliest/latest runtime checks across Linux, Windows, and macOS CI. Pin matching installers and bound runtime checks.
- Fix link and image reference drops from Obsidian reading mode.

- Configure Ctrl+click and Cmd+click folder actions: native T3 behavior, Obsidian file explorer, an existing folder note, Notebook Navigator, or File Tree Alternative. Native behavior remains the default.
- Resolve folder actions against canonical local vault paths. Disable unavailable integrations in settings and check availability again on click.
- Configure folder-note filenames, with `{folder}.md` as the default. Missing notes produce a notice without creating files.
- Group settings into Connection, Notes and folders, Composer, Appearance, and Help and resources.
- Prevent font flicker when switching settings categories by installing replacement CSS before removing active CSS and skipping unchanged styles.
- Package adapter `obsidian-host-v1.11` and pin component downloads to `components-0.3.0`.

## 0.2.0

- Edit composer drafts in temporary Obsidian notes with native Return and Cancel actions. Preserve attachments and detect composer conflicts.
- Optionally format draft wikilinks as T3 file mentions on return. Preserve exact draft text by default.
- Follow Obsidian theme colors and light or dark appearance through the generated Obsidian theme. Keep font following independent.
- Map Obsidian interface, text, and monospace fonts to T3 controls, chat and composer, and code and terminal.
- Add settings controls to delete required components or optional fonts.
- Restore guest keyboard focus when activating the T3 tab.
- Package both component downloads for 0.2.0 and refresh the packaged-client verification checksum.

- Preserve the mounted T3 chat when switching back from an Obsidian note. Check the live connection without restarting session subscriptions.
- Return keyboard focus to Obsidian on unused Escape. Preserve T3 menus, dialogs, suggestions, and terminal Escape handling.

## 0.1.2

- Keep the active note unchanged when dragging files or folders outside the T3 composer.
- Preserve reference drops into a visible T3 composer.
- Address plugin review findings in element creation, command labels, CSS, and manifest text.
- Include macOS local vault verification and the cross-platform client from the verified 0.1.1 source.

## 0.1.1

- Publish the normal Obsidian plugin files separately from downloadable components.
- Add settings buttons for required components and optional Inter and terminal symbol fonts.
- Warn about missing or damaged required files and support downloading repairs.
- Load the embedded client from the plugin's own folder.
- Connect to a standard T3 server without patching its installation or changing its normal interface.
- Verify local filesystem access through T3's authenticated file-reading API.
- Remove Office previews and bundled 3D device models from the embedded client.

Tested with Linux, Obsidian 1.15.1, and T3 0.1.11 with orchestration protocol 2.

## 0.1.0 (unreleased)

- Host the pinned T3 workspace inside desktop Obsidian on Linux.
- Filter session navigation by canonical vault membership.
- Open original Markdown files, add explicit note context, search aliases, and open folder projects.
- Preserve immediate draft edits across reconnect, tab closure, and plugin reload.
- Keep excess scope requests pending until capacity becomes available.
- Preserve workspace tabs and discard superseded font styles.
- Reset view routes when changing or resetting connections.
- Route HTTP/HTTPS system-browser actions through the checked Obsidian host operation.
- Label the native editor action “Obsidian” and add a gem icon in both file menus.
- Add an MIT license, compatibility mapping, candidate metadata, and package checksums.

The 0.1.0 candidate was superseded by the releases above. See `docs/release-readiness.md` for current publication requirements.

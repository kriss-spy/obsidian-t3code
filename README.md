# threecode

Threecode brings your T3 Code workspace into Obsidian. Work with agents alongside your notes, add vault context to a prompt, and open Markdown files in Obsidian's editor.

[Watch the early demo on YouTube](https://youtu.be/K0_4F2DAwRs)

![T3 Code running in an Obsidian tab beside the vault file explorer](docs/images/01-workspace.png)

## Features

| Demo                                                                                                                                                              | Description                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [<img src="docs/images/02-note-and-folder-context.png" alt="A T3 draft with note and folder references" width="360">](docs/images/02-note-and-folder-context.png) | **Add notes and folders to your prompt.** Drag notes and folders from Obsidian's file explorer into composer. Use **Add current note to T3** to insert a link to the active note, or **Add selection to T3** to include selected text, including unsaved edits. |
| [<img src="docs/images/03-open-in-obsidian.png" alt="The Obsidian option in T3's file-preview editor menu" width="360">](docs/images/03-open-in-obsidian.png)     | **Open files in Obsidian.** Use **Open in Obsidian** from T3's file actions, or `Ctrl/Cmd-click` a Markdown file.                                                                                                      |
| [<img src="docs/images/04-native-obsidian-editor.png" alt="The Product brief note open in Obsidian" width="360">](docs/images/04-native-obsidian-editor.png)      | **Keep editing in Obsidian.** Work with the original note using Obsidian's properties, internal links, and reading view.                                                                                               |
| [<img src="docs/images/05-alias-search.png" alt="Searching for customer voice finds Audience research by alias" width="360">](docs/images/05-alias-search.png)    | **Find notes by alias.** Search by filename or an alias from the note's Obsidian properties. Alias matches point to the original note.                                                                                 |

### Follow Obsidian colors

Enable **Follow Obsidian theme** in the plugin settings to use your resolved Obsidian colors and light or dark appearance in T3. Selecting the generated **Obsidian** theme in T3, or enabling the plugin toggle, resumes following. **Follow Obsidian fonts** is independent. It maps the interface font to T3 controls, the text font to chat and composer, and the monospace font to code and terminal. Font sizes stay in T3.

### Keep sessions focused on your vault

The embedded workspace shows sessions whose working directories belong to the current vault.

Besides T3 Code default, you can set **Ctrl+click folder action** to reveal a folder in Obsidian’s file explorer, open its folder note, or reveal it in [Notebook Navigator](https://github.com/johansan/notebook-navigator) or [File Tree Alternative](https://github.com/ozntel/file-tree-alternative). `Cmd+click` uses the same setting.

Press `Escape` when no T3 interaction needs it to return keyboard focus to Obsidian. `Ctrl/Cmd+P` then opens Obsidian's command palette.

### Edit a composer draft in Obsidian

Select **Edit composer draft in Obsidian** from the T3 tab's header action or the command palette.
Use Obsidian's normal editor, wikilink completion, and editor commands.

Click **Return draft to T3 Code** in the temporary note's header or **More options** menu to update the originating composer. The same command is available in the command palette.

Enable **Format draft links on return** in the plugin settings to convert wikilinks into T3 file mentions.
Formatting uses full filenames, including extensions, as link labels so T3 can highlight them.

Click or run **Cancel draft editing** from the note header or menu to keep the composer unchanged and delete the temporary note.

## Requirements

- Desktop Obsidian 1.13.4 or later.
- An existing local Windows, macOS, or Linux T3 server using orchestration protocol 2, running on the same computer and operating system as Obsidian.
- Internet access to download the plugin's required components during setup.

The embedded client targets T3 0.1.17. Local vault verification was tested on Windows with Obsidian 1.14.5, on Linux with Obsidian 1.15.1, and in a macOS 26.5.2 Intel VM with Obsidian 1.15.1. Windows Obsidian with a T3 server in WSL is not supported; run T3 natively on Windows so both applications use the same paths. Future incompatible T3 API changes may require a plugin update.

## Installation

### Install the plugin manually

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/kriss-spy/obsidian-t3code/releases/latest).
2. Create the folder `<vault>/.obsidian/plugins/threecode/`.
3. Copy the three files into that folder.
4. Reload Obsidian.
5. Enable **threecode** under **Settings → Community plugins**.

### Connect to T3

1. Open **Settings → threecode**.
2. Select **Download necessary files**.
3. Complete T3's pairing flow in the workspace. You can also open it later with **Open T3 Code** from the command palette or its ribbon icon.

If your vault has no T3 project, select **Use vault folder** to get started.

The plugin connects to the T3 server you already run. It does not install, patch, start, or stop the server. Configure your agents in T3.

## Downloaded components

**Download necessary files** installs the embedded T3 interface inside the plugin's folder. Downloads come from this repository's GitHub releases, with checksums pinned in the plugin. Once installed, these components work with your local server without another download.

**Download extra fonts** optionally installs Inter and terminal symbol fonts. System fonts are used by default. Fonts needed for mathematical notation are included in the required download.

PDF, code, and Markdown previews are available. Office document previews and bundled device models are excluded. You can still save those files and open them in another application.

## Development

Install dependencies with `npm ci`, run tests with `npm test`, and build with `npm run build`.

The embedded client uses a pinned upstream revision and the client-only patch under `upstream/`. See the [development installation guide](docs/development-install.md) for setup details.

## License

[MIT](LICENSE). T3 Code and bundled components retain their respective licenses and notices.

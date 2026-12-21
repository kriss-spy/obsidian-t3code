import path from 'node:path';
import { electronHost } from './electron-host';
import { ItemView, Notice, requestUrl, type WorkspaceLeaf, type ViewStateResult } from 'obsidian';
import type T3Plugin from './main';
import { compatibility, parseDescriptor, partitionFor, savedTarget, serverOrigin } from './connection';
import { attachLocalClient } from './client-session';
import { verifySharedFilesystem } from './local-proof';
import { HostSession } from './host-contract';
import { HostBridge } from './host-bridge';
import { createGuest, type Guest } from './guest';
import { attachEscapeFocus } from './escape-focus';
import { readObsidianTheme } from './theme';
import { readObsidianFontCSS } from './fonts';
import { parseThreadUrl, type ParsedThreadUrl } from './thread-links';
export const VIEW_TYPE = 't3-code-workspace';
export class T3View extends ItemView {
  private guest?: Guest;
  private bridge?: HostBridge;
  private environmentId?: string;
  private generation = 0;
  private route = '/';
  private cleanup: Array<() => void> = [];
  private connecting?: Promise<void>;
  private cssKey?: string;
  private fontCSS?: string;
  private appearanceGeneration = 0;
  private themeReady = false;
  private themeRevision = 0;
  private themeTimer?: number;
  constructor(leaf: WorkspaceLeaf, private plugin: T3Plugin) { super(leaf); }
  onload() {
    super.onload();
    this.addAction('square-pen','Edit composer draft in Obsidian',() => {
      void this.editDraft().catch(error => new Notice(String(error),10000));
    });
    this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => {
      if (leaf === this.leaf) this.guest?.focus();
    }));
  }
  getViewType() { return VIEW_TYPE; }
  getDisplayText() { return 'T3 Code'; }
  getIcon() { return 'terminal'; }
  getState() { return { target: savedTarget(this.route, this.plugin.settings.origin) }; }
  async setState(state: unknown, result: ViewStateResult) {
    if (state && typeof state === 'object' && 'target' in state) this.route = savedTarget(state.target, this.plugin.settings.origin);
    await super.setState(state, result);
    await this.connect();
  }
  async onOpen() { this.route = this.plugin.settings.target; await this.connect(); }
  async onClose() { this.disconnect(); }
  resetTarget() { this.route = '/'; }
  disconnect() {
    ++this.generation;
    ++this.appearanceGeneration;
    this.themeReady = false;
    (this.contentEl.ownerDocument.defaultView ?? window).clearTimeout(this.themeTimer);
    for (const fn of this.cleanup.splice(0)) fn();
    this.bridge?.close();
    this.bridge = undefined;
    this.environmentId = undefined;
    this.guest?.remove();
    this.contentEl.removeClass('t3-code-workspace-connected');
    this.guest = undefined;
    this.cssKey = undefined;
    this.fontCSS = undefined;
  }
  connect(transientURL?: string, expectedEnvironmentId?: string): Promise<void> {
    const task = this.connectOnce(transientURL, expectedEnvironmentId);
    this.connecting = task;
    return task;
  }
  private async connectOnce(transientURL?: string, expectedEnvironmentId?: string) {
    this.disconnect();
    const generation = this.generation;
    const hostWindow = this.contentEl.ownerDocument.defaultView ?? window;
    const current = () => generation === this.generation;
    this.contentEl.empty();
    this.contentEl.addClass('t3-code-workspace');
    this.contentEl.createEl('p', { text: 'Checking T3 compatibility…' });
    let origin = this.plugin.settings.origin;
    try {
      origin = serverOrigin(origin);
      const initialMissing = await this.plugin.checkComponents();
      if (!current()) return;
      if (initialMissing) throw new Error(initialMissing);
      const response = await requestUrl({ url: origin + '/.well-known/t3/environment', throw: false });
      if (!current()) return;
      if (response.status !== 200) throw new Error('T3 descriptor unavailable.');
      const descriptor = parseDescriptor(response.json);
      if (!compatibility(descriptor).supported) throw new Error(compatibility(descriptor).message);
      if (expectedEnvironmentId && descriptor.environmentId !== expectedEnvironmentId) {
        throw new Error('This T3 thread belongs to a different T3 environment.');
      }
      this.environmentId = descriptor.environmentId;
      const releaseClient = await attachLocalClient(partitionFor(this.plugin.vaultRoot, origin), origin, this.plugin.componentDirectory);
      if (!current()) { await releaseClient(); return; }
      this.cleanup.push(() => { void releaseClient(); });
      const status = {message:'Connected to standard T3. Pair to verify local vault access.'};
      this.plugin.diagnostic = status.message;
      const target = new URL(transientURL ?? this.route, origin);
      if (target.origin !== origin) throw new Error('T3 navigation left the verified server.');
      target.searchParams.set('obsidian-host', '1');
      const guest = createGuest(this.contentEl.ownerDocument, partitionFor(this.plugin.vaultRoot, origin), target.href);
      guest.classList.add('t3-code-pending');
      this.guest = guest;
      const session = new HostSession(this.plugin.vaultRoot, descriptor.environmentId);
      const bridge = new HostBridge(guest, origin, session, request => this.plugin.openFile(request, descriptor.environmentId, () => current() && (request.route === undefined || new URL(guest.getURL()).pathname === request.route), this.leaf), async route => {if(current()) await electronHost().shell.openExternal(origin + route);}, message => {if(current()) this.plugin.diagnostic = status.message + ' ' + message;}, request => this.plugin.aliases.search(this.plugin.vaultRoot, request.cwd, request.query, request.entries, request.limit), token => this.plugin.referenceDrags.consume(token, this.plugin.vaultRoot), async url => { if (!current()) throw new Error('The T3 view changed.'); const thread = parseThreadUrl(url, origin); if (thread && thread.environmentId === descriptor.environmentId) { await this.openThread(thread); return; } try { await electronHost().shell.openExternal(url); } catch (error) { new Notice('Could not open the link in the system browser.'); throw error; } }, request => this.plugin.canOpenFile(request.path, descriptor.environmentId));
      this.bridge = bridge;
      const navigate = (event: Event) => {
        if (!current()) return;
        const url = (event as Event & {url?: string}).url;
        this.disconnect();
        if (!url || new URL(url).origin !== origin) { this.showUnavailable('Navigation left the verified T3 server.', origin); return; }
        // Removing the old guest prevents pairing redirects from rendering an unscoped document.
        void this.connect(url);
      };
      const gone = () => { if(current()) {this.disconnect();this.showUnavailable('The T3 guest stopped. Reconnect to resume.', origin);} };
      const routeChanged = (event: Event) => {
        if (!current()) return;
        const url = (event as Event & {url?:string}).url;
        if (!url) return;
        const route = savedTarget(url, origin);
        if (route === '/' && new URL(url).pathname !== '/') return;
        this.route = route;
        this.plugin.settings.target = this.route;
        void this.plugin.saveSettings();
      };
      guest.addEventListener('will-navigate', navigate);
      guest.addEventListener('render-process-gone', gone);
      guest.addEventListener('did-navigate-in-page', routeChanged);
      this.cleanup.push(() => guest.removeEventListener('will-navigate', navigate), () => guest.removeEventListener('render-process-gone', gone), () => guest.removeEventListener('did-navigate-in-page', routeChanged));
      this.contentEl.empty();
      this.contentEl.appendChild(guest);
      this.contentEl.addClass('t3-code-workspace-connected');
      await new Promise<void>((resolve, reject) => {
        const timer = hostWindow.setTimeout(() => reject(new Error('T3 guest loading timed out.')), 15000);
        const ready = () => { hostWindow.clearTimeout(timer); resolve(); };
        guest.addEventListener('dom-ready', ready, {once:true});
        this.cleanup.push(() => { hostWindow.clearTimeout(timer);guest.removeEventListener('dom-ready', ready);resolve(); });
      });
      if (!current()) return;
      await bridge.initialize();
      if (!current()) return;
      this.cleanup.push(attachEscapeFocus(guest, this.contentEl, current));
      this.themeReady = true;
      const observer = new MutationObserver(() => { void this.syncAppearance(); });
      observer.observe(this.contentEl.ownerDocument.body,{attributes:true,attributeFilter:['class','style']});
      this.cleanup.push(()=>observer.disconnect());
      guest.classList.remove('t3-code-pending');
      let localVerified = false;
      let verifying = false;
      const verify = async () => {
        if (localVerified || verifying || !current()) return;
        verifying = true;
        try {
          if (!await bridge.localConnectionReady()) return;
          await verifySharedFilesystem(path.join(this.plugin.vaultRoot,this.app.vault.configDir), (file, machineFile) => bridge.readLocalProof(file, machineFile));
          if (!current()) return;
          await bridge.confirmLocal();
          localVerified = true;
          status.message = 'Connected to standard T3 ' + descriptor.serverVersion + '. Local vault access verified.';
          this.plugin.diagnostic = status.message;
        } catch (error) {
          if (current()) { this.disconnect(); this.showUnavailable(error instanceof Error ? error.message : 'Local T3 verification failed.',origin); }
        } finally { verifying = false; }
      };
      const timer = hostWindow.setInterval(() => {
        void bridge.themeStatus().then(state=>{
          if(current() && state)void this.plugin.themeFollowingChanged(state.token,state.following,state.requested);
        }).catch(error=>{if(current())this.plugin.diagnostic=String(error);});
        if (!localVerified) { void verify(); return; }
        void bridge.poll().catch(() => {
          if(current()) {this.disconnect();this.showUnavailable('T3 host integration disconnected. Reconnect to resume.', origin);}
        });
      },100);
      this.cleanup.push(() => hostWindow.clearInterval(timer));
      void verify();
      await this.syncAppearance();
      if (current()) guest.classList.remove('t3-code-pending');
    } catch (error) {
      if (!current()) return;
      this.disconnect();
      this.plugin.diagnostic = error instanceof Error ? error.message : 'T3 connection failed.';
      this.showUnavailable(this.plugin.diagnostic, origin);
    }
  }
  async prepareReferenceDrop(token: string, expectedRoute: string = this.getState().target, text?: string) {
    const bridge = this.bridge, guest = this.guest, generation = this.generation;
    if (!bridge || !guest) return null;
    if(this.getState().target!==expectedRoute)return null;
    const visibleBox = guest.getBoundingClientRect();
    if (visibleBox.width<=0 || visibleBox.height<=0) return null;
    const hostWindow=this.contentEl.ownerDocument.defaultView ?? window;
    let target=await bridge.referenceDropTarget();
    for(let attempt=0;!target && attempt<20;attempt++){
      if(generation!==this.generation || this.getState().target!==expectedRoute)return null;
      await new Promise<void>(resolve=>hostWindow.setTimeout(resolve,25));
      target=await bridge.referenceDropTarget();
    }
    if(target?.route!==expectedRoute)return null;
    if (!target || generation !== this.generation || this.getState().target!==expectedRoute || bridge !== this.bridge || guest !== this.guest) return null;
    const box = guest.getBoundingClientRect();
    if (box.width<=0 || box.height<=0) return null;
    const scaleX = box.width / target.viewport.width, scaleY = box.height / target.viewport.height;
    const zone = this.contentEl.ownerDocument.createDocumentFragment().createDiv({
      cls: 't3-code-reference-drop', text: 'Drop reference into T3',
    });
    const values = {left:box.x+target.rect.x*scaleX,top:box.y+target.rect.y*scaleY,width:target.rect.width*scaleX,height:target.rect.height*scaleY};
    for (const [key,value] of Object.entries(values)) zone.style.setProperty('--t3-drop-'+key,value+'px');
    this.contentEl.ownerDocument.body.appendChild(zone);
    const cancel = () => {zone.remove();const index=this.cleanup.indexOf(cancel);if(index>=0)this.cleanup.splice(index,1);};
    this.cleanup.push(cancel);
    return {element:zone,cancel,complete:async()=>{
      cancel();
      if (generation !== this.generation || bridge !== this.bridge) throw new Error('The T3 target changed. References were not added.');
      if(text !== undefined) await bridge.appendDropText(text,target);
      else await bridge.appendReferences(token,target);
      await this.app.workspace.revealLeaf(this.leaf);
      this.app.workspace.setActiveLeaf(this.leaf,{focus:true});
      guest.focus();
    }};
  }
  async openProject(directory: string) { await this.connecting; if (!this.bridge) throw new Error('Connect to a supported T3 server first.'); await this.bridge.openProject(directory); this.guest?.focus(); }
  async openThread(target: ParsedThreadUrl) {
    await this.connecting;
    if (this.environmentId && target.environmentId !== this.environmentId) {
      throw new Error('This T3 thread belongs to a different T3 environment.');
    }
    if (this.bridge && this.guest) {
      const navigated = await this.bridge.openThread(target.environmentId, target.threadId);
      if (navigated) {
        const next = savedTarget(target.route, this.plugin.settings.origin);
        if (next !== '/' || target.route === '/') {
          this.route = next;
          this.plugin.settings.target = next;
          void this.plugin.saveSettings();
        }
        this.guest.focus();
        return;
      }
    }
    this.route = target.route;
    await this.connect(target.route, target.environmentId);
    this.guest?.focus();
  }
  async invalidateAliases() { try { await this.bridge?.invalidateAliases(); } catch { /* A closing guest has no search to refresh. */ } }
  async appendContext(text: string) {
    await this.connecting;
    if (!this.bridge || !this.guest) throw new Error('Connect and pair with a supported T3 server before adding context.');
    await this.bridge.appendContext(text);
    this.guest.focus();
  }
  async editDraft() {
    await this.connecting;
    const bridge = this.bridge, guest = this.guest, generation = this.generation;
    if (!bridge || !guest || !this.plugin.draftNotes) throw new Error('Connect and pair with T3 Code before editing a draft.');
    await this.plugin.draftNotes.open({
      leaf:this.leaf,bridge,
      current:() => generation === this.generation && bridge === this.bridge && guest === this.guest,
      focus:async () => {
        if (generation !== this.generation || bridge !== this.bridge) throw new Error('The originating T3 connection ended.');
        await this.app.workspace.revealLeaf(this.leaf);
        this.app.workspace.setActiveLeaf(this.leaf,{focus:true});
        guest.focus();
      },
    });
  }
  async syncAppearance() {
    this.scheduleTheme();
    const generation = ++this.appearanceGeneration;
    const guest = this.guest;
    if (!guest) return;
    try {
      // Fonts stay independent. Complete palettes use the versioned client theme API.
      const fontCSS = this.plugin.settings.followAppearance ? await readObsidianFontCSS(this.contentEl.ownerDocument.body) : '';
      if (guest !== this.guest || generation !== this.appearanceGeneration) return;
      // A nonzero universal duration activates default transition-property:all during zoom.
      const css = fontCSS + '@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:0.01ms!important;transition:none!important;scroll-behavior:auto!important}}';
      if (css === this.fontCSS) return;
      const key = await guest.insertCSS(css);
      if (guest === this.guest && generation === this.appearanceGeneration) {
        const oldKey = this.cssKey;
        this.cssKey = key;
        this.fontCSS = css;
        // Keep the current font rules active while Electron installs their replacement.
        if (oldKey) await guest.removeInsertedCSS(oldKey);
        if (guest === this.guest && generation === this.appearanceGeneration) await this.bridge?.fontsChanged();
      }
      else await guest.removeInsertedCSS(key);
    } catch { /* A closing document has no remaining stylesheet to update. */ }
  }
  private scheduleTheme() {
    (this.contentEl.ownerDocument.defaultView ?? window).clearTimeout(this.themeTimer);
    if(!this.themeReady || !this.bridge)return;
    const bridge=this.bridge, generation=this.generation, revision=++this.themeRevision;
    this.themeTimer=(this.contentEl.ownerDocument.defaultView ?? window).setTimeout(()=>{
      if(generation!==this.generation || bridge!==this.bridge)return;
      const {followTheme,themeFollowToken}=this.plugin.settings;
      if(!themeFollowToken)return;
      void (async()=>{
        try {
          const palette=followTheme?readObsidianTheme(this.contentEl.ownerDocument.body):undefined;
          await bridge.configureTheme(themeFollowToken,revision,followTheme,palette);
          const state=await bridge.themeStatus();
          if(generation===this.generation && state)await this.plugin.themeFollowingChanged(state.token,state.following,state.requested);
        } catch(error) {
          if(generation===this.generation && revision===this.themeRevision)this.plugin.diagnostic='Obsidian theme update failed. '+String(error);
        }
      })();
    },80);
  }
  private showUnavailable(message: string, origin: string) {
    this.contentEl.empty();
    this.contentEl.createEl('p', { text: message });
    this.contentEl.createEl('a', { text: 'Open the normal T3 app', href: serverOrigin(origin), attr: { target: '_blank', rel: 'noopener noreferrer' } });
    this.contentEl.createEl('p', { text: 'Download necessary files in T3 Code settings, then connect to T3 on the same computer and operating system as Obsidian. Supports Windows, macOS, and Linux hosts with protocol 2. Tested with T3 0.1.17.' });
    const retry = this.contentEl.createEl('button', { text: 'Check again' });
    retry.onclick = () => { void this.connect(); };
  }
}

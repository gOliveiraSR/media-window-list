const Applet = imports.ui.applet;
const Main = imports.ui.main;
const St = imports.gi.St;
const Meta = imports.gi.Meta;
const Cinnamon = imports.gi.Cinnamon;
const PopupMenu = imports.ui.popupMenu;
const Clutter = imports.gi.Clutter;
const SignalManager = imports.misc.signalManager;
const Mainloop = imports.mainloop;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const DND = imports.ui.dnd;
const Settings = imports.ui.settings;
const Gettext = imports.gettext;

const UUID = "media-window-list@gOliveiraSR";

const FALLBACK = { hover: 200, close: 150, dim: 60, active: 200 };
const SWITCH_DELAY_MS = 10;
const DBUS_TIMEOUT_MS = 500;

const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const MPRIS_ROOT_IFACE = 'org.mpris.MediaPlayer2';
const MPRIS_PLAYER_IFACE = 'org.mpris.MediaPlayer2.Player';
const PROPS_IFACE = 'org.freedesktop.DBus.Properties';

const CHROMIUM_FAMILY = ['chrome', 'chromium', 'brave', 'vivaldi', 'edge', 'opera'];
const FIREFOX_FAMILY = ['firefox', 'floorp', 'librewolf', 'zen', 'waterfox'];
const BROWSER_KEYS = CHROMIUM_FAMILY.concat(FIREFOX_FAMILY);

Gettext.bindtextdomain(UUID, GLib.get_home_dir() + "/.local/share/locale");

function _(str) {
    let translated = Gettext.dgettext(UUID, str);
    if (translated !== str) return translated;
    return Gettext.gettext(str);
}

function logErr(msg, e) {
    let detail = '';
    if (e !== undefined && e !== null) {
        detail = `: ${e.message !== undefined ? e.message : e}`;
        if (e.stack) detail += `\n${e.stack}`;
    }
    global.logError(`${UUID}: ${msg}${detail}`);
}

function clampNum(v, min, max, def) {
    v = Number(v);
    if (!Number.isFinite(v)) return def;
    return Math.min(max, Math.max(min, v));
}

function minStableSequence(app) {
    let wins = app.get_windows();
    return wins.length > 0 ? Math.min(...wins.map(w => w.get_stable_sequence())) : 0;
}

function sortBySequence(apps) {
    return apps.sort((a, b) => minStableSequence(a) - minStableSequence(b));
}

function isPointerOverActor(actor) {
    try {
        if (!actor || !actor.mapped || !actor.get_stage || !actor.get_stage()) {
            return false;
        }
        let [x, y] = global.get_pointer();
        let [ax, ay] = actor.get_transformed_position();
        let [aw, ah] = actor.get_transformed_size();
        return (x >= ax && x <= ax + aw && y >= ay && y <= ay + ah);
    } catch (e) {
        return false;
    }
}

function isActorOrChild(parent, target) {
    if (!parent || !target) return false;
    return parent === target || (parent.contains && parent.contains(target));
}

function getParentPid(pid) {
    if (!pid || pid <= 0) return 0;
    try {
        let [ok, contents] = GLib.file_get_contents(`/proc/${pid}/stat`);
        if (ok) {
            let str = (contents instanceof Uint8Array) ?
            imports.byteArray.toString(contents) : contents.toString();
            let lastParen = str.lastIndexOf(')');
            if (lastParen !== -1) {
                let parts = str.substring(lastParen + 2).trim().split(/\s+/);
                let ppid = parseInt(parts[1], 10);
                return isNaN(ppid) ? 0 : ppid;
            }
        }
    } catch (e) {}
    return 0;
}

function isRelatedProcess(winPid, mprisPid) {
    if (winPid === mprisPid) return true;
    let curr = mprisPid;
    let depth = 0;
    while (curr > 1 && depth < 5) {
        curr = getParentPid(curr);
        if (curr === winPid) return true;
        depth++;
    }
    return false;
}

function isBrowserMatch(wmClass, busName) {
    let bus = busName.toLowerCase();
    let cls = wmClass.toLowerCase();

    if (CHROMIUM_FAMILY.some(k => cls.includes(k)) && CHROMIUM_FAMILY.some(k => bus.includes(k))) return true;
    if (FIREFOX_FAMILY.some(k => cls.includes(k)) && FIREFOX_FAMILY.some(k => bus.includes(k))) return true;

    let cleanCls = cls.replace(/^(google-|microsoft-)/, '').replace(/-(browser|stable|bin)$/, '');
    return !!(cleanCls && cleanCls.length > 2 && bus.includes(cleanCls));
}

function titleMatchesWindow(mediaTitle, winTitle) {
    if (!mediaTitle || !winTitle) return false;
    if (winTitle.includes(mediaTitle)) return true;
    let head = mediaTitle.substring(0, 20);
    return head.length >= 8 && winTitle.includes(head);
}

function dbusCall(busName, path, iface, method, params, cb) {
    try {
        Gio.DBus.session.call(
            busName, path, iface, method, params, null,
            Gio.DBusCallFlags.NONE, DBUS_TIMEOUT_MS, null,
            (conn, res) => {
                let reply = null, error = null;
                try {
                    reply = conn.call_finish(res);
                } catch (e) {
                    error = e;
                }
                cb(error, reply);
            });
    } catch (e) {
        cb(e, null);
    }
}

function mprisGetAsync(busName, iface, prop, cb) {
    dbusCall(busName, MPRIS_PATH, PROPS_IFACE, 'Get',
             new GLib.Variant('(ss)', [iface, prop]), (err, reply) => {
                 if (err || !reply) return cb(null);
                 try {
                     cb(reply.recursiveUnpack()[0]);
                 } catch (e) {
                     cb(null);
                 }
             });
}

function listMprisNames(cb) {
    dbusCall('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames', null,
             (err, reply) => {
                 if (err || !reply) {
                     if (err) logErr(_('ListNames failed'), err);
                     return cb([]);
                 }
                 try {
                     let [names] = reply.recursiveUnpack();
                     cb(names.filter(n => n.startsWith(MPRIS_PREFIX)));
                 } catch (e) {
                     logErr(_('Failed to parse ListNames response'), e);
                     cb([]);
                 }
             });
}

function getBusPid(busName, ctx, cb) {
    if (ctx.pids.has(busName)) return cb(ctx.pids.get(busName));
    dbusCall('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus',
             'GetConnectionUnixProcessID', new GLib.Variant('(s)', [busName]), (err, reply) => {
                 let pid = 0;
                 if (!err && reply) {
                     try { pid = reply.recursiveUnpack()[0] || 0; } catch (e) { pid = 0; }
                 }
                 ctx.pids.set(busName, pid);
                 cb(pid);
             });
}

function checkActiveMedia(busName, cb) {
    mprisGetAsync(busName, MPRIS_PLAYER_IFACE, 'PlaybackStatus', (status) => {
        if (!status || status === 'Stopped') return cb(null);
        mprisGetAsync(busName, MPRIS_PLAYER_IFACE, 'Metadata', (meta) => {
            if (!meta || typeof meta !== 'object' || Object.keys(meta).length === 0) return cb(null);
            cb({ status: String(status), meta: meta });
        });
    });
}

function resolveMprisBus(metaWindow, app, ctx, isCancelled, cb) {
    let winPid, wmClass, winTitle, appId;
    try {
        winPid = metaWindow.get_pid();
        wmClass = (metaWindow.get_wm_class() || '').toLowerCase();
        winTitle = (metaWindow.get_title() || '').toLowerCase();
        appId = (app && app.get_id() ? app.get_id() : '').replace(/\.desktop$/, '').toLowerCase();
    } catch (e) {
        logErr(_('Failed to read window data for MPRIS detection'), e);
        return cb(null);
    }

    let idx = 0;
    const next = () => {
        if (isCancelled()) return;
        if (idx >= ctx.names.length) return cb(null);
        let bus = ctx.names[idx++];

        getBusPid(bus, ctx, (mprisPid) => {
            if (isCancelled()) return;

            const afterMatch = (isMatch) => {
                if (isCancelled()) return;
                if (!isMatch) return next();

                checkActiveMedia(bus, (active) => {
                    if (isCancelled()) return;
                    if (!active) return next();

                    let isBrowser = BROWSER_KEYS.some(k => wmClass.includes(k) || bus.toLowerCase().includes(k));
                    if (isBrowser) {
                        let t = active.meta['xesam:title'];
                        let mediaTitle = t ? String(t).toLowerCase().trim() : '';
                        if (!titleMatchesWindow(mediaTitle, winTitle)) return next();
                    }
                    cb({ bus: bus, status: active.status });
                });
            };

            let byPid = (winPid > 0 && mprisPid > 0 && isRelatedProcess(winPid, mprisPid));
            let byClass = !!(wmClass && isBrowserMatch(wmClass, bus));

            if (byPid || byClass) {
                afterMatch(true);
            } else if (appId) {
                mprisGetAsync(bus, MPRIS_ROOT_IFACE, 'DesktopEntry', (entry) => {
                    afterMatch(!!entry && String(entry).toLowerCase() === appId);
                });
            } else {
                afterMatch(false);
            }
        });
    };
    next();
}

function callMprisMethod(busName, method) {
    if (!busName) return;
    dbusCall(busName, MPRIS_PATH, MPRIS_PLAYER_IFACE, method, null, (err) => {
        if (err) logErr(`MPRIS method "${method}" failed on ${busName}`, err);
    });
}

class AppContextMenu extends PopupMenu.PopupMenu {
    constructor(launcher, sourceActor, metaWindow, app) {
        super(sourceActor, 0.0, launcher.applet.orientation, 0);

        this.launcher = launcher;
        this.applet = launcher.applet;
        this.sourceActor = sourceActor;
        this.metaWindow = metaWindow;
        this.app = app;

        this._signals = new SignalManager.SignalManager();
        this._buildMenu();
    }

    _buildMenu() {
        this._addNewInstanceAction();
        this.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._addAppletSubMenu();

        if (this.metaWindow) {
            this._addWorkspaceSubMenu();
            this.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._addPinAction();
            this.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._addWindowActions();
        } else {
            this.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._addPinAction();
            this.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._addOpenAction();
        }
    }

    _addPinAction() {
        let appId = this.app ? this.app.get_id() : null;
        if (!appId) return;

        let isFav = this.applet.isFavorite(appId);
        let label = isFav ? _("Unpin from panel") : _("Pin to panel");
        let icon = isFav ? "bookmark-remove-symbolic" : "bookmark-new-symbolic";

        let pinItem = new PopupMenu.PopupIconMenuItem(label, icon, St.IconType.SYMBOLIC);
        this._signals.connect(pinItem, 'activate', () => {
            this.applet.toggleFavorite(appId);
        });
        this.addMenuItem(pinItem);
    }

    _addNewInstanceAction() {
        let appName = this.app.get_name();
        let item = new PopupMenu.PopupIconMenuItem(appName, 'window-new-symbolic', St.IconType.SYMBOLIC);
        this._signals.connect(item, 'activate', () => {
            this.app.open_new_window(-1);
        });
        this.addMenuItem(item);
    }

    _addAppletSubMenu() {
        let appletSubMenu = new PopupMenu.PopupSubMenuMenuItem(_("Applet Options"));

        let aboutItem = new PopupMenu.PopupIconMenuItem(_("About..."), "dialog-information-symbolic", St.IconType.SYMBOLIC);
        this._signals.connect(aboutItem, 'activate', () => this.applet.openAbout());
        appletSubMenu.menu.addMenuItem(aboutItem);

        let configItem = new PopupMenu.PopupIconMenuItem(_("Configure"), "preferences-system-symbolic", St.IconType.SYMBOLIC);
        this._signals.connect(configItem, 'activate', () => this.applet.configureApplet());
        appletSubMenu.menu.addMenuItem(configItem);

        let removeItem = new PopupMenu.PopupIconMenuItem(_("Remove '%s'").format(_("Multimedia Window List")), "edit-delete-symbolic", St.IconType.SYMBOLIC);
        this._signals.connect(removeItem, 'activate', (actor, event) => this.applet.confirmRemoveApplet(event));
        appletSubMenu.menu.addMenuItem(removeItem);

        this.addMenuItem(appletSubMenu);
    }

    _addWorkspaceSubMenu() {
        let workspaceMenu = new PopupMenu.PopupSubMenuMenuItem(_("Move to another workspace"));
        let numWorkspaces = global.workspace_manager.get_n_workspaces();
        let ws = this.metaWindow.get_workspace();

        let currentWorkspaceIndex = ws ? ws.index() : -1;

        for (let i = 0; i < numWorkspaces; i++) {
            let wsIndex = i;
            let label = _("Workspace").format(i + 1);
            let iconName = "video-display-symbolic";

            if (wsIndex === currentWorkspaceIndex) {
                label += _(" (Current)");
                iconName = "object-select-symbolic";
            }

            let item = new PopupMenu.PopupIconMenuItem(label, iconName, St.IconType.SYMBOLIC);
            if (wsIndex === currentWorkspaceIndex) {
                item.setSensitive(false);
            } else {
                this._signals.connect(item, 'activate', () => {
                    this.metaWindow.change_workspace_by_index(wsIndex, false);
                });
            }
            workspaceMenu.menu.addMenuItem(item);
        }

        this.addMenuItem(workspaceMenu);
    }

    _addWindowActions() {
        let isMinimized = this.metaWindow.minimized;
        let isMaximized = this.metaWindow.get_maximized() !== 0;
        if (!isMinimized) {
            let minItem = new PopupMenu.PopupIconMenuItem(_("Minimize"), "window-minimize-symbolic", St.IconType.SYMBOLIC);
            this._signals.connect(minItem, 'activate', () => { this.metaWindow.minimize(); });
            this.addMenuItem(minItem);
        }
        let maxLabel = isMinimized || isMaximized ? _("Restore") : _("Maximize");
        let maxIcon = isMinimized || isMaximized ? "window-restore-symbolic" : "window-maximize-symbolic";

        let maxItem = new PopupMenu.PopupIconMenuItem(maxLabel, maxIcon, St.IconType.SYMBOLIC);
        this._signals.connect(maxItem, 'activate', () => {
            if (isMaximized) {
                this.metaWindow.unmaximize(Meta.MaximizeFlags.BOTH);
                Main.activateWindow(this.metaWindow, global.get_current_time());
            } else if (!isMinimized && !isMaximized) {
                this.metaWindow.maximize(Meta.MaximizeFlags.BOTH);
                Main.activateWindow(this.metaWindow, global.get_current_time());
            } else {
                this.metaWindow.unminimize();
                Main.activateWindow(this.metaWindow, global.get_current_time());
            }
        });
        this.addMenuItem(maxItem);

        let closeItem = new PopupMenu.PopupIconMenuItem(_("Close"), "window-close-symbolic", St.IconType.SYMBOLIC);
        this._signals.connect(closeItem, 'activate', () => { this.metaWindow.delete(global.get_current_time()); });
        this.addMenuItem(closeItem);
    }

    _addOpenAction() {
        let openItem = new PopupMenu.PopupIconMenuItem(_("Open"), "media-playback-start-symbolic", St.IconType.SYMBOLIC);
        this._signals.connect(openItem, 'activate', () => {
            this.app.activate();
        });
        this.addMenuItem(openItem);
    }

    destroy() {
        this._signals.disconnectAllSignals();
        super.destroy();
    }
}

class WindowPreviewItem {
    constructor(applet, metaWindow, app) {
        this.applet = applet;
        this.metaWindow = metaWindow;
        this.app = app;
        this._wasMinimized = false;
        this._destroyed = false;
        this._playPauseTimeoutId = 0;

        this._mainBox = new St.BoxLayout({
            style_class: 'window-preview-content',
            vertical: true
        });

        this.actor = new St.Button({
            style_class: 'window-preview-item',
            reactive: true,
            can_focus: true,
            child: this._mainBox
        });

        try {
            this._buildPreview();
        } catch (e) {
            logErr(_("Failed to build window preview"), e);
        }
    }

    _buildPreview() {
        const TARGET_WIDTH = 200;
        const TARGET_HEIGHT = 150;
        const MAX_LENGTH = 22;

        let headerBox = new St.BoxLayout({
            style_class: 'window-preview-header',
            vertical: false,
            width: TARGET_WIDTH,
            y_align: St.Align.MIDDLE
        });

        if (this.app) {
            let iconTexture = this.app.create_icon_texture(16);
            if (iconTexture) {
                headerBox.add_actor(iconTexture);
            }
        }

        let titleText = this.metaWindow.get_title() || "Window";
        let truncatedTitle = titleText.length > MAX_LENGTH ? titleText.substring(0, MAX_LENGTH - 3) + "..." : titleText;
        let titleLabel = new St.Label({
            text: truncatedTitle,
            style_class: 'window-preview-title',
            x_expand: true,
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE
        });
        headerBox.add_actor(titleLabel);

        let closeBtn = new St.Button({
            style_class: 'window-preview-close-button',
            reactive: true,
            can_focus: true,
            child: new St.Icon({
                icon_name: 'window-close-symbolic',
                icon_size: 12,
                style_class: 'window-preview-close-icon'
            })
        });

        closeBtn.connect('enter-event', () => {
            closeBtn.add_style_pseudo_class('hover');
            return Clutter.EVENT_STOP;
        });
        closeBtn.connect('leave-event', () => {
            closeBtn.remove_style_pseudo_class('hover');
            return Clutter.EVENT_STOP;
        });

        closeBtn.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 1) {
                this._wasMinimized = false;
                this.applet.resetWindowOpacity();
                this.metaWindow.delete(global.get_current_time());
                this.applet.closeActivePreview('close window button');
            }
            return Clutter.EVENT_STOP;
        });

        headerBox.add_actor(closeBtn);
        this._mainBox.add_actor(headerBox);

        let previewContainer = new St.Bin({
            style_class: 'window-preview-thumbnail-container',
            width: TARGET_WIDTH,
            height: TARGET_HEIGHT,
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE
        });

        let rect = this.metaWindow.get_buffer_rect();
        let width = rect ? rect.width : 200;
        let height = rect ? rect.height : 150;

        let windowActor = this.metaWindow.get_compositor_private();
        if (windowActor) {
            let actorWidth = windowActor.width || (windowActor.get_width ? windowActor.get_width() : 0);
            let actorHeight = windowActor.height || (windowActor.get_height ? windowActor.get_height() : 0);

            if (actorWidth > 0 && actorHeight > 0) {
                width = actorWidth;
                height = actorHeight;
            }

            let scale = Math.min(TARGET_WIDTH / width, TARGET_HEIGHT / height);
            let clone = new Clutter.Clone({
                source: windowActor,
                width: Math.round(width * scale),
                                          height: Math.round(height * scale)
            });
            previewContainer.set_child(clone);
        } else {
            let icon = new St.Icon({
                icon_name: 'window-shading-symbolic',
                icon_size: 48,
                style_class: 'window-preview-fallback-icon'
            });
            previewContainer.set_child(icon);
        }

        this._mainBox.add_actor(previewContainer);

        if (this.metaWindow.appears_focused) {
            this.actor.add_style_class_name('focused');
        }

        this.actor.connect('enter-event', (actor, event) => {
            let related = event.get_related();
            if (isActorOrChild(this.actor, related)) return Clutter.EVENT_STOP;

            this.actor.add_style_pseudo_class('hover');

            if (this.metaWindow.minimized) {
                this._wasMinimized = true;
                this.metaWindow.unminimize();
            } else {
                this._wasMinimized = false;
            }

            this.applet.dimOtherWindows(this.metaWindow);
            return Clutter.EVENT_STOP;
        });

        this.actor.connect('leave-event', (actor, event) => {
            let related = event.get_related();
            if (isActorOrChild(this.actor, related)) return Clutter.EVENT_STOP;

            this.actor.remove_style_pseudo_class('hover');
            this.applet.resetWindowOpacity();

            if (this._wasMinimized) {
                this.metaWindow.minimize();
                this._wasMinimized = false;
            }

            return Clutter.EVENT_STOP;
        });

        this.actor.connect('motion-event', () => Clutter.EVENT_STOP);

        this.actor.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 1) {
                this._wasMinimized = false;
                this.applet.resetWindowOpacity();
                this.applet.closeActivePreview('click window thumbnail');
                if (this.metaWindow.minimized) {
                    this.metaWindow.unminimize();
                }
                Main.activateWindow(this.metaWindow, global.get_current_time());
            }
            return Clutter.EVENT_STOP;
        });

        this.actor.connect('button-release-event', () => Clutter.EVENT_STOP);
    }

    attachMedia(ctx) {
        if (this._destroyed) return;
        resolveMprisBus(this.metaWindow, this.app, ctx, () => this._destroyed, (result) => {
            if (this._destroyed || !result) return;
            try {
                this._addMediaControls(result.bus, result.status);
            } catch (e) {
                logErr('Failed to attach media controls', e);
            }
        });
    }

    _addMediaControls(mprisBusName, playbackStatus) {
        const TARGET_WIDTH = 200;

        let mediaBox = new St.BoxLayout({
            style_class: 'window-preview-media-controls',
            vertical: false,
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE
        });

        const makeBtn = (iconName) => new St.Button({
            style_class: 'window-preview-media-button',
            reactive: true,
            can_focus: true,
            child: new St.Icon({ icon_name: iconName, icon_size: 14 })
        });

        const iconFor = (status) => (status === 'Playing') ?
        'media-playback-pause-symbolic' : 'media-playback-start-symbolic';

        let prevBtn = makeBtn('media-skip-backward-symbolic');
        let playPauseBtn = makeBtn(iconFor(playbackStatus));
        let nextBtn = makeBtn('media-skip-forward-symbolic');

        [prevBtn, playPauseBtn, nextBtn].forEach(btn => {
            btn.connect('enter-event', () => {
                btn.add_style_pseudo_class('hover');
                if (this.applet._activePreviewButton) {
                    this.applet._activePreviewButton._removeCloseTimeout();
                }
                return Clutter.EVENT_STOP;
            });
            btn.connect('leave-event', () => {
                btn.remove_style_pseudo_class('hover');
                return Clutter.EVENT_STOP;
            });
        });

        prevBtn.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 1) callMprisMethod(mprisBusName, 'Previous');
            return Clutter.EVENT_STOP;
        });

        nextBtn.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 1) callMprisMethod(mprisBusName, 'Next');
            return Clutter.EVENT_STOP;
        });

        playPauseBtn.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 1) {
                callMprisMethod(mprisBusName, 'PlayPause');
                this._removePlayPauseTimeout();
                this._playPauseTimeoutId = Mainloop.timeout_add(150, () => {
                    this._playPauseTimeoutId = 0;
                    mprisGetAsync(mprisBusName, MPRIS_PLAYER_IFACE, 'PlaybackStatus', (status) => {
                        if (this._destroyed || !status) return;
                        let iconActor = playPauseBtn.get_child();
                        if (iconActor) iconActor.icon_name = iconFor(String(status));
                    });
                        return false;
                });
            }
            return Clutter.EVENT_STOP;
        });

        mediaBox.add_actor(prevBtn);
        mediaBox.add_actor(playPauseBtn);
        mediaBox.add_actor(nextBtn);

        let mediaWrapper = new St.Bin({
            width: TARGET_WIDTH,
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE
        });
        mediaWrapper.set_child(mediaBox);
        this._mainBox.add_actor(mediaWrapper);
    }

    _removePlayPauseTimeout() {
        if (this._playPauseTimeoutId > 0) {
            Mainloop.source_remove(this._playPauseTimeoutId);
            this._playPauseTimeoutId = 0;
        }
    }

    destroy() {
        this._destroyed = true;
        this._removePlayPauseTimeout();
        if (this._wasMinimized) {
            try {
                this.metaWindow.minimize();
            } catch (e) {
                logErr(_("Failed to re-minimize window"), e);
            }
            this._wasMinimized = false;
        }
    }
}

class WindowPreviewMenu extends PopupMenu.PopupMenu {
    constructor(launcher, sourceActor, windows) {
        super(sourceActor, 0.0, launcher.applet.orientation, 0);

        this.launcher = launcher;
        this.applet = launcher.applet;
        this.sourceActor = sourceActor;
        this.windows = windows;

        this._signals = new SignalManager.SignalManager();
        this._contentBox = null;
        this._items = [];
        this._destroyed = false;

        this.actor.set_reactive(true);
        if (this._boxPointer && this._boxPointer.actor) {
            this._boxPointer.actor.set_reactive(true);
        }

        this.actor.add_style_class_name('window-preview-menu');
        this._setupPositionCorrection();
        this._buildContent();
        this._connectMenuEvents();
    }

    _setupPositionCorrection() {
        if (!this._boxPointer || !this._boxPointer._setPosition) return;

        this._boxPointer._arrowHeight = 0;

        let origSetPosition = this._boxPointer._setPosition.bind(this._boxPointer);
        this._boxPointer._setPosition = () => {
            origSetPosition();

            let side = this.launcher.applet.orientation;
            let gapCorrection = 14;

            switch (side) {
                case St.Side.BOTTOM:
                    this.actor.y += gapCorrection;
                    break;
                case St.Side.TOP:
                    this.actor.y -= gapCorrection;
                    break;
                case St.Side.LEFT:
                    this.actor.x -= gapCorrection;
                    break;
                case St.Side.RIGHT:
                    this.actor.x += gapCorrection;
                    break;
            }
        };
    }

    _connectMenuEvents() {
        this._signals.connect(this.actor, 'leave-event', (actor, event) => {
            let related = event.get_related();
            if (isActorOrChild(this.actor, related) || isActorOrChild(this.launcher.actor, related)) {
                return Clutter.EVENT_PROPAGATE;
            }

            this.launcher._startCloseTimeout();
            return Clutter.EVENT_PROPAGATE;
        });

        this._signals.connect(this.actor, 'enter-event', () => Clutter.EVENT_STOP);
        this._signals.connect(this.actor, 'motion-event', () => Clutter.EVENT_STOP);
        this._signals.connect(this.actor, 'button-press-event', () => Clutter.EVENT_STOP);
        this._signals.connect(this.actor, 'button-release-event', () => Clutter.EVENT_STOP);
    }

    hasMouseFocus() { return this._contentBox ? isPointerOverActor(this._contentBox) : false; }

    _buildContent() {
        this._contentBox = new St.BoxLayout({
            style_class: 'window-preview-menu-box',
            vertical: false,
            reactive: true
        });

        this._signals.connect(this._contentBox, 'button-press-event', () => Clutter.EVENT_STOP);
        this._signals.connect(this._contentBox, 'button-release-event', () => Clutter.EVENT_STOP);

        let sortedWindows = this.windows.slice().sort((a, b) => a.get_stable_sequence() - b.get_stable_sequence());

        for (let i = 0; i < sortedWindows.length; i++) {
            let item = new WindowPreviewItem(this.applet, sortedWindows[i], this.launcher.app);
            this._items.push(item);
            this._contentBox.add_actor(item.actor);
        }

        this.addActor(this._contentBox);

        if (this.applet.showMediaControls) {
            try {
                listMprisNames((names) => {
                    if (this._destroyed || names.length === 0) return;
                    let ctx = { names: names, pids: new Map() };
                    this._items.forEach(item => item.attachMedia(ctx));
                });
            } catch(e) {
                logErr(_("Failed to attach media buttons to thumbnails"));
            }
        }
    }

    destroy() {
        this._destroyed = true;
        this._items.forEach(item => item.destroy());
        this._items = [];
        this._signals.disconnectAllSignals();
        super.destroy();
    }
}

class AppButton {
    constructor(applet, app) {
        this.applet = applet;
        this.app = app;

        this._signals = new SignalManager.SignalManager();
        this._hoverTimeoutId = 0;
        this._closeTimeoutId = 0;
        this._isHovered = false;
        this._isDragging = false;
        this._contextMenu = null;

        let windows = this.app.get_windows();
        let styleClass = 'mwl-item';

        let iconBox = new Clutter.Actor({ width: 24, height: 24 });

        this._icon = this.app.create_icon_texture(24);
        this._icon.set_position(3, 0);
        iconBox.add_child(this._icon);

        this._badge = new St.Label({
            text: windows.length.toString(),
                                   style_class: 'mwl-badge',
                                   x_align: St.Align.MIDDLE,
                                   y_align: St.Align.MIDDLE
        });

        this._badge.set_position(17, 0);
        iconBox.add_child(this._badge);

        if (windows.length > 1) {
            this._badge.show();
        } else {
            this._badge.hide();
        }

        let buttonContent = new St.BoxLayout({
            style_class: 'mwl-content',
            vertical: false,
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE,
            width: 30,
            height: 24
        });

        buttonContent.add_actor(iconBox);

        this.actor = new St.Button({
            style_class: styleClass,
            reactive: true,
            can_focus: true,
            child: buttonContent
        });

        this.actor._delegate = this;

        this._draggable = DND.makeDraggable(this.actor);

        this._draggable.connect('drag-begin', () => {
            this._isDragging = true;
            this.applet.closeActivePreview('drag-begin');
            this.applet._draggedButton = this;
            this.actor.set_opacity(150);
        });

        const onDragFinished = () => {
            this._isDragging = false;
            this.actor.set_opacity(255);
            this.applet._draggedButton = null;
            this._isHovered = this.isMouseOver();
            this._updateStyle();
            if (this.applet._refreshPending) {
                this.applet._queueRefreshAppList('drag finished');
            }
        };
        this._draggable.connect('drag-end', onDragFinished);
        this._draggable.connect('drag-cancelled', onDragFinished);

        this._updateStyle();
        this._connectEvents();
    }

    getDragActor() {
        let icon = this.app.create_icon_texture(24);
        return new St.Bin({
            child: icon,
            style_class: 'window-list-drag-actor'
        });
    }

    getDragActorSource() {
        return this.actor;
    }

    handleDragOver(source, actor, x, y, time) {
        if (this.applet._draggedButton && this.applet._draggedButton !== this) {
            return DND.DragMotionResult.MOVE_DROP;
        }
        return DND.DragMotionResult.CONTINUE;
    }

    acceptDrop(source, actor, x, y, time) {
        let dragged = this.applet._draggedButton;
        if (dragged && dragged !== this) {
            this.applet.reorderAppButtons(dragged, this);
            return true;
        }
        return false;
    }

    _updateStyle() {
        let isOpen = this.app.get_windows().length > 0;
        this._icon.set_opacity(255);

        if (isOpen) this.actor.add_style_class_name('mwl-open');
        else this.actor.remove_style_class_name('mwl-open');

        if (this._isHovered) this.actor.add_style_class_name('mwl-highlighted');
        else this.actor.remove_style_class_name('mwl-highlighted');
    }

    isMouseOver() {
        return isPointerOverActor(this.actor);
    }

    _connectEvents() {
        this._signals.connect(this.actor, 'button-press-event', (actor, event) => {
            let buttonNum = event.get_button();
            if (buttonNum === 1) {
                return Clutter.EVENT_PROPAGATE;
            } else if (buttonNum === 2) {
                this.applet.closeActivePreview('middle click');
                this.app.open_new_window(-1);
                return Clutter.EVENT_STOP;
            } else if (buttonNum === 3) {
                this.applet.closeActivePreview('right click');
                this._handleClickRight();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._signals.connect(this.actor, 'button-release-event', (actor, event) => {
            if (event.get_button() === 1) {
                if (!this._isDragging) {
                    this._handleClickLeft();
                }
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._signals.connect(this.actor, 'enter-event', () => {
            this._isHovered = true;
            this._updateStyle();

            let windows = this.app.get_windows();
            let hadActivePreview = (this.applet._activePreviewButton !== null && this.applet._activePreviewButton !== this);

            if (hadActivePreview) {
                this.applet.closeActivePreview('hover another button');
            }

            if (windows.length === 0) {
                return Clutter.EVENT_PROPAGATE;
            }

            this.applet._activePreviewButton = this;

            this._removeCloseTimeout();
            this._removeHoverTimeout();

            let delay = hadActivePreview ? SWITCH_DELAY_MS : this.applet.getHoverDelay();

            this._hoverTimeoutId = Mainloop.timeout_add(delay, () => {
                this._hoverTimeoutId = 0;
                if (this.applet._activePreviewButton === this) {
                    this._showPreviewMenu(windows, !hadActivePreview);
                }
                return false;
            });

            return Clutter.EVENT_PROPAGATE;
        });

        this._signals.connect(this.actor, 'leave-event', (actor, event) => {
            let related = event.get_related();
            if (isActorOrChild(this.actor, related)) {
                return Clutter.EVENT_PROPAGATE;
            }

            this._removeHoverTimeout();
            this._startCloseTimeout();

            if (this.applet._activePreviewButton !== this) {
                this._isHovered = false;
                this._updateStyle();
            }

            return Clutter.EVENT_PROPAGATE;
        });
    }

    _showPreviewMenu(windows, animate = true) {
        this.applet.closeActivePreview('opening new preview');

        this.applet._activePreviewButton = this;
        this._isHovered = true;
        this._updateStyle();

        try {
            let menu = new WindowPreviewMenu(this, this.actor, windows);
            this.applet._activePreviewMenu = menu;
            Main.layoutManager.addChrome(menu.actor, {
                affectsInputRegion: true,
                affectsStruts: false
            });

            menu.actor.raise_top();
            menu.open(animate);
            this._startCloseTimeout();
        } catch (e) {
            logErr('Failed to open preview', e);
            this.applet.closeActivePreview('error opening preview');
        }
    }

    _closePreviewMenu() {
        if (this.applet._activePreviewButton === this) {
            this.applet.closeActivePreview('AppButton.destroy');
        }
    }

    _startCloseTimeout() {
        this._removeCloseTimeout();
        this._closeTimeoutId = Mainloop.timeout_add(this.applet.getCloseDelay(), () => {
            let menu = this.applet._activePreviewMenu;
            if (!menu || this.applet._activePreviewButton !== this) {
                this._closeTimeoutId = 0;
                return false;
            }
            if (this.isMouseOver() || menu.hasMouseFocus()) {
                return true;
            }

            this._closeTimeoutId = 0;
            this.applet.closeActivePreview('mouse left (close timeout)');
            return false;
        });
    }

    _removeCloseTimeout() {
        if (this._closeTimeoutId > 0) {
            Mainloop.source_remove(this._closeTimeoutId);
            this._closeTimeoutId = 0;
        }
    }

    _removeHoverTimeout() {
        if (this._hoverTimeoutId > 0) {
            Mainloop.source_remove(this._hoverTimeoutId);
            this._hoverTimeoutId = 0;
        }
    }

    _handleClickLeft() {
        let currentWindows = this.app.get_windows();
        if (currentWindows.length === 1) {
            this.applet.closeActivePreview('left click (1 window)');
            let win = currentWindows[0];
            if (win.appears_focused) {
                win.minimize();
            } else {
                Main.activateWindow(win, global.get_current_time());
            }
        } else if (currentWindows.length > 1) {
            if (this.applet._activePreviewButton === this && this.applet._activePreviewMenu) {
                this.applet.closeActivePreview('left click (toggle)');
            } else {
                this._showPreviewMenu(currentWindows, true);
            }
        } else {
            this.applet.closeActivePreview('left click (0 windows)');
            this.app.activate();
        }
    }

    _closeContextMenu() {
        let menu = this._contextMenu;
        if (!menu) return;
        this._contextMenu = null;
        try {
            this.applet.menuManager.removeMenu(menu);
        } catch (e) {
            logErr(_("Failed to remove context menu from menuManager"), e);
        }
        try {
            menu.destroy();
        } catch (e) {
            logErr(_("Failed to destroy context menu"), e);
        }
    }

    _handleClickRight() {
        try {
            this._closeContextMenu();

            let currentWindows = this.app.get_windows();
            let win = currentWindows.length > 0 ? currentWindows[0] : null;

            let menu = new AppContextMenu(this, this.actor, win, this.app);
            this._contextMenu = menu;
            this.applet.menuManager.addMenu(menu);

            menu.connect('open-state-changed', (m, isOpen) => {
                if (isOpen) return;
                Mainloop.idle_add(() => {
                    if (this._contextMenu === menu) this._closeContextMenu();
                    return false;
                });
            });

            Main.uiGroup.add_actor(menu.actor);
            menu.actor.hide();
            menu.toggle();
        } catch (e) {
            logErr(_("Failed to open context menu"), e);
            this._closeContextMenu();
        }
    }

    destroy() {
        this._removeHoverTimeout();
        this._removeCloseTimeout();
        this._closePreviewMenu();
        this._closeContextMenu();
        this._signals.disconnectAllSignals();
        this._draggable = null;
        this.actor.destroy();
    }
}

class MyApplet extends Applet.Applet {
    constructor(metadata, orientation, panel_height, instance_id) {
        super(orientation, panel_height, instance_id);

        this.uuid = UUID;
        this.instance_id = instance_id;

        this._bindSettings();

        this.actor.connect('enter-event', () => {
            if (!global.settings.get_boolean('panel-edit-mode')) {
                this.actor.remove_style_pseudo_class('hover');
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._box = new St.BoxLayout({
            style_class: 'mwl-box',
            vertical: false,
            x_expand: true,
            y_expand: true
        });
        this.actor.add_actor(this._box);

        this._appSystem = Cinnamon.AppSystem.get_default();
        this._windowTracker = Cinnamon.WindowTracker.get_default();

        this.menuManager = new PopupMenu.PopupMenuManager(this);

        this._signals = new SignalManager.SignalManager();
        this._buttons = [];
        this._activePreviewButton = null;
        this._activePreviewMenu = null;
        this._draggedButton = null;
        this._savedOpacity = null;
        this._refreshTimeoutId = 0;
        this._refreshPending = false;
        this._lastWrittenFavs = null;

        this._registerSystemSignals();
        this._updatePanelEditMode();
        this.refreshAppList();
    }

    _bindSettings() {
        try {
            this.settings = new Settings.AppletSettings(this, UUID, this.instance_id);
            const IN = Settings.BindingDirection.IN;
            this.settings.bindProperty(IN, "hover-delay", "hoverDelay", null, null);
            this.settings.bindProperty(IN, "close-delay", "closeDelay", null, null);
            this.settings.bindProperty(IN, "enable-dimming", "enableDimming", null, null);
            this.settings.bindProperty(IN, "dim-opacity", "dimOpacity", null, null);
            this.settings.bindProperty(IN, "active-window-opacity", "activeWindowOpacity", null, null);
            this.settings.bindProperty(IN, "show-media-controls", "showMediaControls", null, null);
            this.settings.bindProperty(Settings.BindingDirection.BIDIRECTIONAL, "custom-order", "customOrder", null, null);
        } catch (e) {
            logErr('Failed to load settings (using defaults)', e);
        }
    }

    getHoverDelay() {
        return clampNum(this.hoverDelay, 50, 1000, FALLBACK.hover);
    }

    getCloseDelay() {
        return clampNum(this.closeDelay, 50, 1000, FALLBACK.close);
    }

    getFavorites() {
        try {
            return global.settings.get_strv('favorite-apps') || [];
        } catch (e) {
            logErr('Failed to read favorite-apps', e);
            return [];
        }
    }

    isFavorite(appId) {
        return this.getFavorites().includes(appId);
    }

    toggleFavorite(appId) {
        try {
            let favorites = this.getFavorites();
            let index = favorites.indexOf(appId);
            if (index !== -1) {
                favorites.splice(index, 1);
            } else {
                favorites.push(appId);
            }
            global.settings.set_strv('favorite-apps', favorites);
        } catch (e) {
            logErr('Failed to update favorite-apps', e);
        }
        this._queueRefreshAppList('toggleFavorite');
    }

    reorderAppButtons(draggedBtn, targetBtn) {
        try {
            let children = this._box.get_children();
            let draggedIndex = children.indexOf(draggedBtn.actor);
            let targetIndex = children.indexOf(targetBtn.actor);

            if (draggedIndex === -1 || targetIndex === -1 || draggedIndex === targetIndex) return;

            this._box.remove_actor(draggedBtn.actor);
            this._box.insert_child_at_index(draggedBtn.actor, targetIndex);

            let updatedChildren = this._box.get_children();
            let newAppOrder = [];
            let newFavOrder = [];
            let currentFavs = this.getFavorites();

            for (let i = 0; i < updatedChildren.length; i++) {
                let child = updatedChildren[i];
                if (child._delegate && child._delegate.app) {
                    let appId = child._delegate.app.get_id();
                    if (appId) {
                        newAppOrder.push(appId);
                        if (currentFavs.includes(appId)) {
                            newFavOrder.push(appId);
                        }
                    }
                }
            }

            this.customOrder = newAppOrder;

            let hiddenFavs = currentFavs.filter(id => !newAppOrder.includes(id));
            let newFavs = newFavOrder.concat(hiddenFavs);

            if (newFavs.length > 0 && JSON.stringify(newFavs) !== JSON.stringify(currentFavs)) {
                this._lastWrittenFavs = JSON.stringify(newFavs);
                global.settings.set_strv('favorite-apps', newFavs);
            }
        } catch (e) {
            logErr('Failed to reorder buttons', e);
        }
    }

    dimOtherWindows(targetMetaWindow) {
        if (!this.enableDimming) return;
        try {
            let active = clampNum(this.activeWindowOpacity, 100, 255, FALLBACK.active);
            let dim = Math.min(clampNum(this.dimOpacity, 0, 255, FALLBACK.dim), active);

            if (!this._savedOpacity) this._savedOpacity = new Map();

            let windowActors = global.get_window_actors();
            for (let i = 0; i < windowActors.length; i++) {
                let wa = windowActors[i];
                let metaWin = wa.get_meta_window();
                if (!metaWin) continue;

                let type = metaWin.get_window_type();
                if (type !== Meta.WindowType.NORMAL &&
                    type !== Meta.WindowType.DIALOG &&
                    type !== Meta.WindowType.MODAL_DIALOG) {
                    continue;
                    }

                    if (!this._savedOpacity.has(wa)) {
                        this._savedOpacity.set(wa, wa.opacity);
                    }
                    wa.opacity = (metaWin === targetMetaWindow) ? active : dim;
            }
        } catch (e) {
            logErr(_("Failed to apply window dimming"), e);
        }
    }

    resetWindowOpacity() {
        if (!this._savedOpacity) return;
        let saved = this._savedOpacity;
        this._savedOpacity = null;
        for (let [wa, opacity] of saved) {
            try {
                wa.opacity = opacity;
            } catch (e) {}
        }
    }

    closeActivePreview(reason = 'unknown') {
        this.resetWindowOpacity();

        if (this._activePreviewMenu) {
            let menu = this._activePreviewMenu;
            this._activePreviewMenu = null;
            Mainloop.idle_add(() => {
                try {
                    if (menu && menu.actor) {
                        try {
                            Main.layoutManager.removeChrome(menu.actor);
                        } catch (e) {
                            if (menu.actor.get_parent()) {
                                menu.actor.get_parent().remove_actor(menu.actor);
                            }
                        }
                    }
                    if (menu) {
                        menu.destroy();
                    }
                } catch (e) {
                    logErr(_("Failed to destroy preview menu"), e);
                }
                return false;
            });
        }

        if (this._activePreviewButton) {
            let btn = this._activePreviewButton;
            this._activePreviewButton = null;
            btn._isHovered = btn.isMouseOver();
            btn._updateStyle();
            btn._removeHoverTimeout();
            btn._removeCloseTimeout();
        }
    }

    _queueRefreshAppList(reason = 'unknown') {
        if (this._draggedButton) {
            this._refreshPending = true;
            return;
        }
        this._refreshPending = false;
        if (this._refreshTimeoutId > 0) {
            Mainloop.source_remove(this._refreshTimeoutId);
            this._refreshTimeoutId = 0;
        }
        this._refreshTimeoutId = Mainloop.timeout_add(50, () => {
            this._refreshTimeoutId = 0;
            this.refreshAppList();
            return false;
        });
    }

    _updatePanelEditMode() {
        let editMode = global.settings.get_boolean('panel-edit-mode');
        if (!editMode) {
            this.actor.remove_style_pseudo_class('hover');
            this.actor.remove_style_pseudo_class('active');
            this.actor.add_style_class_name('applet-box-clean');
        } else {
            this.actor.remove_style_class_name('applet-box-clean');
        }
    }

    _registerSystemSignals() {
        this._signals.connect(this._appSystem, 'app-state-changed', () => this._queueRefreshAppList('app-state-changed'));
        this._signals.connect(global.display, 'window-created', () => this._queueRefreshAppList('window-created'));
        this._signals.connect(global.window_manager, 'destroy', () => this._queueRefreshAppList('window-manager destroy'));
        this._signals.connect(global.workspace_manager, 'active-workspace-changed', () => this._queueRefreshAppList('active-workspace-changed'));
        this._signals.connect(global.settings, 'changed::panel-edit-mode', () => this._updatePanelEditMode());
        this._signals.connect(global.settings, 'changed::favorite-apps', () => {
            if (this._lastWrittenFavs !== null &&
                JSON.stringify(this.getFavorites()) === this._lastWrittenFavs) {
                this._lastWrittenFavs = null;
            return;
                }
                this._queueRefreshAppList('changed::favorite-apps');
        });
    }

    on_applet_clicked(event) {
        return false;
    }

    _collectApps() {
        let favIds = this.getFavorites();
        let runningApps = this._appSystem.get_running();

        let available = new Map();
        for (let i = 0; i < favIds.length; i++) {
            let app = this._appSystem.lookup_app(favIds[i]);
            if (app) available.set(favIds[i], app);
        }
        for (let i = 0; i < runningApps.length; i++) {
            let appId = runningApps[i].get_id();
            if (appId) available.set(appId, runningApps[i]);
        }

        let result = [];
        let added = new Set();
        let order = Array.isArray(this.customOrder) ? this.customOrder : [];

        if (order.length > 0) {
            for (let i = 0; i < order.length; i++) {
                if (available.has(order[i]) && !added.has(order[i])) {
                    result.push(available.get(order[i]));
                    added.add(order[i]);
                }
            }
        } else {
            for (let i = 0; i < favIds.length; i++) {
                if (available.has(favIds[i]) && !added.has(favIds[i])) {
                    result.push(available.get(favIds[i]));
                    added.add(favIds[i]);
                }
            }
        }

        let rest = [];
        for (let [appId, app] of available.entries()) {
            if (!added.has(appId)) rest.push(app);
        }
        return result.concat(sortBySequence(rest));
    }

    _destroyButtons() {
        let buttons = this._buttons;
        this._buttons = [];
        for (let i = 0; i < buttons.length; i++) {
            try {
                buttons[i].destroy();
            } catch (e) {
                logErr('Failed to destroy button', e);
            }
        }
    }

    refreshAppList() {
        this.closeActivePreview('refreshAppList');
        this._destroyButtons();
        this._box.destroy_all_children();

        let apps;
        try {
            apps = this._collectApps();
        } catch (e) {
            logErr('Failed to build application list', e);
            return;
        }

        for (let i = 0; i < apps.length; i++) {
            try {
                let appBtn = new AppButton(this, apps[i]);
                this._buttons.push(appBtn);
                this._box.add_actor(appBtn.actor);
            } catch (e) {
                logErr(`Failed to create button for ${apps[i].get_id()}`, e);
            }
        }
    }

    on_applet_removed_from_panel() {
        if (this._refreshTimeoutId > 0) {
            Mainloop.source_remove(this._refreshTimeoutId);
            this._refreshTimeoutId = 0;
        }
        this.closeActivePreview('applet removed');
        this._destroyButtons();
        this._signals.disconnectAllSignals();
        if (this.settings) {
            this.settings.finalize();
        }
    }
}

function main(metadata, orientation, panel_height, instance_id) {
    return new MyApplet(metadata, orientation, panel_height, instance_id);
}

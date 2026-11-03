const Applet = imports.ui.applet;
const Main = imports.ui.main;
const St = imports.gi.St;
const Meta = imports.gi.Meta;
const Cinnamon = imports.gi.Cinnamon;
const PopupMenu = imports.ui.popupMenu;
const Util = imports.misc.util;
const Clutter = imports.gi.Clutter;
const ModalDialog = imports.ui.modalDialog;
const SignalManager = imports.misc.signalManager;
const Mainloop = imports.mainloop;

const UUID = "media-window-list@gOliveiraSR";

function isPointerOverActor(actor) {
    if (!actor || !actor.mapped || !actor.get_stage || !actor.get_stage()) {
        return false;
    }
    let [x, y] = global.get_pointer();
    let [ax, ay] = actor.get_transformed_position();
    let [aw, ah] = actor.get_transformed_size();

    return (x >= ax && x <= ax + aw && y >= ay && y <= ay + ah);
}

function isActorOrChild(parent, target) {
    if (!parent || !target) return false;
    return parent === target || (parent.contains && parent.contains(target));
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
            this._addWindowActions();
        } else {
            this.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._addOpenAction();
        }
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
        let appletSubMenu = new PopupMenu.PopupSubMenuMenuItem("Applet Options");

        let aboutItem = new PopupMenu.PopupIconMenuItem("About...", "dialog-information-symbolic", St.IconType.SYMBOLIC);
        this._signals.connect(aboutItem, 'activate', () => this.launcher.applet.openAbout());
        appletSubMenu.menu.addMenuItem(aboutItem);

        let configItem = new PopupMenu.PopupIconMenuItem("Configure", "preferences-system-symbolic", St.IconType.SYMBOLIC);
        this._signals.connect(configItem, 'activate', () => this.launcher.applet.configureApplet());
        appletSubMenu.menu.addMenuItem(configItem);

        let removeItem = new PopupMenu.PopupIconMenuItem("Remove 'Multimedia Window List'", "edit-delete-symbolic", St.IconType.SYMBOLIC);
        this._signals.connect(removeItem, 'activate', (actor, event) => this.launcher.applet.confirmRemoveApplet(event));
        appletSubMenu.menu.addMenuItem(removeItem);

        this.addMenuItem(appletSubMenu);
    }

    _addWorkspaceSubMenu() {
        let workspaceMenu = new PopupMenu.PopupSubMenuMenuItem("Move to another workspace");
        let workspaceManager = global.workspace_manager;
        let numWorkspaces = workspaceManager.get_n_workspaces();
        let currentWorkspaceIndex = this.metaWindow.get_workspace().index();

        for (let i = 0; i < numWorkspaces; i++) {
            let wsIndex = i;
            let label = `Workspace ${i + 1}`;
            let iconName = "video-display-symbolic";

            if (wsIndex === currentWorkspaceIndex) {
                label += " (Current)";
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
            let minItem = new PopupMenu.PopupIconMenuItem("Minimize", "window-minimize-symbolic", St.IconType.SYMBOLIC);
            this._signals.connect(minItem, 'activate', () => { this.metaWindow.minimize(); });
            this.addMenuItem(minItem);
        }
        let maxLabel = isMinimized || isMaximized ? "Restore" : "Maximize";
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

        let closeItem = new PopupMenu.PopupIconMenuItem("Close", "window-close-symbolic", St.IconType.SYMBOLIC);
        this._signals.connect(closeItem, 'activate', () => { this.metaWindow.delete(global.get_current_time()); });
        this.addMenuItem(closeItem);
    }

    _addOpenAction() {
        let openItem = new PopupMenu.PopupIconMenuItem("Open", "media-playback-start-symbolic", St.IconType.SYMBOLIC);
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

        this._buildPreview();
    }

    _buildPreview() {
        const TARGET_WIDTH = 200;
        const TARGET_HEIGHT = 150;
        const MAX_LENGHT = 22;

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
        let truncatedTitle = titleText.length > MAX_LENGHT ? titleText.substring(0, MAX_LENGHT - 3) + "..." : titleText;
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
            style: 'padding: 2px; border-radius: 50%; background-color: transparent;',
            child: new St.Icon({
                icon_name: 'window-close-symbolic',
                icon_size: 12,
                style_class: 'window-preview-close-icon'
            })
        });

        closeBtn.connect('enter-event', () => {
            closeBtn.set_style('padding: 2px; border-radius: 50%; background-color: #e53935; color: #ffffff;');
            return Clutter.EVENT_STOP;
        });

        closeBtn.connect('leave-event', () => {
            closeBtn.set_style('padding: 2px; border-radius: 50%; background-color: transparent;');
            return Clutter.EVENT_STOP;
        });

        closeBtn.connect('button-press-event', (actor, event) => {
            if (event.get_button() === 1) {
                this._wasMinimized = false;
                this.applet.resetWindowOpacity();
                this.metaWindow.delete(global.get_current_time());
                this.applet.closeActivePreview();
                return Clutter.EVENT_STOP;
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

        let normalStyle = 'padding: 4px; border-radius: 6px; border: 1px solid transparent; margin: 2px;';
        let activeStyle = 'padding: 4px; border-radius: 6px; border: 1px solid transparent; background-color: rgba(255, 255, 255, 0.12); margin: 2px;';

        if (this.metaWindow.appears_focused) {
            this.actor.set_style(activeStyle);
        } else {
            this.actor.set_style(normalStyle);
        }

        this.actor.connect('enter-event', (actor, event) => {
            let related = event.get_related();
            if (isActorOrChild(this.actor, related)) return Clutter.EVENT_STOP;

            this.actor.add_style_pseudo_class('hover');
            this.actor.set_style(activeStyle);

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
            if (!this.metaWindow.appears_focused) {
                this.actor.set_style(normalStyle);
            }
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
                this.applet.closeActivePreview();
                if (this.metaWindow.minimized) {
                    this.metaWindow.unminimize();
                }
                Main.activateWindow(this.metaWindow, global.get_current_time());
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_STOP;
        });

        this.actor.connect('button-release-event', () => Clutter.EVENT_STOP);
    }

    destroy() {
        if (this._wasMinimized) {
            this.metaWindow.minimize();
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

        this.actor.set_reactive(true);
        if (this._boxPointer && this._boxPointer.actor) {
            this._boxPointer.actor.set_reactive(true);
        }

        this.actor.set_style('margin: 0px; padding: 0px;');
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

    hasMouseFocus() {
        return this._contentBox ? isPointerOverActor(this._contentBox) : false;
    }

    _buildContent() {
        this._contentBox = new St.BoxLayout({
            style_class: 'window-preview-menu-box',
            vertical: false,
            reactive: true
        });

        this._signals.connect(this.actor, 'enter-event', () => Clutter.EVENT_STOP);
        this._signals.connect(this.actor, 'motion-event', () => Clutter.EVENT_STOP);

        this._signals.connect(this._contentBox, 'button-press-event', () => Clutter.EVENT_STOP);
        this._signals.connect(this._contentBox, 'button-release-event', () => Clutter.EVENT_STOP);

        for (let i = 0; i < this.windows.length; i++) {
            let item = new WindowPreviewItem(this.applet, this.windows[i], this.launcher.app);
            this._contentBox.add_actor(item.actor);
        }

        this.addActor(this._contentBox);
    }

    destroy() {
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

        let windows = this.app.get_windows();
        let styleClass = 'window-list-item-box';

        if (windows.length > 0) styleClass += ' window-list-item-open';
        if (windows.length > 1) styleClass += ' window-list-item-multi';

        let iconBox = new Clutter.Actor({ width: 24, height: 24 });

        this._icon = this.app.create_icon_texture(24);
        this._icon.set_position(1, 0);
        iconBox.add_child(this._icon);

        this._badge = new St.Label({
            text: windows.length.toString(),
            style_class: 'window-list-item-badge',
            style: 'background-color: #35a2ff; color: #ffffff; border-radius: 9px; padding: 1px 4px; font-size: 9px; font-weight: bold;',
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE
        });

        this._badge.set_position(14, 0);
        iconBox.add_child(this._badge);

        if (windows.length > 1) {
            this._badge.show();
        } else {
            this._badge.hide();
        }

        let buttonContent = new St.BoxLayout({
            style_class: 'window-list-item-content',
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

        this._connectEvents();
    }

    isMouseOver() {
        return isPointerOverActor(this.actor);
    }

    _connectEvents() {
        this._signals.connect(this.actor, 'button-press-event', (actor, event) => {
            let buttonNum = event.get_button();
            if (buttonNum === 1) {
                this._handleClickLeft();
                return Clutter.EVENT_STOP;
            } else if (buttonNum === 2) {
                this.applet.closeActivePreview();
                this.app.open_new_window(-1);
                return Clutter.EVENT_STOP;
            } else if (buttonNum === 3) {
                this.applet.closeActivePreview();
                this._handleClickRight();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._signals.connect(this.actor, 'enter-event', (actor, event) => {
            this.actor.add_style_pseudo_class('hover');
            let windows = this.app.get_windows();

            let hadActivePreview = (this.applet._activePreviewButton !== null && this.applet._activePreviewButton !== this);

            if (hadActivePreview) {
                this.applet.closeActivePreview();
            }

            if (windows.length === 0) {
                return Clutter.EVENT_PROPAGATE;
            }

            this.applet._activePreviewButton = this;

            this._removeCloseTimeout();
            this._removeHoverTimeout();

            let delay = hadActivePreview ? 10 : 200;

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
                this.actor.remove_style_pseudo_class('hover');
            }

            return Clutter.EVENT_PROPAGATE;
        });
    }

    _showPreviewMenu(windows, animate = true) {
        this.applet.closeActivePreview();

        this.applet._activePreviewButton = this;
        this.actor.add_style_pseudo_class('hover');

        let menu = new WindowPreviewMenu(this, this.actor, windows);
        this.applet._activePreviewMenu = menu;
        Main.layoutManager.addChrome(menu.actor, {
            affectsInputRegion: true,
            affectsStruts: false
        });

        menu.actor.raise_top();
        menu.open(animate);
        this._startCloseTimeout();
    }

    _closePreviewMenu() {
        this.applet.closeActivePreview();
    }

    _startCloseTimeout() {
        this._removeCloseTimeout();
        this._closeTimeoutId = Mainloop.timeout_add(150, () => {
            let menu = this.applet._activePreviewMenu;
            if (!menu || this.applet._activePreviewButton !== this) {
                this._closeTimeoutId = 0;
                return false;
            }
            if (this.isMouseOver() || menu.hasMouseFocus()) {
                return true;
            }

            this._closeTimeoutId = 0;
            this.applet.closeActivePreview();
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
            this.applet.closeActivePreview();
            let win = currentWindows[0];
            if (win.appears_focused) {
                win.minimize();
            } else {
                Main.activateWindow(win, global.get_current_time());
            }
        } else if (currentWindows.length > 1) {
            if (this.applet._activePreviewButton === this && this.applet._activePreviewMenu) {
                this.applet.closeActivePreview();
            } else {
                this._showPreviewMenu(currentWindows, true);
            }
        } else {
            this.applet.closeActivePreview();
            this.app.activate();
        }
    }

    _handleClickRight() {
        let currentWindows = this.app.get_windows();
        let win = currentWindows.length > 0 ? currentWindows[0] : null;

        let menu = new AppContextMenu(this, this.actor, win, this.app);
        this.applet.menuManager.addMenu(menu);

        Main.uiGroup.add_actor(menu.actor);
        menu.actor.hide();
        menu.toggle();
    }

    destroy() {
        this._removeHoverTimeout();
        this._removeCloseTimeout();
        this._closePreviewMenu();
        this._signals.disconnectAllSignals();
        this.actor.destroy();
    }
}

class MyApplet extends Applet.Applet {
    constructor(metadata, orientation, panel_height, instance_id) {
        super(orientation, panel_height, instance_id);

        this.uuid = UUID;
        this.instance_id = instance_id;

        this.actor.connect('enter-event', () => {
            if (!global.settings.get_boolean('panel-edit-mode')) {
                this.actor.remove_style_pseudo_class('hover');
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._box = new St.BoxLayout({
            style_class: 'window-list-box',
            vertical: false,
            x_expand: true,
            y_expand: true
        });
        this.actor.add_actor(this._box);

        this._appSystem = Cinnamon.AppSystem.get_default();
        this._windowTracker = Cinnamon.WindowTracker.get_default();

        this.menuManager = new PopupMenu.PopupMenuManager(this);

        this._signals = new SignalManager.SignalManager();
        this._activePreviewButton = null;
        this._activePreviewMenu = null;
        this._isWindowDimmed = false;
        this._refreshTimeoutId = 0;

        this._registerSystemSignals();
        this._updatePanelEditMode();
        this.refreshAppList();
    }

    dimOtherWindows(targetMetaWindow) {
        let windowActors = global.get_window_actors();
        for (let i = 0; i < windowActors.length; i++) {
            let wa = windowActors[i];
            let metaWin = wa.get_meta_window();
            if (!metaWin) continue;

            let type = metaWin.get_window_type();
            if (type === Meta.WindowType.DESKTOP || type === Meta.WindowType.DOCK) {
                continue;
            }

            if (metaWin === targetMetaWindow) {
                wa.opacity = 200;
            } else {
                wa.opacity = 60;
            }
        }
        this._isWindowDimmed = true;
    }

    resetWindowOpacity() {
        if (!this._isWindowDimmed) return;
        let windowActors = global.get_window_actors();
        for (let i = 0; i < windowActors.length; i++) {
            let wa = windowActors[i];
            wa.opacity = 255;
        }
        this._isWindowDimmed = false;
    }

    closeActivePreview() {
        this.resetWindowOpacity();

        if (this._activePreviewMenu) {
            let menu = this._activePreviewMenu;
            this._activePreviewMenu = null;
            Mainloop.idle_add(() => {
                if (menu && menu.actor) {
                    try {
                        Main.layoutManager.removeChrome(menu.actor);
                    } catch(e) {
                        if (menu.actor.get_parent()) {
                            menu.actor.get_parent().remove_actor(menu.actor);
                        }
                    }
                }
                if (menu) {
                    menu.destroy();
                }
                return false;
            });
        }

        if (this._activePreviewButton) {
            let btn = this._activePreviewButton;
            this._activePreviewButton = null;
            btn.actor.remove_style_pseudo_class('hover');
            btn._removeHoverTimeout();
            btn._removeCloseTimeout();
        }
    }

    _queueRefreshAppList() {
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
            this.actor.set_style('background-color: transparent; background-image: none; border: none; padding: 0px;');
        } else {
            this.actor.set_style(null);
        }
    }

    _registerSystemSignals() {
        this._signals.connect(this._appSystem, 'app-state-changed', () => this._queueRefreshAppList());
        this._signals.connect(global.display, 'window-created', () => this._queueRefreshAppList());
        this._signals.connect(global.window_manager, 'destroy', () => this._queueRefreshAppList());
        this._signals.connect(global.workspace_manager, 'active-workspace-changed', () => this._queueRefreshAppList());
        this._signals.connect(global.settings, 'changed::panel-edit-mode', () => this._updatePanelEditMode());
    }

    on_applet_clicked(event) {
        return false;
    }

    refreshAppList() {
        this.closeActivePreview();
        this._box.destroy_all_children();

        let runningApps = this._appSystem.get_running();

        for (let i = 0; i < runningApps.length; i++) {
            let app = runningApps[i];
            let windows = app.get_windows();

            if (!windows || windows.length === 0) {
                continue;
            }

            let appBtn = new AppButton(this, app);
            this._box.add_actor(appBtn.actor);
        }
    }

    on_applet_removed_from_panel() {
        if (this._refreshTimeoutId > 0) {
            Mainloop.source_remove(this._refreshTimeoutId);
            this._refreshTimeoutId = 0;
        }
        this.closeActivePreview();
        this._signals.disconnectAllSignals();
    }
}

function main(metadata, orientation, panel_height, instance_id) {
    return new MyApplet(metadata, orientation, panel_height, instance_id);
}

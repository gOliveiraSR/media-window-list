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

const UUID = "media-window-list@gOliveiraSR";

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
        let maxLabel = "";
        let maxIcon = "";
        if (isMinimized || isMaximized) {
            maxLabel = "Restore";
            maxIcon = "window-restore-symbolic";
        } else {
            maxLabel = "Maximize";
            maxIcon = "window-maximize-symbolic";
        }
        //maxLabel = isMaximized ? "Restore" : "Maximize";
        //maxIcon = isMaximized ? "window-restore-symbolic" : "window-maximize-symbolic";

        let maxItem = new PopupMenu.PopupIconMenuItem(maxLabel, maxIcon, St.IconType.SYMBOLIC);
        this._signals.connect(maxItem, 'activate', () => {
            if (isMaximized) {
                this.metaWindow.unmaximize(Meta.MaximizeFlags.BOTH);
            } else if (!isMinimized && !isMaximized) {
                this.metaWindow.maximize(Meta.MaximizeFlags.BOTH);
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

class AppButton {
    constructor(applet, app) {
        this.applet = applet;
        this.app = app;

        this._signals = new SignalManager.SignalManager();

        let windows = this.app.get_windows();
        let styleClass = 'window-list-item-box';

        if (windows.length > 0) {
            styleClass += ' window-list-item-open';
        }

        this.actor = new St.Button({
            style_class: styleClass,
            reactive: true,
            can_focus: true,
            child: this.app.create_icon_texture(24)
        });

        this._connectEvents();
    }

    _connectEvents() {
        this._signals.connect(this.actor, 'button-press-event', (actor, event) => {
            let buttonNum = event.get_button();

            if (buttonNum === 1) {
                this._handleClickLeft();
                return Clutter.EVENT_STOP;
            } else if (buttonNum === 3) {
                this._handleClickRight();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _handleClickLeft() {
        let currentWindows = this.app.get_windows();
        if (currentWindows.length > 0) {
            let win = currentWindows[0];
            if (win.appears_focused) {
                win.minimize();
            } else {
                Main.activateWindow(win, global.get_current_time());
            }
        } else {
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
        this._signals.disconnectAllSignals();
        this.actor.destroy();
    }
}

class MyApplet extends Applet.Applet {
    constructor(metadata, orientation, panel_height, instance_id) {
        super(orientation, panel_height, instance_id);

        this.uuid = UUID;
        this.instance_id = instance_id;

        // Desativa o destaque/hover no container principal do applet
        this.actor.set_reactive(false);

        this._box = new St.BoxLayout({ style_class: 'window-list-box' });
        this.actor.add_actor(this._box);

        this._appSystem = Cinnamon.AppSystem.get_default();
        this._windowTracker = Cinnamon.WindowTracker.get_default();

        this.menuManager = new PopupMenu.PopupMenuManager(this);

        this._signals = new SignalManager.SignalManager();

        this._registerSystemSignals();
        this.refreshAppList();
    }

    _registerSystemSignals() {
        this._signals.connect(this._appSystem, 'app-state-changed', () => this.refreshAppList());
        this._signals.connect(global.display, 'window-created', () => this.refreshAppList());
        this._signals.connect(global.workspace_manager, 'active-workspace-changed', () => this.refreshAppList());
    }

    on_applet_clicked(event) {
        return false;
    }

    _onButtonPressEvent(actor, event) {
        let buttonNum = event.get_button();
        if (buttonNum === 3) {
            if (this._applet_context_menu) {
                this._applet_context_menu.toggle();
            }
            return Clutter.EVENT_STOP;
        }
        return super._onButtonPressEvent(actor, event);
    }

    refreshAppList() {
        this._box.destroy_all_children();

        let runningApps = this._appSystem.get_running();

        for (let i = 0; i < runningApps.length; i++) {
            let app = runningApps[i];
            let appBtn = new AppButton(this, app);
            this._box.add_actor(appBtn.actor);
        }
    }

    on_applet_removed_from_panel() {
        this._signals.disconnectAllSignals();
    }
}

function main(metadata, orientation, panel_height, instance_id) {
    return new MyApplet(metadata, orientation, panel_height, instance_id);
}

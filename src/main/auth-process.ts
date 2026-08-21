import {
  BrowserWindow,
  Menu,
  app,
  dialog,
  MenuItemConstructorOptions,
} from 'electron';
import {
  getAuthenticationURL,
  getGoogleLogOutUrl,
  getLogOutUrl,
  logout,
  loadTokens,
} from './auth-service';
import { createWindow } from './index';
import { beginHandoff, Handoff } from './windowHandoff.js';
import path from 'path';
import { is } from '@electron-toolkit/utils';
import { setLogingIn } from './loginState.js';
import { getAuthProcessStrings } from './auth-strings.js';

let win: BrowserWindow | null = null;
// The handoff the current login window owns, so that closing it can release
// the outgoing windows synchronously. Waiting for the window's own 'closed'
// event is too late: that arrives after a replacement login has already
// started its own handoff over the same windows, and would release the flags
// the new one just set.
let winHandoff: Handoff | null = null;

export function createAuthWindow(hasUsed: boolean, email: string) {
  destroyAuthWin();

  const existingWindows = BrowserWindow.getAllWindows();

  // Held in a local as well as the module-scoped `win`, so the callbacks below
  // always act on the window this call created even if a second login starts.
  const authWin = new BrowserWindow({
    width: 1000,
    height: 780,
    show: false,
    icon: path.join(__dirname, 'favicon.ico'),
    webPreferences: {
      devTools: is.dev,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  win = authWin;

  // Same handoff rule as createWindow(): the window the user is looking at
  // stays up until the login page has painted (see windowHandoff.ts). This
  // window used to be created visible and the app's window closed immediately
  // after, so the user watched an empty frame for the length of the round trip
  // to Auth0. The fallback reproduces the old behaviour, ten seconds later, if
  // the first paint never arrives: reveal this window anyway, so a hung login
  // page still ends up on screen rather than nothing.
  const revealAuthWin = (): void => {
    if (!authWin.isDestroyed() && !authWin.isVisible()) authWin.show();
  };

  const handoff = beginHandoff(existingWindows, revealAuthWin);
  winHandoff = handoff;

  const completeHandoff = (): void => {
    // A destroyed window means this login was abandoned — a second login
    // replaced it, or the flow moved on — and something else now owns the
    // outgoing windows. Closing them here would blank the screen the new
    // owner is still filling.
    if (authWin.isDestroyed()) return handoff.abandon();
    revealAuthWin();
    handoff.complete();
  };

  authWin.on('ready-to-show', () => {
    completeHandoff();
  });

  function workOffline() {
    handoff.abandon();
    setLogingIn(true);
    // Released rather than destroyed, for the same reason as the success
    // path: if this window is the only one left on screen — the login page
    // painted and the token exchange then failed — closing it here empties
    // the screen for the whole renderer boot. createWindow() closes it on
    // its own paint instead.
    createWindow();
    releaseAuthWin();
    setLogingIn(false);
  }

  const buildMenu = () => {
    const s = getAuthProcessStrings();
    return Menu.buildFromTemplate([
      {
        label: s.back,
        submenu: [
          {
            label: s.abortLogin,
            click() {
              return workOffline();
            },
          },
          ...(is.dev
            ? ([
                { role: 'toggleDevTools' },
              ] satisfies MenuItemConstructorOptions[])
            : []),
          {
            label: s.exit,
            click() {
              app.quit();
            },
          },
        ],
      },
    ]);
  };

  Menu.setApplicationMenu(buildMenu());

  const loadAuthUrl = () => {
    if (authWin.isDestroyed()) return Promise.resolve();
    return authWin.loadURL(getAuthenticationURL(hasUsed, email), {
      userAgent: 'Chrome',
    });
  };

  void loadAuthUrl().catch((error) => {
    if (error.code === 'ERR_NAME_NOT_RESOLVED') {
      // allow working offline
      workOffline();
    }
  });

  const {
    session: { webRequest },
  } = authWin.webContents;

  const filter = {
    urls: ['http://localhost/callback*'],
  };

  webRequest.onBeforeRequest(filter, async ({ url }) => {
    try {
      await loadTokens(url);
      handoff.abandon();
      setLogingIn(true);
      // Leave this window on screen and let createWindow() close it once the
      // app window has painted. Closing it here is what made the app vanish
      // for the second or two the renderer took to boot.
      createWindow();
      releaseAuthWin();
      setLogingIn(false);
    } catch (err) {
      if (authWin.isDestroyed()) return;
      // The dialog is modal to this window, so it has to be on screen first.
      // An Auth0 session that redirects straight to the callback commits no
      // document, so 'ready-to-show' never fires and this window is still
      // hidden — a sheet on an invisible window is one the user cannot answer.
      completeHandoff();
      const s = getAuthProcessStrings();
      const message = err instanceof Error ? err.message : String(err);
      const { response } = await dialog.showMessageBox(authWin, {
        type: 'error',
        title: s.loginFailed,
        message: s.tokenExchangeFailed,
        detail: message,
        buttons: [s.tryAgain, s.workOffline],
        defaultId: 0,
        cancelId: 1,
      });
      if (response === 0) void loadAuthUrl();
      else workOffline();
    }
  });

  // win.on('authenticated', () => {
  //   destroyAuthWin();
  // });

  if (is.dev) {
    authWin.webContents.openDevTools({ mode: 'detach' });
  }

  authWin.on('closed', () => {
    // This login is over, however it ended, so a handoff still waiting on a
    // paint that can no longer come must let go of the outgoing windows.
    handoff.abandon();
    // Only clear the reference if it still points at this window. 'closed'
    // arrives asynchronously, so a re-login that replaced `win` in the
    // meantime would otherwise have its own window dereferenced here.
    if (win === authWin) win = null;
  });
}

function destroyAuthWin() {
  if (!win) return;
  winHandoff?.abandon();
  winHandoff = null;
  win.close();
  win = null;
}

// Drop the reference without closing the window, for the case where another
// window's handoff will close it: the login window has to stay visible until
// the app window it hands off to has painted.
function releaseAuthWin() {
  winHandoff = null;
  win = null;
}

export function createLogoutWindow() {
  const googleLogoutWindow = new BrowserWindow({ show: false });

  googleLogoutWindow.loadURL(getGoogleLogOutUrl(), {
    userAgent: 'Chrome',
  });

  googleLogoutWindow.on('ready-to-show', () => {
    googleLogoutWindow.close();
  });

  const logoutWindow = new BrowserWindow({ show: false });

  logoutWindow.loadURL(getLogOutUrl(), { userAgent: 'Chrome' });

  logoutWindow.on('ready-to-show', async () => {
    logoutWindow.close();
    await logout();
  });
}

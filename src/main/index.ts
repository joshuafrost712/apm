import { app, shell, BrowserWindow, ipcMain, Menu, MenuItem } from 'electron';
import { join } from 'path';
import { electronApp, optimizer, is } from '@electron-toolkit/utils';
import icon from '../../resources/icon.png?asset';
import { appMenu } from './app-menu';
import { ipcMethods } from './ipcMethods.js';
import { checkMicrophonePermission } from './checkMicrophonePermission';
import { setAuthProcessStrings } from './auth-strings.js';
import { beginHandoff } from './windowHandoff.js';

const localString = { addToDict: 'Add to dictionary' };

// The windows this function created, i.e. the app's own renderer windows. A
// handoff may only wait for the incoming window's paint when it cannot leave
// two of these alive at the same time: they share one localStorage, one
// IndexedDB database and the Orbit sync cursor, so an overlap risks lost
// updates rather than merely costing memory. `schema.tsx` sets
// localStorage 'migration' to 'WAIT' during module evaluation, which is
// exactly the kind of write an already-running renderer must not see.
const rendererWindowIds = new Set<number>();

export function createWindow(): void {
  const existingWindows = BrowserWindow.getAllWindows();
  const replacingARenderer = existingWindows.some((w) =>
    rendererWindowIds.has(w.id)
  );

  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 1220,
    height: 768,
    show: false,
    // autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      devTools: true, // isDev,
      spellcheck: true,
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      webSecurity: false,
    },
  });

  rendererWindowIds.add(mainWindow.id);
  mainWindow.on('closed', () => {
    rendererWindowIds.delete(mainWindow.id);
  });

  // Hold the outgoing window(s) until this one paints (see windowHandoff.ts).
  // Closing them before 'ready-to-show' leaves the app with no window on
  // screen for as long as the replacement takes to boot, which is most of the
  // flashing during a login handoff. The fallback there does not reveal
  // mainWindow, because an unpainted window is the flash being removed.
  //
  // Replacing another renderer is the exception and keeps the old immediate
  // close, because waiting would run two renderers against the shared state
  // named above. That is the re-login path where a refresh token is already in
  // the keychain, and the offline fallbacks out of a login that never reached
  // its page. Those still blank the screen while the replacement boots;
  // removing that needs the renderer's own boot to tolerate an overlap, which
  // is a change for the people who own that sequence.
  const handoff = beginHandoff(existingWindows);

  appMenu();

  if (replacingARenderer) handoff.complete();

  mainWindow.on('ready-to-show', () => {
    mainWindow.show();
    handoff.complete();
  });

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('context-menu', (_event, params) => {
    const menu = new Menu();

    // Add each spelling suggestion
    const addSuggestion =
      (suggestion: string): (() => void) =>
      () =>
        mainWindow.webContents.replaceMisspelling(suggestion);
    for (const suggestion of params.dictionarySuggestions) {
      menu.append(
        new MenuItem({
          label: suggestion,
          click: addSuggestion(suggestion),
        })
      );
    }

    // Allow users to add the misspelled word to the dictionary
    if (params.misspelledWord) {
      menu.append(
        new MenuItem({
          label: localString.addToDict,
          click: () =>
            mainWindow.webContents.session.addWordToSpellCheckerDictionary(
              params.misspelledWord
            ),
        })
      );
    }

    if (params.misspelledWord) menu.popup();
  });

  if (is.dev) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  const chromeOpt = { userAgent: 'Chrome' };
  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'], chromeOpt);
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron');

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window);
  });

  ipcMain.handle('setAddToDict', async (_event, str) => {
    localString.addToDict = str;
  });

  ipcMain.handle('setAuthProcessStrings', async (_event, strings) => {
    setAuthProcessStrings(strings);
  });

  checkMicrophonePermission();

  createWindow();

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

// Quit when all windows are closed, except on macOS (there, it's common for
// applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q). This used to be a second, unconditional
// 'window-all-closed' handler registered here — since `app` is a plain
// EventEmitter, both it and ipcMethods.ts's handler would have fired on
// every occurrence, and this one (registered first, since ipcMethods() runs
// after it below) would call app.quit() unconditionally regardless of what
// ipcMethods.ts's getLogingIn() guard decided. There must be exactly one
// handler for this event; it now lives solely in ipcMethods.ts.

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
ipcMethods();

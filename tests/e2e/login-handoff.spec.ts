import { test, expect } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { launchApp, closeApp, isRenderer, waitForWindow } from './helpers';
import type { LaunchedApp } from './helpers';

/**
 * The login handoff must never leave the screen empty.
 *
 * Clicking "online" replaces the current window: the main process opens the
 * Auth0 login window and closes the renderer it came from. If the outgoing
 * window closes before the incoming one has painted, the app disappears for as
 * long as the round trip to Auth0 takes, which is the reported "login screen
 * flashes on and off".
 *
 * The check is an event timeline recorded in the main process, not a
 * screenshot: the outgoing renderer's 'closed' must not precede the login
 * window's 'ready-to-show' (its first paint), and the login window must not be
 * shown before that paint either.
 *
 * No credentials needed — this only drives the app up to the login page, so it
 * runs without VITE_TEST_EMAIL1/PW1, and even a tenant that rejects the
 * configured client id serves an error page, which paints like any other. It
 * does need network access to the Auth0 tenant, since a page that never loads
 * never paints.
 *
 * Only the first half of the handoff is covered. The return leg — login window
 * to authenticated app window — needs a real login, so it is verified by hand
 * on a channel where credentials work.
 */

interface HandoffEvent {
  event: string;
  id: number;
  url: string;
  t: number;
  // Every live window at the moment of the event, and whether it is on
  // screen. `visible` is Electron's own notion, which on macOS also folds in
  // occlusion, so it is only asserted where a false reading cannot be
  // mistaken for the defect.
  windows: { id: number; visible: boolean }[];
}

/**
 * Wait for whichever way this login goes: a login page in a new window, or a
 * new renderer because a stored refresh token made the login silent.
 */
async function waitForOutcome(
  app: ElectronApplication
): Promise<'login-page' | 'silent' | 'neither'> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const seen: { loginPage: boolean; renderers: number } = await app.evaluate(
      () => {
        const bag = globalThis as unknown as { __handoff?: HandoffEvent[] };
        const events = bag.__handoff ?? [];
        return {
          loginPage: events.some(
            (e) => e.event === 'ready-to-show' && e.url.includes('auth0.com')
          ),
          renderers: new Set(
            events.filter((e) => e.url.includes('index.html')).map((e) => e.id)
          ).size,
        };
      }
    );
    if (seen.loginPage) return 'login-page';
    if (seen.renderers > 1) return 'silent';
    await new Promise((r) => setTimeout(r, 250));
  }
  return 'neither';
}

test.describe('login window handoff', () => {
  let launched: LaunchedApp;

  test.beforeEach(async () => {
    launched = await launchApp();
  });

  test.afterEach(async () => {
    if (launched) await closeApp(launched);
  });

  test('keeps a window on screen while the login page loads', async () => {
    // The waits below sum well past the config's 60s default: app launch,
    // then the Welcome screen, then a login page over whatever network the
    // machine has. A slow load is the condition this test is about, so it
    // must not die of an opaque timeout before its own assertion runs.
    test.setTimeout(180_000);

    const { app } = launched;

    const welcome = await waitForWindow(app, isRenderer, 30_000);
    if (!welcome) throw new Error('renderer window should open');
    await welcome.waitForLoadState('domcontentloaded');
    await welcome
      .locator('#adminonline')
      .waitFor({ state: 'visible', timeout: 25_000 });

    // Record window lifecycle events in the main process, including the
    // windows that already exist, before anything can close or open.
    await app.evaluate(({ app: electronApp, BrowserWindow }) => {
      const bag = globalThis as unknown as { __handoff?: HandoffEvent[] };
      bag.__handoff = [];
      const stamp = (event: string, win: Electron.BrowserWindow) => {
        let url = '';
        try {
          if (!win.isDestroyed()) url = win.webContents.getURL();
        } catch {
          // webContents is gone on 'closed'; the id still identifies the window
        }
        const windows = BrowserWindow.getAllWindows()
          .filter((w) => !w.isDestroyed())
          .map((w) => ({ id: w.id, visible: w.isVisible() }));
        bag.__handoff?.push({ event, id: win.id, url, t: Date.now(), windows });
      };
      const track = (win: Electron.BrowserWindow) => {
        stamp('created', win);
        win.on('ready-to-show', () => stamp('ready-to-show', win));
        win.on('show', () => stamp('show', win));
        win.on('closed', () => stamp('closed', win));
      };
      for (const win of BrowserWindow.getAllWindows()) track(win);
      electronApp.on('browser-window-created', (_e, win) => track(win));
    });

    const welcomeId = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes('index.html')
      );
      return win?.id ?? -1;
    });
    expect(welcomeId).toBeGreaterThan(0);

    // Clear a leftover re-login guard so the login path actually runs, then
    // take the online route — ipc.login() with no keychain token opens the
    // Auth0 window (createAuthWindow).
    await welcome.evaluate(() => localStorage.removeItem('goingOnline'));
    await welcome.locator('#adminonline').click();

    // ipc.login() has two outcomes and only one of them opens a login window:
    // a refresh token in the OS keychain takes the silent path straight to a
    // new renderer instead. The keychain is not isolated by the profile dir
    // (see helpers.ts), so which one happens is a property of the machine.
    // Wait for either, then skip rather than time out opaquely on the silent
    // one.
    const outcome = await waitForOutcome(app);
    test.skip(
      outcome === 'silent',
      'a second renderer opened instead of a login window, so there is no ' +
        'handoff to observe: either a refresh token in the keychain made the ' +
        'login silent (the keychain is not isolated by the profile dir), or ' +
        'an existing Auth0 session redirected straight to the callback, or ' +
        'the tenant could not be reached at all'
    );
    expect(outcome, 'neither login outcome happened').toBe('login-page');

    const timeline: HandoffEvent[] = await app.evaluate(() => {
      const bag = globalThis as unknown as { __handoff?: HandoffEvent[] };
      return bag.__handoff ?? [];
    });

    const authPaint = timeline.find(
      (e) => e.event === 'ready-to-show' && e.url.includes('auth0.com')
    );
    if (!authPaint) throw new Error('login window never painted');

    const welcomeClosed = timeline.find(
      (e) => e.event === 'closed' && e.id === welcomeId
    );

    // The window the user was looking at must not vanish before the login
    // page has painted. `closed` may be absent if the handoff is still in
    // flight, which is also acceptable — what is not acceptable is a close
    // that lands first.
    if (welcomeClosed) {
      expect(
        welcomeClosed.t,
        `renderer closed ${authPaint.t - welcomeClosed.t}ms before the login page painted`
      ).toBeGreaterThanOrEqual(authPaint.t);
    }

    // And the login window must not be on screen before it has painted, which
    // is the other half of the flash: an empty frame for the length of the
    // load. Read at the window's own paint, not at its creation: that event
    // fires from inside the BrowserWindow constructor, before even a
    // show: true window has been put on screen, so it cannot tell the two
    // apart. This listener runs before the app's own 'ready-to-show' handler,
    // so a deferred window is still hidden here and an eager one is not.
    expect(
      authPaint.windows.find((w) => w.id === authPaint.id)?.visible,
      'login window was on screen before it had painted'
    ).toBe(false);

    // The outgoing window must still be there at the paint. This event is
    // stamped before the app's own 'ready-to-show' handler runs, so a window
    // missing here closed early rather than as part of the handoff. Whether
    // it also ignores mouse events for the wait is not asserted: Electron
    // exposes no getter for that flag.
    expect(
      authPaint.windows.some((w) => w.id === welcomeId),
      'outgoing window had already closed by the login page paint'
    ).toBe(true);
  });
});

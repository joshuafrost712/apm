import { BrowserWindow } from 'electron';

/**
 * Replacing one window with another without emptying the screen.
 *
 * Both `createWindow` and `createAuthWindow` swap the window the user is
 * looking at for a new one. The incoming window has nothing on it until its
 * first paint, so closing the outgoing one first leaves the app with no window
 * on screen for the whole of that load. This module owns the other order:
 * hold the outgoing window until the incoming one paints, then close it.
 *
 * Holding it has two costs, and both are handled here rather than at the call
 * sites, where they were easy to miss:
 *
 *  - the outgoing window stays clickable, so a user could act in a window that
 *    is about to be closed under them, mid-write. Clicking "Work Offline" on
 *    the Welcome screen starts a backup.sync, a memory.sync and an
 *    offlineSetup, and AppHead's beforeunload guard does not cover that route
 *    (isPreAuthPath exempts '/' and '/access/*'), so a close landing mid-way
 *    leaves a half-created offline user. Mouse events are ignored for the
 *    duration instead.
 *
 *    setIgnoreMouseEvents rather than setEnabled, deliberately: on macOS
 *    setEnabled(false) attaches a blank half-transparent sheet over the
 *    window, which would put a grey panel across the app for the length of
 *    every handoff. This defect is about what the screen does, so a
 *    mitigation may not repaint it.
 *
 *    Three costs, and the third is the awkward one. Keyboard activation still
 *    gets through. Electron exposes no getter for the flag, so this is the one
 *    part of the module a test cannot see. And the flag does not swallow a
 *    click, it passes it to the window below, titlebar and close button
 *    included: a user who clicks the held window during a slow handoff can
 *    activate whatever is behind it, which on a bare desktop means raising
 *    Finder over the login page that is about to appear. That is worse than a
 *    dead click and better than a half-created offline user, and it lasts only
 *    as long as the incoming window's first paint.
 *
 *  - a renderer can refuse to close (AppHead's beforeunload vetoes it while
 *    there are unsaved changes, a non-empty queue or a write in flight), and
 *    nothing here can force it. A window that survives its close gets its
 *    input back rather than being left inert on screen.
 */

// How long a handoff may wait for the incoming window's first paint before the
// outgoing window is closed anyway. Long enough for a slow renderer boot or a
// slow login page on venue wifi; short enough that a hung load cannot leave
// two windows up indefinitely.
export const handoffTimeoutMs = 10000;

// How long to give a close before treating a window that is still alive as
// having vetoed it. Electron reports nothing when a beforeunload handler
// cancels a close, so the survivor has to be observed.
const vetoCheckMs = 1000;

export interface Handoff {
  /** The incoming window has painted: close the outgoing window(s). */
  complete: () => void;
  /**
   * Another handoff now owns these windows; leave them alone and give their
   * input back. Call this BEFORE starting the handoff that takes over: two
   * live handoffs over one window would have this release undo the new one's
   * input block.
   */
  abandon: () => void;
}

export function beginHandoff(
  outgoing: BrowserWindow[],
  /** Runs just before the outgoing windows close on the fallback timer, for a
   *  caller whose incoming window should be revealed even unpainted. */
  onTimeout?: () => void
): Handoff {
  for (const w of outgoing) {
    if (!w.isDestroyed()) w.setIgnoreMouseEvents(true);
  }

  let settled = false;

  const releaseSurvivors = (): void => {
    for (const w of outgoing) {
      if (!w.isDestroyed()) w.setIgnoreMouseEvents(false);
    }
  };

  const complete = (): void => {
    if (settled) return;
    settled = true;
    clearTimeout(fallback);
    for (const w of outgoing) {
      if (!w.isDestroyed()) w.close();
    }
    setTimeout(releaseSurvivors, vetoCheckMs);
  };

  const abandon = (): void => {
    if (settled) return;
    settled = true;
    clearTimeout(fallback);
    releaseSurvivors();
  };

  const fallback = setTimeout(() => {
    onTimeout?.();
    complete();
  }, handoffTimeoutMs);

  return { complete, abandon };
}

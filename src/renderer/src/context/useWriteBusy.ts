import { useGlobal } from './useGlobal';

/**
 * Marks a user-initiated write as in flight, or done.
 *
 * `remoteBusy` means two different things: DataChanges recomputes it from the
 * Orbit request queue for background sync, and the mutation sites below set it
 * to hold off the user while a write commits. Only the second meaning may gate
 * a click, so the mutation sites set `writeBusy` as well and the click gates
 * read that.
 *
 * Both flags move together, from here rather than from each call site, because
 * a `writeBusy` left set refuses clicks until it clears. The one exception is a
 * release at a site that never cleared `remoteBusy` before, which uses
 * useReleaseClickGate below; `useTeamActions` is the only such site.
 *
 * This is a flag, not a counted lock: two overlapping writers share one
 * boolean, so the first release opens the gate for both. That matches how
 * `remoteBusy` has always behaved, and the mutation sites are modal dialogs or
 * single commits rather than concurrent work. Refcount it if that changes.
 */
export const useWriteBusy = (): ((busy: boolean) => void) => {
  const [, setWriteBusy] = useGlobal('writeBusy');
  const [, setRemoteBusy] = useGlobal('remoteBusy');

  return (busy: boolean) => {
    setWriteBusy(busy);
    setRemoteBusy(busy);
  };
};

/**
 * Reopens the click gate without touching `remoteBusy`.
 *
 * For a site that acquires with useWriteBusy but did not clear `remoteBusy`
 * before this change, because the busy tick did it once the request queue had
 * drained. Clearing `remoteBusy` at such a site would idle the progress bars
 * and re-enable the buttons while the write's own requests are still queued.
 * Do not reach for this anywhere else: a site that used to clear `remoteBusy`
 * must keep clearing it, through useWriteBusy.
 */
export const useReleaseClickGate = (): (() => void) => {
  const [, setWriteBusy] = useGlobal('writeBusy');
  return () => setWriteBusy(false);
};

/**
 * Whether DataChanges' periodic backstop may release a held write flag.
 *
 * Each mutation site releases `writeBusy` itself; this is the safety net for
 * one that fails without releasing, which would otherwise refuse clicks until
 * reload. It must not fire while the request queue still holds the write's own
 * requests, nor while a save or an import/export is outstanding.
 */
export const canReleaseWriteBusy = (
  writeBusy: boolean,
  syncBusy: boolean,
  saving: boolean,
  importexportBusy: boolean
): boolean => writeBusy && !syncBusy && !saving && !importexportBusy;

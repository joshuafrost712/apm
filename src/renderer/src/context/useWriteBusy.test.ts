import { canReleaseWriteBusy } from './useWriteBusy';

// The backstop in DataChanges is the only thing standing between a mutation
// that fails to release writeBusy and a session that refuses every click until
// reload, so its condition is worth pinning down on its own.
describe('canReleaseWriteBusy', () => {
  it('releases only when the flag is held and nothing else is outstanding', () => {
    expect(canReleaseWriteBusy(true, false, false, false)).toBe(true);
  });

  it('does nothing when no write flag is held', () => {
    expect(canReleaseWriteBusy(false, false, false, false)).toBe(false);
  });

  it('waits while the request queue still has the write in it', () => {
    // syncBusy is DataChanges' checkBusy: a non-empty Orbit request queue, or
    // spent orbitRetries, or no user yet.
    expect(canReleaseWriteBusy(true, true, false, false)).toBe(false);
  });

  it('waits while a save is in flight', () => {
    expect(canReleaseWriteBusy(true, false, true, false)).toBe(false);
  });

  it('waits while an import or export is running', () => {
    expect(canReleaseWriteBusy(true, false, false, true)).toBe(false);
  });

  it('waits if any blocker is set, over the whole truth table', () => {
    const bools = [false, true];
    bools.forEach((sync) =>
      bools.forEach((saving) =>
        bools.forEach((io) => {
          const expected = !sync && !saving && !io;
          expect(canReleaseWriteBusy(true, sync, saving, io)).toBe(expected);
          // never releases what was not held
          expect(canReleaseWriteBusy(false, sync, saving, io)).toBe(false);
        })
      )
    );
  });
});

import Coordinator from '@orbit/coordinator';
import JSONAPISource from '@orbit/jsonapi';

export const RELOAD_QUEUE_WAIT_MS = 10_000;

const queueLength = (
  coordinator: Coordinator | undefined,
  source: string
): number => {
  if (!coordinator?.sourceNames?.includes(source)) return 0;
  const remote = coordinator.getSource(source) as JSONAPISource;
  return remote?.requestQueue?.length ?? 0;
};

/** Count of requests still waiting to reach the server. */
export const pendingRequestCount = (
  coordinator: Coordinator | undefined
): number =>
  queueLength(coordinator, 'remote') + queueLength(coordinator, 'datachanges');

/**
 * Bounded wait for pending writes to reach the server before a full data
 * reload replaces local state with the server's copy.
 *
 * Deliberately NOT drainQueuesForLogout. That helper ends with
 * skipAllRemoteQueues(), discarding whatever is stuck — the right trade for a
 * logout, which the user has asked for and which cannot be deferred. A data
 * reload is different: it is optional and repeatable, so discarding a queued
 * write to serve it would lose the user's work and then overwrite the record
 * with server state, making the loss invisible. So this reports readiness and
 * leaves the decision to the caller, which refuses rather than skips.
 *
 * Returns true when both queues are empty and a reload is safe.
 */
export const queuesReadyForReload = async (
  waitForRemote: (label: string) => Promise<void>,
  waitForDataChanges: (label: string) => Promise<void>,
  coordinator: Coordinator | undefined,
  label: string,
  waitMs: number = RELOAD_QUEUE_WAIT_MS
): Promise<boolean> => {
  if (pendingRequestCount(coordinator) === 0) return true;
  const drain = Promise.all([
    waitForRemote(label).catch(() => {}),
    waitForDataChanges(label).catch(() => {}),
  ]);
  // The waiters resolve immediately when getGlobal('connected') is false, and
  // waitForIt otherwise runs for up to 2000 one-second tries, so neither the
  // resolved nor the rejected path is a usable bound for a menu action.
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, waitMs));
  await Promise.race([drain, timeout]);
  return pendingRequestCount(coordinator) === 0;
};

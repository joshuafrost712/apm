import Coordinator from '@orbit/coordinator';
import JSONAPISource from '@orbit/jsonapi';
import {
  pendingRequestCount,
  queuesReadyForReload,
} from './queuesReadyForReload';

const makeSource = (length: number) =>
  ({
    requestQueue: {
      length,
      skip: jest.fn().mockResolvedValue(undefined),
      retry: jest.fn().mockResolvedValue(undefined),
    },
  }) as unknown as JSONAPISource;

const makeCoordinator = (remote: JSONAPISource, datachanges: JSONAPISource) =>
  ({
    sourceNames: ['remote', 'datachanges'],
    getSource: (name: string) => (name === 'remote' ? remote : datachanges),
  }) as unknown as Coordinator;

const never = () => new Promise<void>(() => {});

describe('pendingRequestCount', () => {
  it('sums the remote and datachanges queues', () => {
    const coordinator = makeCoordinator(makeSource(2), makeSource(3));
    expect(pendingRequestCount(coordinator)).toBe(5);
  });

  it('is 0 for no coordinator and for absent sources', () => {
    expect(pendingRequestCount(undefined)).toBe(0);
    const partial = {
      sourceNames: ['memory'],
      getSource: () => undefined,
    } as unknown as Coordinator;
    expect(pendingRequestCount(partial)).toBe(0);
  });
});

describe('queuesReadyForReload', () => {
  it('is ready without waiting when both queues are already empty', async () => {
    const waitForRemote = jest.fn(never);
    const waitForDataChanges = jest.fn(never);
    const coordinator = makeCoordinator(makeSource(0), makeSource(0));

    await expect(
      queuesReadyForReload(
        waitForRemote,
        waitForDataChanges,
        coordinator,
        'refresh data'
      )
    ).resolves.toBe(true);

    // A menu action must not hang when there is nothing to wait for.
    expect(waitForRemote).not.toHaveBeenCalled();
    expect(waitForDataChanges).not.toHaveBeenCalled();
  });

  it('is ready once the waiters resolve and the queues have drained', async () => {
    const remote = makeSource(1);
    const datachanges = makeSource(0);
    const coordinator = makeCoordinator(remote, datachanges);
    const drain = async () => {
      (remote.requestQueue as unknown as { length: number }).length = 0;
    };

    await expect(
      queuesReadyForReload(drain, drain, coordinator, 'refresh data')
    ).resolves.toBe(true);
  });

  it('refuses after the timeout, and leaves the queue intact', async () => {
    jest.useFakeTimers();
    const remote = makeSource(1);
    const datachanges = makeSource(0);
    const coordinator = makeCoordinator(remote, datachanges);
    const waitForRemote = jest.fn(never);
    const waitForDataChanges = jest.fn(never);

    const pending = queuesReadyForReload(
      waitForRemote,
      waitForDataChanges,
      coordinator,
      'refresh data'
    );
    await jest.advanceTimersByTimeAsync(10_000);

    await expect(pending).resolves.toBe(false);
    expect(waitForRemote).toHaveBeenCalledWith('refresh data');
    expect(waitForDataChanges).toHaveBeenCalledWith('refresh data');
    // The point of this helper over drainQueuesForLogout: a write that has not
    // reached the server is never discarded to serve an optional reload.
    expect(remote.requestQueue.skip).not.toHaveBeenCalled();
    expect(datachanges.requestQueue.skip).not.toHaveBeenCalled();
    jest.useRealTimers();
  });

  it('refuses when a waiter resolves early but the queue is still occupied', async () => {
    // useWaitForRemoteQueue resolves immediately when `connected` is false, so
    // a resolved waiter is not evidence that anything was actually sent.
    const remote = makeSource(2);
    const coordinator = makeCoordinator(remote, makeSource(0));
    const resolveNow = async () => {};

    await expect(
      queuesReadyForReload(resolveNow, resolveNow, coordinator, 'refresh data')
    ).resolves.toBe(false);
    expect(remote.requestQueue.skip).not.toHaveBeenCalled();
  });

  it('swallows a rejecting waiter and judges by the queue', async () => {
    const remote = makeSource(1);
    const coordinator = makeCoordinator(remote, makeSource(0));
    const reject = () => Promise.reject(new Error('waitForIt failed'));

    await expect(
      queuesReadyForReload(reject, reject, coordinator, 'refresh data')
    ).resolves.toBe(false);
  });
});

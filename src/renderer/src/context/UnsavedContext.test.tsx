import React from 'react';
import { render } from '@testing-library/react';
import { GlobalProvider, GlobalState } from './GlobalContext';
import { UnsavedContext, UnsavedProvider } from './UnsavedContext';
import { useGlobal } from './useGlobal';

// UnsavedProvider pulls in localized strings, the snackbar and the confirm
// dialog; none of them take part in the gate under test.
jest.mock('react-redux', () => ({
  useSelector: () => ({ loadingTable: 'Loading table' }),
  shallowEqual: () => true,
}));
jest.mock('../hoc/SnackBar', () => ({
  useSnackBar: () => ({ showMessage: jest.fn() }),
}));
jest.mock('../components/AlertDialog', () => () => null);
jest.mock('../auth/bugsnagClient', () => ({}));

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Harness {
  checkSavedFn: (method: () => any) => void;
  setWriteBusy: (val: boolean) => void;
  setRemoteBusy: (val: boolean) => void;
  setImportexportBusy: (val: boolean) => void;
}

const setup = (): Harness => {
  const harness = {} as Harness;
  const Probe = () => {
    const { checkSavedFn } = React.useContext(UnsavedContext).state;
    const [, setWriteBusy] = useGlobal('writeBusy');
    const [, setRemoteBusy] = useGlobal('remoteBusy');
    const [, setImportexportBusy] = useGlobal('importexportBusy');
    harness.checkSavedFn = checkSavedFn;
    harness.setWriteBusy = setWriteBusy;
    harness.setRemoteBusy = setRemoteBusy;
    harness.setImportexportBusy = setImportexportBusy;
    return null;
  };
  render(
    <GlobalProvider init={{} as GlobalState}>
      <UnsavedProvider>
        <Probe />
      </UnsavedProvider>
    </GlobalProvider>
  );
  return harness;
};

describe('checkSavedFn waits on writeBusy, not remoteBusy', () => {
  // useGlobal keeps pending changes in module state, so each test states every
  // flag it depends on rather than trusting the initial state or test order.
  const start = (
    h: Harness,
    { writeBusy, remoteBusy }: { writeBusy: boolean; remoteBusy: boolean }
  ) => {
    h.setImportexportBusy(false);
    h.setRemoteBusy(remoteBusy);
    h.setWriteBusy(writeBusy);
  };

  it('runs the click while background sync has the remote busy', async () => {
    const h = setup();
    start(h, { writeBusy: false, remoteBusy: true });
    const method = jest.fn();

    h.checkSavedFn(method);
    await wait(100);

    // This is the defect P2 fixes. DataChanges recomputes remoteBusy from the
    // Orbit request queue every 5 seconds, and holds it true for as long as
    // orbitRetries is spent, so gating on it made ordinary navigation wait on
    // the background poller. Before the change this assertion fails.
    expect(method).toHaveBeenCalledTimes(1);
  });

  it('holds the click while a user-initiated write is in flight', async () => {
    const h = setup();
    start(h, { writeBusy: true, remoteBusy: true });
    const method = jest.fn();

    h.checkSavedFn(method);
    await wait(500);

    // The mutex still refuses: this is the team-create / consultant-check-commit
    // window that useTeamActions, AssignSection, ProjectSort, ConsultantCheck
    // and AudioTable hold, and that the MobileWorkflowSteps wait-message tests
    // assert on.
    expect(method).not.toHaveBeenCalled();

    h.setWriteBusy(false);
    await wait(1200);

    expect(method).toHaveBeenCalledTimes(1);
  });

  it('still holds the click while an import or export is running', async () => {
    const h = setup();
    start(h, { writeBusy: false, remoteBusy: false });
    h.setImportexportBusy(true);
    const method = jest.fn();

    h.checkSavedFn(method);
    await wait(500);

    expect(method).not.toHaveBeenCalled();

    h.setImportexportBusy(false);
    await wait(1200);

    expect(method).toHaveBeenCalledTimes(1);
  });
});

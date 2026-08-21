import { useContext, useState, ChangeEvent } from 'react';
import { shallowEqual, useSelector } from 'react-redux';
import { ICardsStrings, ISharedStrings } from '../../model';
import { cardsSelector, sharedSelector } from '../../selector';
import { useGlobal } from '../../context/useGlobal';
import { useReleaseClickGate, useWriteBusy } from '../../context/useWriteBusy';
import { TeamContext } from '../../context/TeamContext';
import { TokenContext } from '../../context/TokenProvider';
import { useRole } from '../../crud';
import { useSnackBar } from '../../hoc/SnackBar';
import { useMyNavigate } from '../../utils';
import { axiosPost } from '../../utils/axios';
import { validateEmail } from '../../utils/validateEmail';
import { errStatus } from '../../store/AxiosStatus';
import type { ITeamDialog } from './TeamDialog';

export function useTeamActions() {
  const ctx = useContext(TeamContext);
  const { teamCreate, isDeleting } = ctx.state;
  const setBusy = useWriteBusy(); //sets remoteBusy too, as this site always has
  const releaseClickGate = useReleaseClickGate(); //see handleAddCommit
  const [offline] = useGlobal('offline');
  const [connected] = useGlobal('connected');
  const [offlineOnly] = useGlobal('offlineOnly');
  const [isDeveloper] = useGlobal('developer');
  const { userIsSharedContentAdmin } = useRole();
  const tokenctx = useContext(TokenContext).state;
  const { showMessage } = useSnackBar();
  const navigate = useMyNavigate();

  const [openAdd, setOpenAdd] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [openContent, setOpenContent] = useState(false);
  const [email, setEmail] = useState('');
  const [validEmail, setValidEmail] = useState(false);
  const [contentStatus, setContentStatus] = useState('');

  const t: ICardsStrings = useSelector(cardsSelector, shallowEqual);
  const ts: ISharedStrings = useSelector(sharedSelector, shallowEqual);

  const handleAddClick = () => setOpenAdd(true);
  const handleImportClick = () => setImportOpen(true);
  const handleContentClick = () => setOpenContent(true);
  const handleAdded = () => setOpenAdd(false);
  const handleContentDone = () => {
    setContentStatus('');
    setEmail('');
    setOpenContent(false);
  };

  const handleAddCommit = (
    value: ITeamDialog,
    cb?: (id: string) => Promise<void>
  ) => {
    setBusy(true);
    // Release reopens the click gate only. On develop this site never cleared
    // remoteBusy at all; the busy tick did, once the request queue had
    // drained. createOrg keeps pushing workflow steps, note categories and the
    // group membership after this callback returns, so clearing remoteBusy
    // here would idle the progress bar, re-enable the team buttons and let
    // updateData start early.
    teamCreate(
      value.team,
      value.process ?? '',
      async (id: string) => {
        try {
          cb && (await cb(id));
          setOpenAdd(false);
        } finally {
          releaseClickGate();
        }
      },
      () => releaseClickGate()
    );
  };

  const handleEmailChange = (e: ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value.toLowerCase();
    setEmail(value);
    setValidEmail(validateEmail(value));
  };

  const handleSharedContentClick = () => {
    if (!validEmail) return;
    setValidEmail(false);
    setContentStatus(ts.saving);
    axiosPost(
      `users/sharedcreator/${encodeURIComponent(email)}/true`,
      null,
      tokenctx.accessToken || undefined
    )
      .then(() => {
        showMessage(t.creatorOK);
        handleContentDone();
      })
      .catch((err) => {
        setContentStatus(errStatus(err).errMsg);
      });
  };

  return {
    t,
    ts,
    offline,
    connected,
    offlineOnly,
    isDeveloper,
    userIsSharedContentAdmin,
    isDeleting,
    navigate,
    openAdd,
    importOpen,
    setImportOpen,
    openContent,
    email,
    validEmail,
    contentStatus,
    handleAddClick,
    handleImportClick,
    handleContentClick,
    handleAdded,
    handleContentDone,
    handleAddCommit,
    handleEmailChange,
    handleSharedContentClick,
  };
}

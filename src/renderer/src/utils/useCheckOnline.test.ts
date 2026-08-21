import Axios from 'axios';
import { Online } from './useCheckOnline';

jest.mock('axios');
jest.mock('../../api-variable', () => ({
  API_CONFIG: { host: 'https://api.test', snagId: '' },
}));
jest.mock('../store', () => ({
  resetOrbitError: jest.fn(),
}));
jest.mock('react-redux', () => ({
  useDispatch: jest.fn(),
}));
jest.mock('../context/useGlobal', () => ({
  useGetGlobal: jest.fn(),
  useGlobal: jest.fn(),
}));
jest.mock('../crud/orbitReset', () => ({
  orbitReset: jest.fn(),
}));
jest.mock('@bugsnag/js', () => ({
  pauseSession: jest.fn(),
  resumeSession: jest.fn(),
}));
jest.mock('../utils', () => ({
  LocalKey: { connected: 'connected' },
}));

const mockedGet = Axios.get as jest.MockedFunction<typeof Axios.get>;

// Online() takes a callback, so a test must wait for the promise chain to settle
// before asserting how many times that callback ran.
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Online', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports offline once and makes no request when doCheck is false', async () => {
    const cb = jest.fn();

    Online(false, cb);
    await flush();

    // The regression this guards: the early branch used to fall through to the
    // request, so the callback fired twice and the second answer overwrote the
    // first, contacting the server the offline check exists to avoid.
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(false);
    expect(mockedGet).not.toHaveBeenCalled();
  });

  it('reports online when the request succeeds', async () => {
    mockedGet.mockResolvedValue({});
    const cb = jest.fn();

    Online(true, cb);
    await flush();

    expect(mockedGet).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(true);
  });

  it('reports online when the server answers with an error status', async () => {
    // A response of any status proves the server was reachable.
    mockedGet.mockRejectedValue({ response: { status: 500 } });
    const cb = jest.fn();

    Online(true, cb);
    await flush();

    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(true);
  });

  it('reports offline when the request never reaches the server', async () => {
    mockedGet.mockRejectedValue({ message: 'Network Error' });
    const cb = jest.fn();

    Online(true, cb);
    await flush();

    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(false);
  });
});
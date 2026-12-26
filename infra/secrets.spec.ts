import { maskInCi, PARAMETERS, readDeploySecrets, validateSecrets } from './secrets';

const good = {
  pooledUrl: 'postgresql://u:p@ep-x-pooler.us-east-1.aws.neon.tech/db?sslmode=verify-full',
  directUrl: 'postgresql://u:p@ep-x.us-east-1.aws.neon.tech/db?sslmode=verify-full',
  alertEmail: 'ops@example.com',
};
const ssm = (parameters: Array<{ Name: string; Value: string }>, invalid: string[] = []) =>
  ({ send: jest.fn().mockResolvedValue({ Parameters: parameters, InvalidParameters: invalid }) }) as any;

describe('validateSecrets', () => {
  it('accepts a pooled URL, a direct URL and an email', () => {
    expect(validateSecrets(good)).toEqual(good);
  });

  it('rejects swapped endpoints, a bad email and missing values', () => {
    expect(() => validateSecrets({ ...good, pooledUrl: good.directUrl })).toThrow('pooled endpoint');
    expect(() => validateSecrets({ ...good, directUrl: good.pooledUrl })).toThrow('direct endpoint');
    expect(() => validateSecrets({ ...good, alertEmail: 'nope' })).toThrow('not an email');
    expect(() => validateSecrets({ pooledUrl: good.pooledUrl })).toThrow('required');
  });
});

describe('readDeploySecrets', () => {
  afterEach(() => { delete process.env.GITHUB_ACTIONS; jest.restoreAllMocks(); });

  it('reads all three decrypted parameters in one call', async () => {
    const client = ssm([
      { Name: PARAMETERS.pooledUrl, Value: good.pooledUrl }, { Name: PARAMETERS.directUrl, Value: good.directUrl },
      { Name: PARAMETERS.alertEmail, Value: good.alertEmail }]);
    expect(await readDeploySecrets(client)).toEqual(good);
    expect(client.send.mock.calls[0][0].input).toEqual({ Names: Object.values(PARAMETERS), WithDecryption: true });
  });

  it('names missing parameters and how to fix it', async () => {
    await expect(readDeploySecrets(ssm([], [PARAMETERS.directUrl]))).rejects.toThrow(/direct-database-url.*secrets:push/);
  });
});

describe('maskInCi', () => {
  afterEach(() => { delete process.env.GITHUB_ACTIONS; jest.restoreAllMocks(); });

  it('masks every value and both hostnames, only in GitHub Actions', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    maskInCi(good);
    expect(log).not.toHaveBeenCalled();
    process.env.GITHUB_ACTIONS = 'true';
    maskInCi(good);
    const masked = log.mock.calls.map(c => c[0]);
    for (const v of [good.pooledUrl, good.directUrl, good.alertEmail, 'ep-x-pooler.us-east-1.aws.neon.tech', 'ep-x.us-east-1.aws.neon.tech']) {
      expect(masked).toContain(`::add-mask::${v}`);
    }
  });
});

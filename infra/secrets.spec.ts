import { maskInCi, OPTIONAL_PARAMETERS, PARAMETERS, readDeploySecrets, validateSecrets, validateSettings } from './secrets';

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
    expect(client.send.mock.calls[0][0].input).toEqual({ Names: [...Object.values(PARAMETERS), ...Object.values(OPTIONAL_PARAMETERS)], WithDecryption: true });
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

describe('optional settings', () => {
  const arn = 'arn:aws:acm:us-east-1:123456789012:certificate/0a1b2c3d-4e5f-6789-abcd-ef0123456789';
  it('accepts a domain with its certificate, and a sender with or without a name', () => {
    expect(validateSettings({ webDomain: 'app.example.com', webCertificateArn: arn, emailFrom: ' App <alerts@example.com> ' }))
      .toEqual({ webDomain: 'app.example.com', webCertificateArn: arn, emailFrom: 'App <alerts@example.com>' });
    expect(validateSettings({ emailFrom: 'alerts@example.com' })).toEqual({ emailFrom: 'alerts@example.com' });
    expect(validateSettings({})).toEqual({});
  });
  it('rejects half a domain, a URL for a name, a certificate outside us-east-1 and a bad sender', () => {
    expect(() => validateSettings({ webDomain: 'app.example.com' })).toThrow('both');
    expect(() => validateSettings({ webDomain: 'https://app.example.com', webCertificateArn: arn })).toThrow('host name');
    expect(() => validateSettings({ webDomain: 'app.example.com', webCertificateArn: arn.replace('us-east-1', 'eu-west-1') })).toThrow('us-east-1');
    expect(() => validateSettings({ emailFrom: 'App alerts' })).toThrow('EMAIL_FROM');
  });
  it('reads them when present and is fine without them', async () => {
    const base = [{ Name: PARAMETERS.pooledUrl, Value: good.pooledUrl }, { Name: PARAMETERS.directUrl, Value: good.directUrl }, { Name: PARAMETERS.alertEmail, Value: good.alertEmail }];
    expect(await readDeploySecrets(ssm(base, Object.values(OPTIONAL_PARAMETERS)))).toEqual(good);
    const all = await readDeploySecrets(ssm([...base, { Name: OPTIONAL_PARAMETERS.webDomain, Value: 'app.example.com' },
      { Name: OPTIONAL_PARAMETERS.webCertificateArn, Value: arn }, { Name: OPTIONAL_PARAMETERS.emailFrom, Value: 'App <alerts@example.com>' }]));
    expect(all).toEqual({ ...good, webDomain: 'app.example.com', webCertificateArn: arn, emailFrom: 'App <alerts@example.com>' });
  });
});

import { once, resolveDatabaseUrl } from './database-url';

describe('resolveDatabaseUrl', () => {
  const ssm = (value?: string) => ({ send: jest.fn().mockResolvedValue({ Parameter: value === undefined ? undefined : { Value: value } }) });

  it('prefers DATABASE_URL and never calls SSM', async () => {
    const client = ssm('from-ssm');
    expect(await resolveDatabaseUrl({ DATABASE_URL: 'local', DATABASE_URL_PARAMETER: '/p' }, client)).toBe('local');
    expect(client.send).not.toHaveBeenCalled();
  });

  it('reads and decrypts the named SSM parameter', async () => {
    const client = ssm('postgres://pooled');
    expect(await resolveDatabaseUrl({ DATABASE_URL_PARAMETER: '/scheduling-app/database-url' }, client)).toBe('postgres://pooled');
    expect(client.send.mock.calls[0][0].input).toEqual({ Name: '/scheduling-app/database-url', WithDecryption: true });
  });

  it('fails clearly when nothing is configured or the parameter is empty', async () => {
    await expect(resolveDatabaseUrl({}, ssm('x'))).rejects.toThrow('DATABASE_URL_PARAMETER');
    await expect(resolveDatabaseUrl({ DATABASE_URL_PARAMETER: '/p' }, ssm())).rejects.toThrow('no value');
  });
});

describe('once', () => {
  it('shares one successful result', async () => {
    const init = jest.fn().mockResolvedValue('app');
    const get = once(init);
    expect(await Promise.all([get(), get(), get()])).toEqual(['app', 'app', 'app']);
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('retries after a failure instead of caching it', async () => {
    const init = jest.fn().mockRejectedValueOnce(new Error('ssm throttled')).mockResolvedValue('app');
    const get = once(init);
    await expect(get()).rejects.toThrow('ssm throttled');
    expect(await get()).toBe('app');
    expect(init).toHaveBeenCalledTimes(2);
  });
});

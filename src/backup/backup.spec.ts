import { gzipSync } from 'node:zlib';
import { Backup, decodeBackup, encodeBackup, insertionOrder } from './backup';
import { poolMax } from '../database/prisma.client';

const send = jest.fn();
jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn(() => ({ send })),
  PutObjectCommand: jest.fn((input) => ({ input })),
}));
jest.mock('../database/prisma.client', () => ({ ...jest.requireActual('../database/prisma.client'), prisma: {} }));
const createBackup = jest.fn();
jest.mock('./backup', () => ({ ...jest.requireActual('./backup'), createBackup: (...args: unknown[]) => createBackup(...args) }));

const sample: Backup = {
  format: 'scheduling-app-backup', version: 1, createdAt: '2027-01-02T03:04:05.678Z',
  migrations: ['m1', 'm2'], tables: { users: [{ id: 'u1' }], stores: [{ id: 's1' }, { id: 's2' }] },
};

describe('insertionOrder', () => {
  it('puts every table after the tables it references', () => {
    const order = insertionOrder(['store_users', 'stores', 'users', 'work_types'], [
      { child: 'stores', parent: 'users' }, { child: 'store_users', parent: 'stores' },
      { child: 'store_users', parent: 'users' }, { child: 'work_types', parent: 'stores' },
    ]);
    expect(order).toEqual(['users', 'stores', 'store_users', 'work_types']);
  });

  it('refuses cycles and self-references', () => {
    expect(() => insertionOrder(['a', 'b'], [{ child: 'a', parent: 'b' }, { child: 'b', parent: 'a' }])).toThrow('cycle');
    expect(() => insertionOrder(['a'], [{ child: 'a', parent: 'a' }])).toThrow('cycle');
  });
});

describe('backup file format', () => {
  it('round-trips through gzip', () => {
    expect(decodeBackup(encodeBackup(sample))).toEqual(sample);
  });

  it('rejects files that are not version-1 backups', () => {
    expect(() => decodeBackup(gzipSync(JSON.stringify({ hello: 'world' })))).toThrow('Not a scheduling-app backup');
    expect(() => decodeBackup(gzipSync(JSON.stringify({ ...sample, version: 2 })))).toThrow('Not a scheduling-app backup');
    expect(() => decodeBackup(Buffer.from('plain text'))).toThrow();
  });
});

describe('backup Lambda', () => {
  const { handler, backupKey, verifyBackup } = require('./lambda') as typeof import('./lambda');
  let logs: Array<Record<string, any>>;

  beforeEach(() => {
    send.mockReset().mockResolvedValue({}); createBackup.mockReset(); delete process.env.BACKUP_BUCKET;
    logs = [];
    const capture = (line: string) => { logs.push(JSON.parse(line)); };
    jest.spyOn(console, 'log').mockImplementation(capture);
    jest.spyOn(console, 'error').mockImplementation(capture);
  });
  afterEach(() => jest.restoreAllMocks());

  it('names objects by day, with a filesystem-safe timestamp', () => {
    expect(backupKey('2027-01-02T03:04:05.678Z')).toBe('daily/2027-01-02/scheduler-2027-01-02T03-04-05-678Z.json.gz');
  });

  it('writes the gzipped backup to the bucket', async () => {
    process.env.BACKUP_BUCKET = 'my-bucket';
    createBackup.mockResolvedValue(sample);
    const result = await handler();
    expect(result).toEqual(expect.objectContaining({ bucket: 'my-bucket', key: backupKey(sample.createdAt), rows: 3 }));
    const { input } = send.mock.calls[0][0];
    expect(input).toEqual(expect.objectContaining({ Bucket: 'my-bucket', Key: result.key, ContentType: 'application/gzip' }));
    expect(decodeBackup(input.Body)).toEqual(sample);
  });

  it('logs each step, ending with the key and both timestamps', async () => {
    process.env.BACKUP_BUCKET = 'my-bucket';
    createBackup.mockResolvedValue(sample);
    send.mockResolvedValue({ ETag: '"abc"' });
    const result = await handler({}, { awsRequestId: 'req-1' });
    expect(logs.map((l) => l.msg)).toEqual(['Backup started', 'Database read', 'Backup verified', 'Uploading to S3', 'Backup uploaded']);
    expect(logs.at(-1)).toEqual(expect.objectContaining({ level: 'info', awsRequestId: 'req-1', bucket: 'my-bucket', key: result.key,
      backupCreatedAt: sample.createdAt, uploadedAt: result.uploadedAt, rows: 3, etag: '"abc"' }));
  });

  it('logs the failing step and rethrows', async () => {
    process.env.BACKUP_BUCKET = 'my-bucket';
    createBackup.mockResolvedValue(sample);
    send.mockRejectedValue(new Error('Access Denied'));
    await expect(handler()).rejects.toThrow('Access Denied');
    expect(logs.at(-1)).toEqual(expect.objectContaining({ level: 'error', msg: 'Backup failed', step: 'upload', detail: 'Access Denied' }));
  });

  it('verification catches an encoding that lost rows', () => {
    expect(() => verifyBackup(sample, encodeBackup(sample))).not.toThrow();
    expect(() => verifyBackup(sample, encodeBackup({ ...sample, tables: { ...sample.tables, stores: [] } }))).toThrow('does not match');
  });

  it('fails before touching the database when no bucket is configured', async () => {
    await expect(handler()).rejects.toThrow('BACKUP_BUCKET');
    expect(createBackup).not.toHaveBeenCalled();
  });
});

describe('poolMax', () => {
  it('reads a positive integer, or leaves the driver default when unset', () => {
    expect(poolMax(undefined)).toBeUndefined();
    expect(poolMax('')).toBeUndefined();
    expect(poolMax('2')).toBe(2);
    for (const bad of ['0', '-1', '1.5', 'two']) expect(() => poolMax(bad)).toThrow('DATABASE_POOL_MAX');
  });
});

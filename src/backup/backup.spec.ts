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
  const { handler, backupKey } = require('./lambda') as typeof import('./lambda');

  beforeEach(() => { send.mockReset(); createBackup.mockReset(); delete process.env.BACKUP_BUCKET; });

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

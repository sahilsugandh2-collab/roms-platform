import { StorageService } from '../../src/common/storage/storage.service';

describe('StorageService', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
  });

  it('defaults to local disk when Supabase env vars are unset', () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const svc = new StorageService();
    expect(svc.driver()).toBe('local');
    expect(svc.getStatus()).toEqual({ driver: 'local', bucket: null, configured: false });
  });

  it('selects Supabase Storage driver when URL and service role key are set', () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co/';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.SUPABASE_STORAGE_BUCKET = 'roms-uploads';
    const svc = new StorageService();
    expect(svc.driver()).toBe('supabase');
    expect(svc.getStatus()).toEqual({ driver: 'supabase', bucket: 'roms-uploads', configured: true });
  });

  it('rejects path traversal segments strictly', () => {
    const svc = new StorageService();
    expect(svc.validateObjectPath('bills', 'abc-123.jpg')).toEqual({
      safeFolder: 'bills',
      safeFileName: 'abc-123.jpg',
      objectPath: 'bills/abc-123.jpg',
    });
    expect(svc.validateObjectPath('../etc', 'passwd')).toBeNull();
    expect(svc.validateObjectPath('bills', '..secret.jpg')).toBeNull();
    expect(svc.validateObjectPath('bills/nested', 'file.jpg')).toBeNull();
  });

  it('uploads to Supabase Storage and generates a signed read URL', async () => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
    process.env.SUPABASE_STORAGE_BUCKET = 'roms-uploads';

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => '' })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ signedURL: '/object/sign/roms-uploads/bills/a.jpg?token=tok' }),
      });
    global.fetch = fetchMock as any;

    const svc = new StorageService();
    const saved = await svc.save(Buffer.from('fake-jpeg'), 'bill.jpg', 'image/jpeg', 'bills');
    expect(saved.driver).toBe('supabase');
    expect(saved.url).toMatch(/^\/uploads\/bills\/[a-f0-9-]+\.jpg$/);

    const signed = await svc.createSignedUrl('bills/a.jpg', 3600);
    expect(signed).toBe('https://example.supabase.co/storage/v1/object/sign/roms-uploads/bills/a.jpg?token=tok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

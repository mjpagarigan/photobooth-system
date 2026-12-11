import { assertEquals } from 'jsr:@std/assert@1';
import type { AdminClient } from '../_shared/supabase.ts';
import { type ClaimedJob, processGooglePhotosSyncQueue } from '../sync-google-photos/index.ts';

type MockConfig = {
  id: number;
  connected_email: string | null;
  album_id: string | null;
  album_title: string | null;
  album_share_url: string | null;
  refresh_token_encrypted: string | null;
  enabled: boolean;
};

function createSyncAdmin(config: MockConfig | null, jobs: ClaimedJob[]) {
  const configMutations: unknown[] = [];
  const completed: { jobId: string; mediaId: string }[] = [];
  const failed: { jobId: string; errorMessage: string }[] = [];

  const admin = {
    from(table: string) {
      return {
        select() {
          return {
            eq() {
              return {
                maybeSingle() {
                  return Promise.resolve({
                    data: table === 'google_photos_config' ? config : null,
                    error: null,
                  });
                },
              };
            },
          };
        },
        update(payload: unknown) {
          configMutations.push({ table, payload });
          return {
            eq() {
              return Promise.resolve({ data: null, error: null });
            },
          };
        },
      };
    },
    rpc(fn: string, args?: Record<string, unknown>) {
      if (fn === 'claim_google_photos_sync') {
        return Promise.resolve({ data: jobs, error: null });
      }
      if (fn === 'complete_google_photos_sync') {
        completed.push({
          jobId: String(args?.p_job_id ?? ''),
          mediaId: String(args?.p_google_media_id ?? ''),
        });
        return Promise.resolve({ data: null, error: null });
      }
      if (fn === 'fail_google_photos_sync') {
        failed.push({
          jobId: String(args?.p_job_id ?? ''),
          errorMessage: String(args?.p_error_message ?? ''),
        });
        return Promise.resolve({ data: null, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };

  return {
    admin: admin as unknown as AdminClient,
    configMutations,
    completed,
    failed,
  };
}

const REAL_ENV = (key: string): string | undefined => {
  const map: Record<string, string> = {
    GOOGLE_CLIENT_ID: 'real-client-id',
    GOOGLE_CLIENT_SECRET: 'real-client-secret',
  };
  return map[key];
};

Deno.test('syncs multiple albums in one batch using the shared OAuth token even when global enabled is false', async () => {
  const jobs: ClaimedJob[] = [
    {
      id: 'job-a',
      session_id: '11111111-1111-4111-8111-111111111111',
      storage_object_path: '12-11-2026/a.jpg',
      storage_backend: 'r2',
      album_id: 'album_event_a',
      attempt_count: 1,
    },
    {
      id: 'job-b',
      session_id: '22222222-2222-4222-8222-222222222222',
      storage_object_path: '12-11-2026/b.jpg',
      storage_backend: 'r2',
      album_id: 'album_event_b',
      attempt_count: 1,
    },
  ];

  const { admin, configMutations, completed, failed } = createSyncAdmin(
    {
      id: 1,
      connected_email: 'shared@example.org',
      album_id: 'legacy_other_album',
      album_title: 'Legacy',
      album_share_url: null,
      refresh_token_encrypted: 'shared-refresh-token',
      enabled: false,
    },
    jobs,
  );

  const albumUploads: { albumId: string | null | undefined; uploadToken: string }[] = [];
  let tokenRefreshes = 0;

  const result = await processGooglePhotosSyncQueue(admin, {
    getEnv: REAL_ENV,
    refreshGoogleAccessToken: () => {
      tokenRefreshes += 1;
      return Promise.resolve('access-token-shared');
    },
    readUploadedBytes: () => Promise.resolve(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])),
    uploadBytesToGooglePhotos: (_token, _bytes, fileName) => Promise.resolve(`upload_${fileName}`),
    addMediaItemToAlbum: (_token, albumId, uploadToken) => {
      albumUploads.push({ albumId, uploadToken });
      return Promise.resolve(`media_${albumId}`);
    },
  });

  assertEquals(result, { processed: 2, succeeded: 2, failed: 0 });
  assertEquals(tokenRefreshes, 1);
  assertEquals(configMutations.length, 0);
  assertEquals(albumUploads, [
    { albumId: 'album_event_a', uploadToken: 'upload_photostrip_11111111.jpg' },
    { albumId: 'album_event_b', uploadToken: 'upload_photostrip_22222222.jpg' },
  ]);
  assertEquals(completed, [
    { jobId: 'job-a', mediaId: 'media_album_event_a' },
    { jobId: 'job-b', mediaId: 'media_album_event_b' },
  ]);
  assertEquals(failed, []);
});

Deno.test('fails only jobs missing any target album without creating or mutating row id = 1', async () => {
  const jobs: ClaimedJob[] = [
    {
      id: 'job-missing',
      session_id: '33333333-3333-4333-8333-333333333333',
      storage_object_path: '12-11-2026/missing.jpg',
      storage_backend: 'r2',
      album_id: null,
      attempt_count: 1,
    },
    {
      id: 'job-valid',
      session_id: '44444444-4444-4444-8444-444444444444',
      storage_object_path: '12-11-2026/valid.jpg',
      storage_backend: 'r2',
      album_id: 'album_event_b',
      attempt_count: 1,
    },
  ];

  const { admin, configMutations, completed, failed } = createSyncAdmin(
    {
      id: 1,
      connected_email: 'shared@example.org',
      album_id: null,
      album_title: null,
      album_share_url: null,
      refresh_token_encrypted: 'shared-refresh-token',
      enabled: false,
    },
    jobs,
  );

  const result = await processGooglePhotosSyncQueue(admin, {
    getEnv: REAL_ENV,
    refreshGoogleAccessToken: () => Promise.resolve('access-token-shared'),
    readUploadedBytes: () => Promise.resolve(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])),
    uploadBytesToGooglePhotos: () => Promise.resolve('upload_valid'),
    addMediaItemToAlbum: (_token, albumId) => Promise.resolve(`media_${albumId}`),
  });

  assertEquals(result, { processed: 2, succeeded: 1, failed: 1 });
  assertEquals(configMutations.length, 0);
  assertEquals(completed, [{ jobId: 'job-valid', mediaId: 'media_album_event_b' }]);
  assertEquals(failed, [
    {
      jobId: 'job-missing',
      errorMessage: 'No target Google Photos album configured for this photo.',
    },
  ]);
});

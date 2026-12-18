import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1';
import type { AdminClient } from '../_shared/supabase.ts';
import {
  createGooglePhotosAuthHandler,
  escapeHtml,
  handler,
  OAUTH_SCOPES,
  renderOAuthCallbackPage,
} from '../google-photos-auth/index.ts';

type MockConfigRow = {
  connected_email: string | null;
  album_id: string | null;
  album_title: string | null;
  album_share_url: string | null;
  refresh_token_encrypted: string | null;
  enabled: boolean;
};

function createMockAdmin(options: {
  config: MockConfigRow | null;
  statsRow?: {
    synced_count: number;
    pending_count: number;
    failed_count: number;
    last_synced_at: string | null;
  };
}) {
  const mutations: { table: string; op: string; payload: unknown }[] = [];
  const rpcCalls: { fn: string; args: Record<string, unknown> | undefined }[] = [];

  const admin = {
    from(table: string) {
      return {
        select() {
          return {
            eq() {
              return {
                maybeSingle() {
                  return Promise.resolve({ data: options.config, error: null });
                },
              };
            },
          };
        },
        update(payload: unknown) {
          mutations.push({ table, op: 'update', payload });
          return {
            eq() {
              return Promise.resolve({ data: null, error: null });
            },
          };
        },
        insert(payload: unknown) {
          mutations.push({ table, op: 'insert', payload });
          return Promise.resolve({ data: null, error: null });
        },
      };
    },
    rpc(fn: string, args?: Record<string, unknown>) {
      rpcCalls.push({ fn, args });
      if (fn === 'get_google_photos_sync_stats') {
        return Promise.resolve({
          data: options.statsRow ? [options.statsRow] : [],
          error: null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
  };

  return {
    admin: admin as unknown as AdminClient,
    mutations,
    rpcCalls,
  };
}

function postAuth(body: unknown): Request {
  return new Request('https://example.test/functions/v1/google-photos-auth', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer test-token-value-12345' },
    body: JSON.stringify(body),
  });
}

const TEST_ENV = (key: string): string | undefined => {
  const map: Record<string, string> = {
    GOOGLE_CLIENT_ID: 'client-id',
    GOOGLE_CLIENT_SECRET: 'client-secret',
    SUPABASE_URL: 'https://project.example.test',
  };
  return map[key];
};

Deno.test('GET ?error escapes HTML payloads and serves Apple light styling with strict CSP', async () => {
  const payload = '<script>alert(1)</script>';
  const request = new Request(
    `https://example.test/functions/v1/google-photos-auth?error=${encodeURIComponent(payload)}`,
    { method: 'GET' },
  );

  const response = await handler(request);
  assertEquals(response.status, 400);
  assertEquals(response.headers.get('content-type'), 'text/html; charset=utf-8');
  assertEquals(
    response.headers.get('content-security-policy'),
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  );
  assertEquals(response.headers.get('x-content-type-options'), 'nosniff');
  assertEquals(response.headers.get('referrer-policy'), 'no-referrer');
  assertEquals(response.headers.get('cache-control'), 'no-store');

  const html = await response.text();
  assertStringIncludes(html, '&lt;script&gt;alert(1)&lt;/script&gt;');
  assertEquals(html.includes('<script>'), false);
  assertStringIncludes(html, '#f5f5f7');
  assertStringIncludes(html, '#ffffff');
  assertStringIncludes(html, '#d70015');
  assertStringIncludes(html, '#ffecee');
  assertStringIncludes(html, 'viewport-fit=cover');
  assertStringIncludes(html, 'color-scheme');
  assertEquals(html.includes('#09090b'), false);
  assertEquals(html.includes('#18181b'), false);
  assertEquals(html.includes('Segoe UI'), false);
});

Deno.test('renderOAuthCallbackPage escapes connected email and uses Apple success palette', () => {
  const html = renderOAuthCallbackPage({
    kind: 'connected',
    email: 'operator+"<img src=x>"@example.org',
  });

  assertStringIncludes(html, 'Google Photos Connected');
  assertStringIncludes(html, 'operator+&quot;&lt;img src=x&gt;&quot;@example.org');
  assertEquals(html.includes('<img src=x>'), false);
  assertStringIncludes(html, '#1b6f30');
  assertStringIncludes(html, '#e3f5e7');
  assertStringIncludes(html, '#f5f5f7');
});

Deno.test('escapeHtml neutralizes HTML metacharacters', () => {
  assertEquals(
    escapeHtml(`& < > " '`),
    '&amp; &lt; &gt; &quot; &#39;',
  );
});

Deno.test('OAUTH_SCOPES only requests supported post-March-2025 Google Photos scopes', () => {
  const scopes = OAUTH_SCOPES.split(' ');
  assertEquals(scopes.includes('https://www.googleapis.com/auth/photoslibrary'), false);
  assertEquals(scopes.includes('https://www.googleapis.com/auth/photoslibrary.sharing'), false);
  assertEquals(scopes.includes('https://www.googleapis.com/auth/photoslibrary.appendonly'), true);
  assertEquals(
    scopes.includes('https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata'),
    true,
  );
  assertEquals(
    scopes.includes('https://www.googleapis.com/auth/photoslibrary.edit.appcreateddata'),
    true,
  );
});

Deno.test('POST get-status forwards albumId and verifies Google refresh token health', async () => {
  const { admin, rpcCalls } = createMockAdmin({
    config: {
      connected_email: 'shared@example.org',
      album_id: 'legacy_album',
      album_title: 'Legacy Album',
      album_share_url: 'https://photos.app.goo.gl/legacy',
      refresh_token_encrypted: 'rtok',
      enabled: true,
    },
    statsRow: {
      synced_count: 7,
      pending_count: 2,
      failed_count: 1,
      last_synced_at: '2026-12-11T10:00:00.000Z',
    },
  });

  let refreshCount = 0;
  let shouldFail = false;
  const authHandler = createGooglePhotosAuthHandler({
    createAdminClient: () => admin,
    authenticateBooth: () => Promise.resolve({ id: 'booth-1' } as never),
    getEnv: TEST_ENV,
    refreshGoogleAccessToken: () => {
      refreshCount += 1;
      if (shouldFail) {
        return Promise.reject(new Error('Google authentication failed: invalid_grant'));
      }
      return Promise.resolve('access-token');
    },
  });

  const response = await authHandler(postAuth({ action: 'get-status', albumId: '  album_laptop_b  ' }));
  assertEquals(response.status, 200);
  const body = await response.json();
  assertEquals(body.config.connectedEmail, 'shared@example.org');
  assertEquals(body.stats.syncedCount, 7);
  assertEquals(body.stats.pendingCount, 2);
  assertEquals(body.stats.failedCount, 1);
  assertEquals(body.authValid, true);
  assertEquals(body.authError, null);
  assertEquals(refreshCount, 1);
  assertEquals(rpcCalls, [
    { fn: 'get_google_photos_sync_stats', args: { p_album_id: 'album_laptop_b' } },
  ]);

  // Cached poll does not call Google again within TTL
  const cachedRes = await authHandler(postAuth({ action: 'get-status', albumId: 'album_laptop_b' }));
  assertEquals((await cachedRes.json()).authValid, true);
  assertEquals(refreshCount, 1);

  // verifyAuth: true bypasses cache and surfaces invalid_grant cleanly
  shouldFail = true;
  const forcedRes = await authHandler(
    postAuth({ action: 'get-status', albumId: 'album_laptop_b', verifyAuth: true }),
  );
  const forcedBody = await forcedRes.json();
  assertEquals(forcedRes.status, 200);
  assertEquals(forcedBody.hasRefreshToken, true);
  assertEquals(forcedBody.authValid, false);
  assertStringIncludes(forcedBody.authError, 'invalid_grant');
  assertEquals(refreshCount, 2);
});

Deno.test('POST save-config and create-album do not overwrite google_photos_config row id = 1', async () => {
  const { admin, mutations } = createMockAdmin({
    config: {
      connected_email: 'shared@example.org',
      album_id: 'legacy_album',
      album_title: 'Legacy Album',
      album_share_url: 'https://photos.app.goo.gl/legacy',
      refresh_token_encrypted: 'rtok',
      enabled: true,
    },
  });

  const authHandler = createGooglePhotosAuthHandler({
    createAdminClient: () => admin,
    authenticateBooth: () => Promise.resolve({ id: 'booth-1' } as never),
    getEnv: TEST_ENV,
    refreshGoogleAccessToken: () => Promise.resolve('access-token'),
    createAlbumInGooglePhotos: (_token, title) =>
      Promise.resolve({
        albumId: 'created_album_event_b',
        albumTitle: title,
        shareUrl: 'https://photos.app.goo.gl/event-b',
      }),
  });

  const saveRes = await authHandler(
    postAuth({
      action: 'save-config',
      config: {
        connectedEmail: 'shared@example.org',
        albumId: 'album_event_b',
        albumTitle: 'Event B',
        albumShareUrl: 'https://photos.app.goo.gl/event-b',
        enabled: true,
      },
    }),
  );
  assertEquals(saveRes.status, 200);

  const createRes = await authHandler(postAuth({ action: 'create-album', title: 'Event B Gala' }));
  assertEquals(createRes.status, 200);
  const createdBody = await createRes.json();
  assertEquals(createdBody.data.albumId, 'created_album_event_b');
  assertEquals(mutations.length, 0);
});

Deno.test('POST test-upload targets caller albumId without mutating row id = 1 and rejects when no album is configured', async () => {
  const uploadedTo: (string | null | undefined)[] = [];
  let createdAlbumCalled = false;

  const { admin, mutations } = createMockAdmin({
    config: {
      connected_email: 'shared@example.org',
      album_id: 'legacy_album',
      album_title: 'Legacy Album',
      album_share_url: null,
      refresh_token_encrypted: 'rtok',
      enabled: false,
    },
  });

  const authHandler = createGooglePhotosAuthHandler({
    createAdminClient: () => admin,
    authenticateBooth: () => Promise.resolve({ id: 'booth-1' } as never),
    getEnv: TEST_ENV,
    refreshGoogleAccessToken: () => Promise.resolve('access-token'),
    createAlbumInGooglePhotos: () => {
      createdAlbumCalled = true;
      return Promise.resolve({ albumId: 'unexpected', albumTitle: 'Unexpected', shareUrl: '' });
    },
    uploadBytesToGooglePhotos: () => Promise.resolve('test-upload-token'),
    addMediaItemToAlbum: (_token, albumId) => {
      uploadedTo.push(albumId);
      return Promise.resolve('media-1');
    },
  });

  const resWithAlbum = await authHandler(
    postAuth({ action: 'test-upload', albumId: 'album_laptop_b', albumTitle: 'Event B' }),
  );
  assertEquals(resWithAlbum.status, 200);
  const bodyWithAlbum = await resWithAlbum.json();
  assertEquals(bodyWithAlbum.data.success, true);
  assertStringIncludes(bodyWithAlbum.data.message, 'Event B');
  assertEquals(uploadedTo, ['album_laptop_b']);
  assertEquals(mutations.length, 0);

  const emptyAdmin = createMockAdmin({
    config: {
      connected_email: 'shared@example.org',
      album_id: null,
      album_title: null,
      album_share_url: null,
      refresh_token_encrypted: 'rtok',
      enabled: false,
    },
  });
  const emptyHandler = createGooglePhotosAuthHandler({
    createAdminClient: () => emptyAdmin.admin,
    authenticateBooth: () => Promise.resolve({ id: 'booth-1' } as never),
    getEnv: TEST_ENV,
    createAlbumInGooglePhotos: () => {
      createdAlbumCalled = true;
      return Promise.resolve({ albumId: 'unexpected', albumTitle: 'Unexpected', shareUrl: '' });
    },
  });

  const resMissing = await emptyHandler(postAuth({ action: 'test-upload' }));
  assertEquals(resMissing.status, 200);
  const bodyMissing = await resMissing.json();
  assertEquals(bodyMissing.data.success, false);
  assertEquals(bodyMissing.data.message, 'No target Google Photos album selected on this laptop.');
  assertEquals(createdAlbumCalled, false);
  assertEquals(emptyAdmin.mutations.length, 0);
});

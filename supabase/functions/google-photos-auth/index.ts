import { errorResponse, jsonResponse, readJson, requestId } from '../_shared/http.ts';
import { type AdminClient, authenticateBooth, createAdminClient } from '../_shared/supabase.ts';
import {
  addMediaItemToAlbum,
  createAlbumInGooglePhotos,
  listGooglePhotosAlbums,
  refreshGoogleAccessToken,
  resolveAlbumShareUrl,
  uploadBytesToGooglePhotos,
} from '../_shared/google_photos.ts';
import { ApiError } from '../_shared/errors.ts';
import { processGooglePhotosSyncQueue } from '../sync-google-photos/index.ts';

export type GooglePhotosAuthDependencies = {
  createAdminClient: () => AdminClient;
  authenticateBooth: typeof authenticateBooth;
  refreshGoogleAccessToken: typeof refreshGoogleAccessToken;
  createAlbumInGooglePhotos: typeof createAlbumInGooglePhotos;
  listGooglePhotosAlbums: typeof listGooglePhotosAlbums;
  resolveAlbumShareUrl: typeof resolveAlbumShareUrl;
  uploadBytesToGooglePhotos: typeof uploadBytesToGooglePhotos;
  addMediaItemToAlbum: typeof addMediaItemToAlbum;
  processGooglePhotosSyncQueue: typeof processGooglePhotosSyncQueue;
  getEnv: (key: string) => string | undefined;
};

const DEFAULT_AUTH_DEPS: GooglePhotosAuthDependencies = {
  createAdminClient,
  authenticateBooth,
  refreshGoogleAccessToken,
  createAlbumInGooglePhotos,
  listGooglePhotosAlbums,
  resolveAlbumShareUrl,
  uploadBytesToGooglePhotos,
  addMediaItemToAlbum,
  processGooglePhotosSyncQueue,
  getEnv: (key) => Deno.env.get(key),
};

export const OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/photoslibrary.appendonly',
  'https://www.googleapis.com/auth/photoslibrary.readonly.appcreateddata',
  'https://www.googleapis.com/auth/photoslibrary.edit.appcreateddata',
  'https://www.googleapis.com/auth/userinfo.email',
].join(' ');

const AUTH_CHECK_CACHE_TTL_MS = 60_000;

export type OAuthCallbackOutcome =
  | { kind: 'connected'; email: string | null }
  | { kind: 'error'; title: string; detail: string; hint: string };

const OAUTH_CALLBACK_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

const OAUTH_CALLBACK_CSS = `:root {
  color-scheme: light;
  font-family: -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
  color: #1d1d1f;
  background: #f5f5f7;
  -webkit-font-smoothing: antialiased;
}
*, *::before, *::after {
  box-sizing: border-box;
}
html, body {
  margin: 0;
  min-height: 100dvh;
  background: #f5f5f7;
  color: #1d1d1f;
}
body {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: max(24px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left));
}
main {
  width: min(100%, 440px);
}
.card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 40px 28px 32px;
  border-radius: 24px;
  background: #ffffff;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.08);
  text-align: center;
}
.brand {
  margin: 0 0 4px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: #636366;
}
.badge {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  border-radius: 50%;
}
.badge--success {
  background: #e3f5e7;
  color: #1b6f30;
}
.badge--error {
  background: #ffecee;
  color: #d70015;
}
.badge svg {
  width: 30px;
  height: 30px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.25;
  stroke-linecap: round;
  stroke-linejoin: round;
}
h1 {
  margin: 4px 0 0;
  font-size: 24px;
  font-weight: 700;
  line-height: 1.18;
  letter-spacing: -0.025em;
  color: #1d1d1f;
}
.detail {
  margin: 0;
  font-size: 15px;
  line-height: 1.5;
  color: #424245;
  overflow-wrap: anywhere;
}
.detail strong {
  color: #1d1d1f;
  font-weight: 600;
}
.hint {
  margin: 8px 0 0;
  font-size: 14px;
  line-height: 1.45;
  color: #636366;
}
@media (forced-colors: active) {
  .card, .badge {
    border: 1px solid CanvasText;
  }
}`;

const CHECK_ICON_SVG =
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4.5 4.5L19 7.5"/></svg>`;
const ALERT_ICON_SVG =
  `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="12" y1="8" x2="12" y2="12.5"/><circle cx="12" cy="16" r="0.8" fill="currentColor" stroke="none"/></svg>`;

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderOAuthCallbackPage(outcome: OAuthCallbackOutcome): string {
  const isConnected = outcome.kind === 'connected';
  const pageTitle = isConnected
    ? 'Google Photos Connected · M.A.T. Photobooth'
    : `${escapeHtml(outcome.title)} · M.A.T. Photobooth`;
  const heading = isConnected ? 'Google Photos Connected' : escapeHtml(outcome.title);
  const badgeClass = isConnected ? 'badge badge--success' : 'badge badge--error';
  const iconSvg = isConnected ? CHECK_ICON_SVG : ALERT_ICON_SVG;
  const sectionRole = isConnected ? '' : ' role="alert"';
  const detailHtml = isConnected
    ? `<p class="detail">Successfully authorized account:<br /><strong>${
      escapeHtml(outcome.email || 'Google Account')
    }</strong></p>`
    : `<p class="detail">${escapeHtml(outcome.detail)}</p>`;
  const hintText = isConnected
    ? 'You can now close this window and return to M.A.T. Photobooth Admin settings.'
    : escapeHtml(outcome.hint);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="color-scheme" content="light" />
  <meta name="theme-color" content="#f5f5f7" />
  <title>${pageTitle}</title>
  <style>${OAUTH_CALLBACK_CSS}</style>
</head>
<body>
  <main>
    <section class="card"${sectionRole}>
      <p class="brand">M.A.T. Photobooth</p>
      <div class="${badgeClass}" aria-hidden="true">${iconSvg}</div>
      <h1>${heading}</h1>
      ${detailHtml}
      <p class="hint">${hintText}</p>
    </section>
  </main>
</body>
</html>`;
}

function oauthCallbackResponse(outcome: OAuthCallbackOutcome, status: number): Response {
  return new Response(renderOAuthCallbackPage(outcome), {
    status,
    headers: OAUTH_CALLBACK_HEADERS,
  });
}

function acknowledgeLegacySaveConfigNoOp(
  body: Record<string, unknown>,
  correlationId: string,
): Response {
  const configInput = (body.config || {}) as Record<string, unknown>;
  return jsonResponse({ ok: true, data: configInput }, 200, {}, correlationId);
}

async function requireSharedGoogleAccessToken(
  admin: AdminClient,
  resolved: GooglePhotosAuthDependencies,
): Promise<string> {
  const { data: configData } = await admin
    .from('google_photos_config')
    .select('refresh_token_encrypted')
    .eq('id', 1)
    .maybeSingle();

  const clientId = resolved.getEnv('GOOGLE_CLIENT_ID');
  const clientSecret = resolved.getEnv('GOOGLE_CLIENT_SECRET');

  if (!clientId || !clientSecret) {
    throw new ApiError(
      500,
      'internal_error',
      'GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is missing in Supabase Edge Function environment secrets.',
    );
  }

  if (!configData?.refresh_token_encrypted) {
    throw new ApiError(
      400,
      'unauthorized',
      'Google account is missing offline sync authorization. Please click "Authorize Google Account" in Kiosk Admin.',
    );
  }

  return await resolved.refreshGoogleAccessToken(
    clientId,
    clientSecret,
    configData.refresh_token_encrypted,
  );
}

export function createGooglePhotosAuthHandler(
  deps: Partial<GooglePhotosAuthDependencies> = {},
): (request: Request) => Promise<Response> {
  const resolved: GooglePhotosAuthDependencies = {
    createAdminClient: deps.createAdminClient ?? DEFAULT_AUTH_DEPS.createAdminClient,
    authenticateBooth: deps.authenticateBooth ?? DEFAULT_AUTH_DEPS.authenticateBooth,
    refreshGoogleAccessToken:
      deps.refreshGoogleAccessToken ?? DEFAULT_AUTH_DEPS.refreshGoogleAccessToken,
    createAlbumInGooglePhotos:
      deps.createAlbumInGooglePhotos ?? DEFAULT_AUTH_DEPS.createAlbumInGooglePhotos,
    listGooglePhotosAlbums:
      deps.listGooglePhotosAlbums ?? DEFAULT_AUTH_DEPS.listGooglePhotosAlbums,
    resolveAlbumShareUrl: deps.resolveAlbumShareUrl ?? DEFAULT_AUTH_DEPS.resolveAlbumShareUrl,
    uploadBytesToGooglePhotos:
      deps.uploadBytesToGooglePhotos ?? DEFAULT_AUTH_DEPS.uploadBytesToGooglePhotos,
    addMediaItemToAlbum: deps.addMediaItemToAlbum ?? DEFAULT_AUTH_DEPS.addMediaItemToAlbum,
    processGooglePhotosSyncQueue:
      deps.processGooglePhotosSyncQueue ?? DEFAULT_AUTH_DEPS.processGooglePhotosSyncQueue,
    getEnv: deps.getEnv ?? DEFAULT_AUTH_DEPS.getEnv,
  };

  let cachedAuthCheck: {
    refreshToken: string;
    authValid: boolean;
    authError: string | null;
    checkedAt: number;
  } | null = null;

  return async function handleRequest(request: Request): Promise<Response> {
    const correlationId = requestId();
    const url = new URL(request.url);

    if (request.method === 'GET') {
      const code = url.searchParams.get('code');
      const error = url.searchParams.get('error');

      if (error) {
        return oauthCallbackResponse(
          {
            kind: 'error',
            title: 'Authorization Failed',
            detail: error,
            hint: 'Please close this window and try again in Kiosk Admin.',
          },
          400,
        );
      }
      if (!code && !error) {
        const clientId = resolved.getEnv('GOOGLE_CLIENT_ID') || '';
        const supabaseUrl =
          resolved.getEnv('SUPABASE_URL') || 'https://bejgkclvsfbkpkflftxu.supabase.co';
        const redirectUri = `${supabaseUrl.replace(/\/$/, '')}/functions/v1/google-photos-auth`;
        const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${encodeURIComponent(
          redirectUri,
        )}&response_type=code&scope=${encodeURIComponent(OAUTH_SCOPES)}&access_type=offline&prompt=consent`;
        return Response.redirect(authUrl, 302);
      }

      if (code) {
        try {
          const clientId = resolved.getEnv('GOOGLE_CLIENT_ID') || '';
          const clientSecret = resolved.getEnv('GOOGLE_CLIENT_SECRET') || '';
          const supabaseUrl =
            resolved.getEnv('SUPABASE_URL') || 'https://bejgkclvsfbkpkflftxu.supabase.co';
          const redirectUri = `${supabaseUrl.replace(/\/$/, '')}/functions/v1/google-photos-auth`;

          const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              code,
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: redirectUri,
              grant_type: 'authorization_code',
            }),
          });

          const tokenData = await tokenRes.json();
          if (tokenData.error) {
            throw new Error(tokenData.error_description || tokenData.error);
          }

          let email: string | null = null;
          if (tokenData.access_token) {
            const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
              headers: { authorization: `Bearer ${tokenData.access_token}` },
            });
            const userData = await userRes.json();
            email = userData.email || null;
          }

          const admin = resolved.createAdminClient();
          const { data: existingConfig } = await admin
            .from('google_photos_config')
            .select('refresh_token_encrypted, album_id, album_title, album_share_url, enabled')
            .eq('id', 1)
            .maybeSingle();

          const refreshTokenToSave =
            tokenData.refresh_token || existingConfig?.refresh_token_encrypted || null;

          if (existingConfig) {
            const { error: updateError } = await admin
              .from('google_photos_config')
              .update({
                connected_email: email,
                refresh_token_encrypted: refreshTokenToSave,
                enabled: true,
                updated_at: new Date().toISOString(),
              })
              .eq('id', 1);
            if (updateError) {
              throw new Error(updateError.message || 'Failed to save Google Photos authorization.');
            }
          } else {
            const { error: insertError } = await admin.from('google_photos_config').insert({
              id: 1,
              connected_email: email,
              refresh_token_encrypted: refreshTokenToSave,
              enabled: true,
              updated_at: new Date().toISOString(),
            });
            if (insertError) {
              throw new Error(insertError.message || 'Failed to save Google Photos authorization.');
            }
          }
          cachedAuthCheck = null;

          return oauthCallbackResponse({ kind: 'connected', email }, 200);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Token exchange failed';
          return oauthCallbackResponse(
            {
              kind: 'error',
              title: 'Connection Error',
              detail: msg,
              hint: 'Please close this window and try again.',
            },
            500,
          );
        }
      }
    }

    try {
      const admin = resolved.createAdminClient();
      await resolved.authenticateBooth(request, admin);

      const body = (await readJson(request)) as Record<string, unknown>;
      const action = String(body.action || 'get-status');

      if (action === 'get-status') {
        const { data: configData } = await admin
          .from('google_photos_config')
          .select(
            'connected_email, album_id, album_title, album_share_url, refresh_token_encrypted, enabled',
          )
          .eq('id', 1)
          .maybeSingle();

        const requestedAlbumId =
          typeof body.albumId === 'string' && body.albumId.trim().length > 0
            ? body.albumId.trim()
            : null;

        const { data: statsData } = await admin.rpc(
          'get_google_photos_sync_stats',
          requestedAlbumId ? { p_album_id: requestedAlbumId } : {},
        );
        const statsRow = Array.isArray(statsData) && statsData.length > 0 ? statsData[0] : null;

        const clientId = resolved.getEnv('GOOGLE_CLIENT_ID');
        const clientSecret = resolved.getEnv('GOOGLE_CLIENT_SECRET');
        const supabaseUrl =
          resolved.getEnv('SUPABASE_URL') || 'https://bejgkclvsfbkpkflftxu.supabase.co';
        const redirectUri = `${supabaseUrl.replace(/\/$/, '')}/functions/v1/google-photos-auth`;
        const authUrl = clientId
          ? `https://accounts.google.com/o/oauth2/v2/auth?client_id=${clientId}&redirect_uri=${encodeURIComponent(
              redirectUri,
            )}&response_type=code&scope=${encodeURIComponent(OAUTH_SCOPES)}&access_type=offline&prompt=consent`
          : null;

        const hasRefreshToken = Boolean(configData?.refresh_token_encrypted);
        const hasCredentials = Boolean(clientId && clientSecret);
        const forceVerify = body.verifyAuth === true;
        let authValid = false;
        let authError: string | null = null;

        if (hasRefreshToken && hasCredentials && configData?.refresh_token_encrypted && clientId && clientSecret) {
          const nowMs = Date.now();
          const cacheFresh =
            !forceVerify &&
            cachedAuthCheck !== null &&
            cachedAuthCheck.refreshToken === configData.refresh_token_encrypted &&
            nowMs - cachedAuthCheck.checkedAt < AUTH_CHECK_CACHE_TTL_MS;
          if (cacheFresh && cachedAuthCheck) {
            authValid = cachedAuthCheck.authValid;
            authError = cachedAuthCheck.authError;
          } else {
            try {
              await resolved.refreshGoogleAccessToken(
                clientId,
                clientSecret,
                configData.refresh_token_encrypted,
              );
              authValid = true;
              authError = null;
            } catch (err) {
              authValid = false;
              authError =
                err instanceof Error
                  ? err.message
                  : 'Google authorization expired or could not be verified.';
            }
            cachedAuthCheck = {
              refreshToken: configData.refresh_token_encrypted,
              authValid,
              authError,
              checkedAt: nowMs,
            };
          }
        } else if (!hasCredentials) {
          authError = 'Google OAuth secrets are missing in Supabase Edge Functions.';
        }

        return jsonResponse(
          {
            config: {
              connectedEmail: configData?.connected_email ?? null,
              albumId: configData?.album_id ?? null,
              albumTitle: configData?.album_title ?? null,
              albumShareUrl: configData?.album_share_url ?? null,
              enabled: Boolean(configData?.enabled),
            },
            stats: {
              syncedCount: Number(statsRow?.synced_count ?? 0),
              pendingCount: Number(statsRow?.pending_count ?? 0),
              failedCount: Number(statsRow?.failed_count ?? 0),
              lastSyncedAt: statsRow?.last_synced_at
                ? new Date(statsRow.last_synced_at).getTime()
                : null,
            },
            hasRefreshToken,
            hasCredentials,
            authValid,
            authError,
            authUrl,
          },
          200,
          {},
          correlationId,
        );
      }

      if (action === 'save-config') {
        return acknowledgeLegacySaveConfigNoOp(body, correlationId);
      }

      if (action === 'create-album') {
        const title = String(body.title || 'M.A.T. Photobooth').trim();
        const accessToken = await requireSharedGoogleAccessToken(admin, resolved);
        const created = await resolved.createAlbumInGooglePhotos(accessToken, title);

        return jsonResponse({ ok: true, data: created }, 200, {}, correlationId);
      }

      if (action === 'list-albums') {
        const accessToken = await requireSharedGoogleAccessToken(admin, resolved);
        const albums = await resolved.listGooglePhotosAlbums(accessToken);
        return jsonResponse({ ok: true, data: { albums } }, 200, {}, correlationId);
      }

      if (action === 'resolve-album') {
        const shareUrl = String(body.shareUrl || '').trim();
        const accessToken = await requireSharedGoogleAccessToken(admin, resolved);
        const resolvedAlbum = await resolved.resolveAlbumShareUrl(accessToken, shareUrl);
        return jsonResponse({ ok: true, data: resolvedAlbum }, 200, {}, correlationId);
      }

      if (action === 'test-upload') {
        const { data: configData } = await admin
          .from('google_photos_config')
          .select('refresh_token_encrypted, album_id, album_title')
          .eq('id', 1)
          .maybeSingle();

        const clientId = resolved.getEnv('GOOGLE_CLIENT_ID');
        const clientSecret = resolved.getEnv('GOOGLE_CLIENT_SECRET');

        if (!configData?.refresh_token_encrypted || !clientId || !clientSecret) {
          return jsonResponse(
            {
              ok: true,
              data: {
                success: false,
                message: 'Google account not connected or OAuth credentials missing.',
              },
            },
            200,
            {},
            correlationId,
          );
        }

        const requestedAlbumId =
          typeof body.albumId === 'string' && body.albumId.trim().length > 0
            ? body.albumId.trim()
            : null;
        const requestedAlbumTitle =
          typeof body.albumTitle === 'string' && body.albumTitle.trim().length > 0
            ? body.albumTitle.trim()
            : null;
        const legacyAlbumId =
          typeof configData.album_id === 'string' && configData.album_id.trim().length > 0
            ? configData.album_id.trim()
            : null;

        const albumId = requestedAlbumId || legacyAlbumId;
        const albumTitle =
          requestedAlbumTitle || (requestedAlbumId ? null : configData.album_title) || 'Shared Album';

        if (!albumId) {
          return jsonResponse(
            {
              ok: true,
              data: {
                success: false,
                message: 'No target Google Photos album selected on this laptop.',
              },
            },
            200,
            {},
            correlationId,
          );
        }

        try {
          const accessToken = await resolved.refreshGoogleAccessToken(
            clientId,
            clientSecret,
            configData.refresh_token_encrypted,
          );

          const testJpeg = new Uint8Array([
            0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
            0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06,
            0x07, 0x06, 0x05, 0x08, 0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d,
            0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12, 0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d,
            0x1a, 0x1c, 0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20, 0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28,
            0x37, 0x29, 0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27, 0x39, 0x3d, 0x38, 0x32,
            0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01,
            0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x1f, 0x00, 0x00, 0x01, 0x05, 0x01, 0x01,
            0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02,
            0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0xff, 0xda, 0x00, 0x08, 0x01,
            0x01, 0x00, 0x00, 0x3f, 0x00, 0xbf, 0x00, 0xff, 0xd9,
          ]);

          const uploadToken = await resolved.uploadBytesToGooglePhotos(
            accessToken,
            testJpeg,
            'test_connection.jpg',
          );
          await resolved.addMediaItemToAlbum(
            accessToken,
            albumId,
            uploadToken,
            'M.A.T. Photobooth Connection Test',
          );

          return jsonResponse(
            {
              ok: true,
              data: {
                success: true,
                message: `Successfully uploaded test photo to Google Photos (${albumTitle})!`,
              },
            },
            200,
            {},
            correlationId,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Test upload failed';
          return jsonResponse(
            { ok: true, data: { success: false, message: `Upload test failed: ${msg}` } },
            200,
            {},
            correlationId,
          );
        }
      }

      if (action === 'sync-now') {
        const result = await resolved.processGooglePhotosSyncQueue(admin, {}, { manual: true });
        return jsonResponse({ ok: true, data: result }, 200, {}, correlationId);
      }

      if (action === 'disconnect') {
        await admin
          .from('google_photos_config')
          .update({
            connected_email: null,
            album_id: null,
            album_title: null,
            album_share_url: null,
            refresh_token_encrypted: null,
            enabled: false,
            updated_at: new Date().toISOString(),
          })
          .eq('id', 1);
        cachedAuthCheck = null;

        return jsonResponse({ ok: true, data: {} }, 200, {}, correlationId);
      }

      return jsonResponse({ error: 'Unknown action' }, 400, {}, correlationId);
    } catch (error) {
      return errorResponse(error, correlationId);
    }
  };
}

export const handler = createGooglePhotosAuthHandler();

if (import.meta.main) {
  Deno.serve(handler);
}

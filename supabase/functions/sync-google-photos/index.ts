import { errorResponse, jsonResponse, requestId } from '../_shared/http.ts';
import { type AdminClient, createAdminClient } from '../_shared/supabase.ts';
import { readUploadedBytes } from '../confirm-upload/index.ts';
import {
  addMediaItemToAlbum,
  refreshGoogleAccessToken,
  uploadBytesToGooglePhotos,
} from '../_shared/google_photos.ts';

export type ClaimedJob = {
  id: string;
  session_id: string;
  storage_object_path: string;
  storage_backend: 'supabase' | 'r2';
  album_id: string | null;
  attempt_count: number;
};

type GoogleConfigRow = {
  id: number;
  connected_email: string | null;
  album_id: string | null;
  album_title: string | null;
  album_share_url: string | null;
  refresh_token_encrypted: string | null;
  enabled: boolean;
};

export type SyncQueueDependencies = {
  readUploadedBytes: typeof readUploadedBytes;
  refreshGoogleAccessToken: typeof refreshGoogleAccessToken;
  uploadBytesToGooglePhotos: typeof uploadBytesToGooglePhotos;
  addMediaItemToAlbum: typeof addMediaItemToAlbum;
  getEnv: (key: string) => string | undefined;
};

const DEFAULT_SYNC_DEPS: SyncQueueDependencies = {
  readUploadedBytes,
  refreshGoogleAccessToken,
  uploadBytesToGooglePhotos,
  addMediaItemToAlbum,
  getEnv: (key) => Deno.env.get(key),
};

export async function processGooglePhotosSyncQueue(
  admin: AdminClient = createAdminClient(),
  deps: Partial<SyncQueueDependencies> = {},
  options: { manual?: boolean } = {},
): Promise<{ processed: number; succeeded: number; failed: number }> {
  const resolved: SyncQueueDependencies = {
    readUploadedBytes: deps.readUploadedBytes ?? DEFAULT_SYNC_DEPS.readUploadedBytes,
    refreshGoogleAccessToken:
      deps.refreshGoogleAccessToken ?? DEFAULT_SYNC_DEPS.refreshGoogleAccessToken,
    uploadBytesToGooglePhotos:
      deps.uploadBytesToGooglePhotos ?? DEFAULT_SYNC_DEPS.uploadBytesToGooglePhotos,
    addMediaItemToAlbum: deps.addMediaItemToAlbum ?? DEFAULT_SYNC_DEPS.addMediaItemToAlbum,
    getEnv: deps.getEnv ?? DEFAULT_SYNC_DEPS.getEnv,
  };

  const { data: configData, error: configError } = await admin
    .from('google_photos_config')
    .select('*')
    .eq('id', 1)
    .maybeSingle();

  if (configError || !configData) {
    return { processed: 0, succeeded: 0, failed: 0 };
  }

  const config = configData as GoogleConfigRow;
  const manual = options.manual === true;
  const maxBatches = manual ? 5 : 1;
  const batchSize = manual ? 10 : 5;

  let totalProcessed = 0;
  let totalSucceeded = 0;
  let totalFailed = 0;
  const clientId = resolved.getEnv('GOOGLE_CLIENT_ID') || 'mock_client_id';
  const clientSecret = resolved.getEnv('GOOGLE_CLIENT_SECRET') || 'mock_client_secret';
  let accessToken: string | null = null;

  for (let batch = 0; batch < maxBatches; batch += 1) {
    const claimArgs = manual
      ? { p_batch_size: batchSize, p_lease_seconds: 60, p_manual: true }
      : { p_batch_size: batchSize, p_lease_seconds: 60 };
    const { data: claimedData, error: claimError } = await admin.rpc(
      'claim_google_photos_sync',
      claimArgs,
    );

    if (claimError || !claimedData || !Array.isArray(claimedData) || claimedData.length === 0) {
      break;
    }

    const jobs = claimedData as ClaimedJob[];
    if (accessToken === null) {
      if (config.refresh_token_encrypted && clientId !== 'mock_client_id') {
        try {
          accessToken = await resolved.refreshGoogleAccessToken(
            clientId,
            clientSecret,
            config.refresh_token_encrypted,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to refresh token';
          for (const job of jobs) {
            await admin.rpc('fail_google_photos_sync', {
              p_job_id: job.id,
              p_error_message: msg,
              p_backoff_seconds: 30,
            });
          }
          totalProcessed += jobs.length;
          totalFailed += jobs.length;
          break;
        }
      } else if (!config.refresh_token_encrypted && clientId !== 'mock_client_id') {
        const missingTokenMsg =
          'Google account is missing offline sync authorization. Please authorize Google in Kiosk Admin.';
        for (const job of jobs) {
          await admin.rpc('fail_google_photos_sync', {
            p_job_id: job.id,
            p_error_message: missingTokenMsg,
            p_backoff_seconds: 60,
          });
        }
        totalProcessed += jobs.length;
        totalFailed += jobs.length;
        break;
      } else {
        accessToken = 'mock_access_token';
      }
    }

    let batchSucceeded = 0;
    let batchFailed = 0;

    for (const job of jobs) {
      try {
        const targetAlbumId = job.album_id?.trim() || config.album_id?.trim() || null;
        if (!targetAlbumId) {
          const backoffSec = Math.min(300, 15 * Math.pow(2, Math.max(0, job.attempt_count - 1)));
          await admin.rpc('fail_google_photos_sync', {
            p_job_id: job.id,
            p_error_message: 'No target Google Photos album configured for this photo.',
            p_backoff_seconds: backoffSec,
          });
          batchFailed++;
          continue;
        }

        const jpegBytes = await resolved.readUploadedBytes(admin, {
          storage_backend: job.storage_backend,
          storage_object_path: job.storage_object_path,
          content_type: 'image/jpeg',
        });

        const fileName = `photostrip_${job.session_id.slice(0, 8)}.jpg`;
        const uploadToken = await resolved.uploadBytesToGooglePhotos(
          accessToken,
          jpegBytes,
          fileName,
        );
        const mediaId = await resolved.addMediaItemToAlbum(
          accessToken,
          targetAlbumId,
          uploadToken,
          `M.A.T. Photobooth - Session ${job.session_id}`,
        );

        await admin.rpc('complete_google_photos_sync', {
          p_job_id: job.id,
          p_google_media_id: mediaId,
        });

        batchSucceeded++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Upload failed';
        const backoffSec = Math.min(300, 15 * Math.pow(2, Math.max(0, job.attempt_count - 1)));
        await admin.rpc('fail_google_photos_sync', {
          p_job_id: job.id,
          p_error_message: msg,
          p_backoff_seconds: backoffSec,
        });
        batchFailed++;
      }
    }

    totalProcessed += jobs.length;
    totalSucceeded += batchSucceeded;
    totalFailed += batchFailed;
    if (jobs.length < batchSize) break;
  }

  return { processed: totalProcessed, succeeded: totalSucceeded, failed: totalFailed };
}

export async function handler(): Promise<Response> {
  const correlationId = requestId();
  try {
    const admin = createAdminClient();
    const result = await processGooglePhotosSyncQueue(admin);
    return jsonResponse(result, 200, {}, correlationId);
  } catch (error) {
    return errorResponse(error, correlationId);
  }
}

if (import.meta.main) {
  Deno.serve(handler);
}

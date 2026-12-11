import { assertEquals, assertThrows } from 'jsr:@std/assert@1.0.14';
import {
  ConfirmUploadSchema,
  CreateOrResumeUploadSchema,
  parseWithSchema,
  PublicPhotoTokenSchema,
} from '../_shared/schemas.ts';

const uuid = 'cda39163-9036-4acd-ae10-0c08fdb39022';
const token = 'A'.repeat(43);

Deno.test('create upload schema accepts a constrained finished JPEG and standard 1200x3600 strips', () => {
  const value = parseWithSchema(CreateOrResumeUploadSchema, {
    action: 'create',
    clientSessionId: uuid,
    contentType: 'image/jpeg',
    byteSize: 2_000_000,
    sha256: 'a'.repeat(64),
    width: 2800,
    height: 1800,
    googleFormsUrl: 'https://docs.google.com/forms/d/e/example/viewform',
  });
  assertEquals(value.action, 'create');
  if (value.action === 'create') {
    assertEquals(value.recruitmentButtonText, 'Join a ministry');
  }

  const strip = parseWithSchema(CreateOrResumeUploadSchema, {
    action: 'create',
    clientSessionId: uuid,
    contentType: 'image/jpeg',
    byteSize: 1_500_000,
    sha256: 'b'.repeat(64),
    width: 1200,
    height: 3600,
    googleFormsUrl: null,
  });
  assertEquals(strip.action, 'create');

  const largeStrip = parseWithSchema(CreateOrResumeUploadSchema, {
    action: 'create',
    clientSessionId: uuid,
    contentType: 'image/jpeg',
    byteSize: 20_000_000,
    sha256: 'c'.repeat(64),
    width: 1200,
    height: 3600,
    googleFormsUrl: null,
  });
  assertEquals(largeStrip.action, 'create');
});

Deno.test('create upload schema supports arbitrary geometry up to 12000px and rejects unknown keys', () => {
  const arbitrary = parseWithSchema(CreateOrResumeUploadSchema, {
    action: 'create',
    clientSessionId: uuid,
    contentType: 'image/jpeg',
    byteSize: 10,
    sha256: 'a'.repeat(64),
    width: 12000,
    height: 300,
    googleFormsUrl: null,
  });
  assertEquals(arbitrary.action, 'create');
  assertThrows(() => CreateOrResumeUploadSchema.parse({ ...arbitrary, width: 12001 }));
  assertThrows(() =>
    parseWithSchema(CreateOrResumeUploadSchema, {
      action: 'create',
      clientSessionId: uuid,
      contentType: 'image/jpeg',
      byteSize: 10,
      sha256: 'a'.repeat(64),
      width: 1200,
      height: 800,
      googleFormsUrl: null,
      finalPath: 'caller-controlled.jpg',
    })
  );
});

Deno.test('confirm and public routes accept only their exact token contracts', () => {
  assertEquals(parseWithSchema(ConfirmUploadSchema, { photoSessionId: uuid, publicToken: token }), {
    photoSessionId: uuid,
    publicToken: token,
  });
  assertEquals(parseWithSchema(PublicPhotoTokenSchema, { token }), { token });
  assertThrows(() => parseWithSchema(PublicPhotoTokenSchema, { token, action: 'resolve' }));
});

Deno.test('create upload schema validates tri-state googlePhotosAlbumId', () => {
  const base = {
    action: 'create' as const,
    clientSessionId: uuid,
    contentType: 'image/jpeg' as const,
    byteSize: 1_500_000,
    sha256: 'a'.repeat(64),
    width: 1200,
    height: 3600,
    googleFormsUrl: null,
  };

  const omitted = parseWithSchema(CreateOrResumeUploadSchema, base);
  assertEquals(omitted.action === 'create' ? omitted.googlePhotosAlbumId : 'wrong', undefined);

  const disabled = parseWithSchema(CreateOrResumeUploadSchema, {
    ...base,
    googlePhotosAlbumId: null,
  });
  assertEquals(disabled.action === 'create' ? disabled.googlePhotosAlbumId : 'wrong', null);

  const explicit = parseWithSchema(CreateOrResumeUploadSchema, {
    ...base,
    googlePhotosAlbumId: '  album_event_a  ',
  });
  assertEquals(
    explicit.action === 'create' ? explicit.googlePhotosAlbumId : 'wrong',
    'album_event_a',
  );

  assertThrows(() =>
    parseWithSchema(CreateOrResumeUploadSchema, { ...base, googlePhotosAlbumId: '' })
  );
  assertThrows(() =>
    parseWithSchema(CreateOrResumeUploadSchema, { ...base, googlePhotosAlbumId: '   ' })
  );
  assertThrows(() =>
    parseWithSchema(CreateOrResumeUploadSchema, { ...base, googlePhotosAlbumId: 'album\nid' })
  );
  assertThrows(() =>
    parseWithSchema(CreateOrResumeUploadSchema, { ...base, googlePhotosAlbumId: 'a'.repeat(256) })
  );
});

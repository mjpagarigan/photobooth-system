import { z } from 'zod';

import type { SecretStore } from '../storage/secret-store.js';

const CREDENTIALS_NAME = 'booth-cloud-credentials';

const CloudCredentialsSchema = z
  .object({
    email: z.string().max(320).nullable().default(null),
    password: z.string().max(500).nullable().default(null),
    supabaseUrl: z.string().max(500).nullable().default(null),
    supabasePublishableKey: z.string().max(1_000).nullable().default(null),
  })
  .strict();

export type StoredCloudCredentials = z.infer<typeof CloudCredentialsSchema>;

export class CloudCredentialsStore {
  constructor(private readonly secrets: SecretStore) {}

  load(): StoredCloudCredentials | null {
    try {
      const value = this.secrets.getNamedJson(CREDENTIALS_NAME);
      if (value === null) return null;
      const parsed = CloudCredentialsSchema.safeParse(value);
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  save(credentials: StoredCloudCredentials): void {
    this.secrets.writeNamedJson(CREDENTIALS_NAME, CloudCredentialsSchema.parse(credentials));
  }

  clear(): void {
    this.secrets.delete(`secrets/${CREDENTIALS_NAME}.sealed`);
  }
}

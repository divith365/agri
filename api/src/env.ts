import type { AuthUserDTO } from '@agri/shared';

export interface Bindings {
  DB: D1Database;
  R2: R2Bucket;
  PIN_SECRET: string;
  ENVIRONMENT?: string;
}

export interface Variables {
  user: AuthUserDTO;
  sessionId: string;
  clientIp: string;
}

export type AppEnv = {
  Bindings: Bindings;
  Variables: Variables;
};

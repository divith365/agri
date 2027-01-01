import { handle } from 'hono/cloudflare-pages';
import { app } from '../../api/src/app';

export const onRequest = handle(app);

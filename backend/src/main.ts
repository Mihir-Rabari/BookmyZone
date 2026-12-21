import 'reflect-metadata';
import { createApp } from './app.factory';
import { loadConfig } from './config/validation';

try {
  process.loadEnvFile?.();
} catch (err: unknown) {
  if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
}

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const app = await createApp(config);
  await app.listen(config.port, '0.0.0.0');
}

bootstrap().catch((err: unknown) => {
  console.error('fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});

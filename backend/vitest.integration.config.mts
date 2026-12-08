import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' }, jsc: { target: 'es2022', parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true } } })],
  test: {
    include: ['test/integration/**/*.spec.ts'],
    environment: 'node',
    globals: false,
    env: { BOOKING_REQUIRE_GAME_DEFAULT: 'false' },
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    reporters: ['default', 'junit'],
    outputFile: { junit: './reports/integration-junit.xml' },
  },
});

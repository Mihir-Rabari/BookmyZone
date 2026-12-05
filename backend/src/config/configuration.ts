import { Global, Module, type DynamicModule } from '@nestjs/common';
import { loadConfig, type AppConfig } from './validation';

export const APP_CONFIG = Symbol('APP_CONFIG');
export type { AppConfig };
export { loadConfig };

/** Validated configuration, injected via APP_CONFIG. Loaded once at startup; invalid env fails fast. */
@Global()
@Module({})
export class ConfigModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: ConfigModule,
      providers: [{ provide: APP_CONFIG, useValue: config }],
      exports: [APP_CONFIG],
    };
  }
}

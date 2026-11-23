import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, loadAppConfig } from '../common/config/app-config';
import { DbService, repositoriesProvider } from './db.service';

@Global()
@Module({
  providers: [
    {
      provide: APP_CONFIG,
      useFactory: () => loadAppConfig(),
    },
    DbService,
    repositoriesProvider,
  ],
  exports: [APP_CONFIG, DbService, repositoriesProvider],
})
export class DbModule {}

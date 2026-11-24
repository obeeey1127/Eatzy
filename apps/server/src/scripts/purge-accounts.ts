import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { AccountPurgeService } from '../auth/account-purge.service';

async function main() {
  process.env.PURGE_SCHEDULER_ENABLED = 'false';
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  try {
    const purge = app.get(AccountPurgeService);
    const results = await purge.purgeDueAccounts();
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        purgedCount: results.length,
        results,
        timestamp: new Date().toISOString(),
      }),
    );
  } finally {
    await app.close();
  }
}

void main();

import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';
import { APP_CONFIG, type AppConfig } from '../common/config/app-config';
import {
  createDrizzleRepositories,
  type DrizzleDb,
} from './repositories/drizzle-repositories';
import { REPOSITORIES, type Repositories } from './repositories/ports';

/**
 * 管理 `pg.Pool` 与 Drizzle 实例的生命周期。
 *
 * - `Pool` 是惰性的（首次查询才建连），因此应用可在无数据库的 CI 环境启动。
 * - 测试中不需要 Nest 容器：直接用 `createInMemoryRepositories()` 注入服务。
 */
@Injectable()
export class DbService implements OnModuleDestroy {
  private readonly logger = new Logger(DbService.name);
  private readonly pool: Pool;
  private readonly drizzleDb: DrizzleDb;
  private readonly repos: Repositories;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.pool = new Pool({
      connectionString: config.databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    });
    this.pool.on('error', (err) => {
      this.logger.error(`pg pool idle client error: ${err.message}`);
    });
    this.drizzleDb = drizzle(this.pool, { schema });
    this.repos = createDrizzleRepositories(this.drizzleDb);
  }

  get db(): DrizzleDb {
    return this.drizzleDb;
  }

  get repositories(): Repositories {
    return this.repos;
  }

  /** 健康检查/启动探针使用。 */
  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end().catch((err: unknown) => {
      this.logger.warn(
        `pg pool shutdown failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  }
}

/** DI 工厂：把 DbService 的仓库聚合暴露为 REPOSITORIES token。 */
export const repositoriesProvider = {
  provide: REPOSITORIES,
  inject: [DbService],
  useFactory: (db: DbService): Repositories => db.repositories,
};

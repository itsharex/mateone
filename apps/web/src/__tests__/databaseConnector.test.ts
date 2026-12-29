import { describe, expect, it } from 'vitest';
import drawerSrc from '../features/database/DatabaseConnectorDrawer.tsx?raw';
import reportSrc from '../features/database/DbInspectionReportPanel.tsx?raw';
import { parseDbSlashCommand } from '../features/database/dbApi';
import { DB_ENGINE_META, PRIMARY_DB_ENGINES } from '../features/database/icons/dbIcons';
import { BUILTIN_SLASH_COMMANDS } from '../features/workspace/composerPalette';

describe('database connector integration', () => {
  it('registers /db slash command and parses subcommands', () => {
    expect(BUILTIN_SLASH_COMMANDS.some((c) => c.name === 'db')).toBe(true);
    expect(parseDbSlashCommand('/db')).toEqual({ action: 'open' });
    expect(parseDbSlashCommand('/db discover')).toEqual({ action: 'discover' });
    expect(parseDbSlashCommand('/db inspect prod-pg')).toEqual({
      action: 'inspect',
      target: 'prod-pg',
    });
    expect(parseDbSlashCommand('/db prod-pg count active users')).toEqual({
      action: 'query',
      target: 'prod-pg',
      prompt: 'count active users',
    });
  });

  it('ships complete metadata and migrated icons for primary database engines', () => {
    expect(PRIMARY_DB_ENGINES.length).toBeGreaterThanOrEqual(25);
    for (const id of PRIMARY_DB_ENGINES) {
      const meta = DB_ENGINE_META[id];
      expect(meta).toBeDefined();
      expect(meta.label.length).toBeGreaterThan(0);
      expect(Boolean(meta.iconUrl || meta.shortGlyph)).toBe(true);
    }
    expect(DB_ENGINE_META.postgresql.iconUrl).toBeTruthy();
    expect(DB_ENGINE_META.mysql.iconUrl).toBeTruthy();
    expect(DB_ENGINE_META.sqlite.iconUrl).toBeTruthy();
    expect(DB_ENGINE_META.clickhouse.iconUrl).toBeTruthy();
    expect(DB_ENGINE_META.redis.iconUrl).toBeTruthy();
    expect(DB_ENGINE_META.mongodb.iconUrl).toBeTruthy();
    expect(DB_ENGINE_META.mssql.iconUrl).toBeTruthy();
  });

  it('uses light-well dark contrast for dark-ink brand icons and valid opaque theme tokens', () => {
    const darkInkEngines = [
      'sqlite',
      'mysql',
      'mariadb',
      'mssql',
      'duckdb',
      'oracle',
      'cassandra',
      'elasticsearch',
      'influxdb',
      'neo4j',
    ] as const;
    for (const id of darkInkEngines) {
      expect(DB_ENGINE_META[id].darkContrast).toBe('light-well');
    }
    expect(DB_ENGINE_META.cockroachdb.darkContrast).toBe('brighten');

    expect(drawerSrc).not.toContain('--mo-bg-app');
    expect(reportSrc).not.toContain('--mo-bg-app');
    expect(drawerSrc).toContain('--mo-bg-canvas');
  });
});

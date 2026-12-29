import bigquerySvg from './svg/bigquery.svg?url';
import cassandraSvg from './svg/cassandra.svg?url';
import clickhouseSvg from './svg/clickhouse.svg?url';
import cockroachdbSvg from './svg/cockroachdb.svg?url';
import dorisSvg from './svg/doris.svg?url';
import duckdbSvg from './svg/duckdb.svg?url';
import dynamodbSvg from './svg/dynamodb.svg?url';
import elasticsearchSvg from './svg/elasticsearch.svg?url';
import influxdbSvg from './svg/influxdb.svg?url';
import mariadbSvg from './svg/mariadb.svg?url';
import mongodbSvg from './svg/mongodb.svg?url';
import mssqlSvg from './svg/mssql.svg?url';
import mysqlSvg from './svg/mysql.svg?url';
import neo4jSvg from './svg/neo4j.svg?url';
import oracleSvg from './svg/oracle.svg?url';
import postgresqlSvg from './svg/postgresql.svg?url';
import redisSvg from './svg/redis.svg?url';
import snowflakeSvg from './svg/snowflake.svg?url';
import sqliteSvg from './svg/sqlite.svg?url';
import timescaledbSvg from './svg/timescaledb.svg?url';

export type DbEngineId =
  | 'postgresql'
  | 'mysql'
  | 'mariadb'
  | 'tidb'
  | 'oceanbase'
  | 'polardb'
  | 'starrocks'
  | 'doris'
  | 'cockroachdb'
  | 'timescaledb'
  | 'opengauss'
  | 'kingbase'
  | 'sqlite'
  | 'duckdb'
  | 'mssql'
  | 'clickhouse'
  | 'redis'
  | 'valkey'
  | 'mongodb'
  | 'oracle'
  | 'dm8'
  | 'snowflake'
  | 'bigquery'
  | 'cassandra'
  | 'elasticsearch'
  | 'influxdb'
  | 'neo4j'
  | 'dynamodb'
  | 'generic';

export interface DbEngineMeta {
  id: DbEngineId;
  label: string;
  family: 'sql' | 'olap' | 'nosql' | 'timeseries' | 'graph' | 'cloud';
  wireFamily:
    | 'postgres_wire'
    | 'mysql_wire'
    | 'sqlite_file'
    | 'mssql_wire'
    | 'clickhouse_http'
    | 'redis_resp'
    | 'mongo_wire'
    | 'planned';
  defaultPort: number;
  accent: string;
  iconUrl?: string;
  shortGlyph?: string;
  fileBased?: boolean;
  wireSupported: boolean;
}

export const DB_ENGINE_META: Record<DbEngineId, DbEngineMeta> = {
  postgresql: {
    id: 'postgresql',
    label: 'PostgreSQL',
    family: 'sql',
    wireFamily: 'postgres_wire',
    defaultPort: 5432,
    accent: '#336791',
    iconUrl: postgresqlSvg,
    wireSupported: true,
  },
  mysql: {
    id: 'mysql',
    label: 'MySQL',
    family: 'sql',
    wireFamily: 'mysql_wire',
    defaultPort: 3306,
    accent: '#00758F',
    iconUrl: mysqlSvg,
    wireSupported: true,
  },
  mariadb: {
    id: 'mariadb',
    label: 'MariaDB',
    family: 'sql',
    wireFamily: 'mysql_wire',
    defaultPort: 3306,
    accent: '#003545',
    iconUrl: mariadbSvg,
    wireSupported: true,
  },
  tidb: {
    id: 'tidb',
    label: 'TiDB',
    family: 'sql',
    wireFamily: 'mysql_wire',
    defaultPort: 4000,
    accent: '#DC150B',
    shortGlyph: 'Ti',
    wireSupported: true,
  },
  oceanbase: {
    id: 'oceanbase',
    label: 'OceanBase',
    family: 'sql',
    wireFamily: 'mysql_wire',
    defaultPort: 2881,
    accent: '#006AFF',
    shortGlyph: 'OB',
    wireSupported: true,
  },
  polardb: {
    id: 'polardb',
    label: 'PolarDB',
    family: 'sql',
    wireFamily: 'mysql_wire',
    defaultPort: 3306,
    accent: '#FF6A00',
    shortGlyph: 'PB',
    wireSupported: true,
  },
  starrocks: {
    id: 'starrocks',
    label: 'StarRocks',
    family: 'olap',
    wireFamily: 'mysql_wire',
    defaultPort: 9030,
    accent: '#2B5DF5',
    shortGlyph: 'SR',
    wireSupported: true,
  },
  doris: {
    id: 'doris',
    label: 'Apache Doris',
    family: 'olap',
    wireFamily: 'mysql_wire',
    defaultPort: 9030,
    accent: '#159957',
    iconUrl: dorisSvg,
    wireSupported: true,
  },
  cockroachdb: {
    id: 'cockroachdb',
    label: 'CockroachDB',
    family: 'sql',
    wireFamily: 'postgres_wire',
    defaultPort: 26257,
    accent: '#6933FF',
    iconUrl: cockroachdbSvg,
    wireSupported: true,
  },
  timescaledb: {
    id: 'timescaledb',
    label: 'TimescaleDB',
    family: 'timeseries',
    wireFamily: 'postgres_wire',
    defaultPort: 5432,
    accent: '#FDB515',
    iconUrl: timescaledbSvg,
    wireSupported: true,
  },
  opengauss: {
    id: 'opengauss',
    label: 'openGauss',
    family: 'sql',
    wireFamily: 'postgres_wire',
    defaultPort: 5432,
    accent: '#6C3CE9',
    shortGlyph: 'oG',
    wireSupported: true,
  },
  kingbase: {
    id: 'kingbase',
    label: 'KingbaseES',
    family: 'sql',
    wireFamily: 'postgres_wire',
    defaultPort: 54321,
    accent: '#C81E1E',
    shortGlyph: 'KB',
    wireSupported: true,
  },
  sqlite: {
    id: 'sqlite',
    label: 'SQLite',
    family: 'sql',
    wireFamily: 'sqlite_file',
    defaultPort: 0,
    accent: '#0F80CC',
    iconUrl: sqliteSvg,
    fileBased: true,
    wireSupported: true,
  },
  duckdb: {
    id: 'duckdb',
    label: 'DuckDB',
    family: 'olap',
    wireFamily: 'planned',
    defaultPort: 0,
    accent: '#FFF000',
    iconUrl: duckdbSvg,
    fileBased: true,
    wireSupported: false,
  },
  mssql: {
    id: 'mssql',
    label: 'SQL Server',
    family: 'sql',
    wireFamily: 'mssql_wire',
    defaultPort: 1433,
    accent: '#CC2927',
    iconUrl: mssqlSvg,
    wireSupported: false,
  },
  clickhouse: {
    id: 'clickhouse',
    label: 'ClickHouse',
    family: 'olap',
    wireFamily: 'clickhouse_http',
    defaultPort: 8123,
    accent: '#EAB308',
    iconUrl: clickhouseSvg,
    wireSupported: false,
  },
  redis: {
    id: 'redis',
    label: 'Redis',
    family: 'nosql',
    wireFamily: 'redis_resp',
    defaultPort: 6379,
    accent: '#DC382D',
    iconUrl: redisSvg,
    wireSupported: false,
  },
  valkey: {
    id: 'valkey',
    label: 'Valkey',
    family: 'nosql',
    wireFamily: 'redis_resp',
    defaultPort: 6379,
    accent: '#3B82F6',
    shortGlyph: 'VK',
    wireSupported: false,
  },
  mongodb: {
    id: 'mongodb',
    label: 'MongoDB',
    family: 'nosql',
    wireFamily: 'mongo_wire',
    defaultPort: 27017,
    accent: '#47A248',
    iconUrl: mongodbSvg,
    wireSupported: false,
  },
  oracle: {
    id: 'oracle',
    label: 'Oracle',
    family: 'sql',
    wireFamily: 'planned',
    defaultPort: 1521,
    accent: '#F80000',
    iconUrl: oracleSvg,
    wireSupported: false,
  },
  dm8: {
    id: 'dm8',
    label: 'DM8',
    family: 'sql',
    wireFamily: 'planned',
    defaultPort: 5236,
    accent: '#2563EB',
    shortGlyph: 'DM',
    wireSupported: false,
  },
  snowflake: {
    id: 'snowflake',
    label: 'Snowflake',
    family: 'cloud',
    wireFamily: 'planned',
    defaultPort: 443,
    accent: '#29B5E8',
    iconUrl: snowflakeSvg,
    wireSupported: false,
  },
  bigquery: {
    id: 'bigquery',
    label: 'BigQuery',
    family: 'cloud',
    wireFamily: 'planned',
    defaultPort: 443,
    accent: '#4285F4',
    iconUrl: bigquerySvg,
    wireSupported: false,
  },
  cassandra: {
    id: 'cassandra',
    label: 'Cassandra',
    family: 'nosql',
    wireFamily: 'planned',
    defaultPort: 9042,
    accent: '#1287B1',
    iconUrl: cassandraSvg,
    wireSupported: false,
  },
  elasticsearch: {
    id: 'elasticsearch',
    label: 'Elasticsearch',
    family: 'nosql',
    wireFamily: 'planned',
    defaultPort: 9200,
    accent: '#00BFB3',
    iconUrl: elasticsearchSvg,
    wireSupported: false,
  },
  influxdb: {
    id: 'influxdb',
    label: 'InfluxDB',
    family: 'timeseries',
    wireFamily: 'planned',
    defaultPort: 8086,
    accent: '#22ADF6',
    iconUrl: influxdbSvg,
    wireSupported: false,
  },
  neo4j: {
    id: 'neo4j',
    label: 'Neo4j',
    family: 'graph',
    wireFamily: 'planned',
    defaultPort: 7687,
    accent: '#008CC1',
    iconUrl: neo4jSvg,
    wireSupported: false,
  },
  dynamodb: {
    id: 'dynamodb',
    label: 'DynamoDB',
    family: 'cloud',
    wireFamily: 'planned',
    defaultPort: 443,
    accent: '#4053D6',
    iconUrl: dynamodbSvg,
    wireSupported: false,
  },
  generic: {
    id: 'generic',
    label: 'Database',
    family: 'sql',
    wireFamily: 'planned',
    defaultPort: 5432,
    accent: '#64748B',
    shortGlyph: 'DB',
    wireSupported: false,
  },
};

export const PRIMARY_DB_ENGINES: DbEngineId[] = [
  'postgresql',
  'mysql',
  'mariadb',
  'tidb',
  'oceanbase',
  'polardb',
  'starrocks',
  'doris',
  'cockroachdb',
  'timescaledb',
  'opengauss',
  'kingbase',
  'sqlite',
  'mssql',
  'clickhouse',
  'redis',
  'valkey',
  'mongodb',
  'duckdb',
  'oracle',
  'dm8',
  'snowflake',
  'bigquery',
  'cassandra',
  'elasticsearch',
  'influxdb',
  'neo4j',
  'dynamodb',
];

export function DbEngineIcon({
  engine,
  size = 20,
  className = '',
}: {
  engine: DbEngineId | string;
  size?: number;
  className?: string;
}) {
  const key = (engine in DB_ENGINE_META ? engine : 'generic') as DbEngineId;
  const meta = DB_ENGINE_META[key];
  if (meta.iconUrl) {
    return (
      <img
        src={meta.iconUrl}
        alt={meta.label}
        width={size}
        height={size}
        draggable={false}
        className={`shrink-0 object-contain ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }
  const fontSize = Math.max(8, Math.round(size * 0.44));
  return (
    <span
      aria-label={meta.label}
      className={`inline-flex shrink-0 items-center justify-center rounded-md font-bold tracking-tight text-white select-none ${className}`}
      style={{
        width: size,
        height: size,
        backgroundColor: meta.accent,
        fontSize,
        lineHeight: 1,
      }}
    >
      {meta.shortGlyph ?? 'DB'}
    </span>
  );
}

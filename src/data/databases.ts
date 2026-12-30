// How code says that it works with a database. Few files import one: most import a client made in
// some file of the repo itself and ask that, so what it is asked counts as much as the import.

const names = (list: string) => list.trim().split(/\s+/).join('|').replace(/\./g, '\\.')

const JS = new RegExp(`^(${names(`
  @supabase firebase/firestore firebase/database firebase/storage firebase-admin @firebase/firestore convex/server convex/values
  appwrite node-appwrite pocketbase @nhost @instantdb fauna faunadb @xata.io
  @prisma/client prisma drizzle-orm typeorm @mikro-orm sequelize sequelize-typescript mongoose @typegoose mongodb objection knex kysely slonik gel edgedb
  @nestjs/typeorm @nestjs/mongoose @nestjs/sequelize
  pg pg-promise postgres mysql mysql2 mariadb mssql tedious oracledb better-sqlite3 sqlite3 sql.js @libsql @neondatabase @planetscale/database @tidbcloud
  @vercel/postgres @vercel/kv @vercel/blob @upstash/redis @upstash/vector redis ioredis @redis
  @aws-sdk/client-dynamodb @aws-sdk/lib-dynamodb @aws-sdk/client-s3 dynamoose cassandra-driver neo4j-driver @azure/cosmos
  @google-cloud/firestore @google-cloud/datastore @google-cloud/bigquery @google-cloud/spanner
  @elastic/elasticsearch @opensearch-project meilisearch algoliasearch @clickhouse duckdb @duckdb influx
  @pinecone-database @qdrant weaviate-client weaviate-ts-client chromadb @zilliz @lancedb
  dexie idb rxdb pouchdb realm @nozbe/watermelondb expo-sqlite
`)})(\\/|$)`)
const PY = new RegExp(`^(${names(`
  sqlalchemy sqlmodel alembic flask_sqlalchemy flask_migrate django.db django.contrib.gis.db peewee playhouse tortoise pony piccolo ormar databases
  psycopg psycopg2 asyncpg aiopg pg8000 pymysql MySQLdb aiomysql mysql sqlite3 aiosqlite duckdb pyodbc cx_Oracle oracledb pymssql
  pymongo motor beanie mongoengine odmantic redis aioredis supabase postgrest firebase_admin
  google.cloud.firestore google.cloud.datastore google.cloud.bigquery google.cloud.spanner boto3.dynamodb pynamodb cassandra neo4j neomodel
  elasticsearch elasticsearch_dsl opensearchpy clickhouse_driver clickhouse_connect influxdb influxdb_client
  pinecone chromadb qdrant_client weaviate pymilvus lancedb pgvector
`)})(\\.|$)`)
const JVM = new RegExp(`^(${names(`
  org.springframework.data org.springframework.jdbc jakarta.persistence javax.persistence java.sql javax.sql org.hibernate org.jooq org.jetbrains.exposed
  org.apache.ibatis com.baomidou.mybatisplus org.jdbi org.ktorm org.flywaydb liquibase com.zaxxer.hikari
  com.mongodb org.bson org.litote.kmongo dev.morphia redis.clients.jedis io.lettuce org.redisson com.datastax org.neo4j com.couchbase
  org.elasticsearch co.elastic.clients software.amazon.awssdk.services.dynamodb software.amazon.awssdk.services.s3
  com.google.cloud.firestore com.google.cloud.datastore com.google.cloud.bigquery com.google.firebase.firestore com.google.firebase.database com.google.firebase.storage
  io.github.jan.supabase androidx.room androidx.datastore app.cash.sqldelight com.squareup.sqldelight io.realm io.objectbox
`)})\\b`)

/** Whether what is imported is a database, or a library for one. */
export const isDatabase = (from: string, path: string) => (/\.py$/.test(path) ? PY : /\.(java|kt)$/.test(path) ? JVM : JS).test(from)

/** What people call them. The first that fits wins; a library that goes with any database comes after them. */
const CALLED: [RegExp, string][] = [
  [/supabase|postgrest/i, 'Supabase'], [/firebase|firestore/i, 'Firebase'], [/^convex/, 'Convex'], [/appwrite/, 'Appwrite'], [/pocketbase/, 'PocketBase'],
  [/mongo|bson|typegoose|beanie|motor|odmantic|morphia/i, 'MongoDB'], [/upstash|redis|lettuce|vercel\/kv/, 'Redis'], [/dynamo|pynamodb/, 'DynamoDB'], [/s3|storage|blob/, 'File storage'],
  [/elastic|opensearch/, 'Elasticsearch'], [/neo4j|neomodel/, 'Neo4j'], [/cassandra|datastax/, 'Cassandra'], [/bigquery/, 'BigQuery'], [/clickhouse/, 'ClickHouse'],
  [/pinecone/, 'Pinecone'], [/qdrant/, 'Qdrant'], [/chromadb/, 'Chroma'], [/weaviate/, 'Weaviate'], [/pgvector|psycopg|asyncpg|aiopg|pg8000|^pg\b|^pg-|^postgres|neondatabase|vercel\/postgres/, 'PostgreSQL'],
  [/mysql|mariadb|planetscale/i, 'MySQL'], [/sqlite|libsql|sql\.js/, 'SQLite'], [/duckdb/, 'DuckDB'], [/oracle/i, 'Oracle'], [/mssql|tedious|pymssql/, 'SQL Server'], [/room\b/, 'Room'], [/sqldelight/, 'SQLDelight'], [/realm/, 'Realm'], [/^(dexie|idb)/, 'IndexedDB'],
  [/prisma/, 'Prisma'], [/drizzle/, 'Drizzle'], [/typeorm/, 'TypeORM'], [/sequelize/, 'Sequelize'], [/sqlmodel/, 'SQLModel'], [/sqlalchemy|alembic|flask_migrate/, 'SQLAlchemy'], [/^django/, 'Django models'], [/springframework\.data/, 'Spring Data'], [/persistence|hibernate/, 'JPA'], [/jooq/, 'jOOQ'], [/exposed/, 'Exposed'],
]
export const databaseName = (from: string): string | null => CALLED.find(([r]) => r.test(from))?.[1] ?? null

/** A line that asks a database for something, or gives it something. */
const ASKS = new RegExp([
  // Supabase, and others that take the name of a table: supabase.from('todos'), also when the line starts with .from
  /\bsupabase\w*(?:\(\))?\s*\.\s*(?:from|rpc|storage|schema|table)\b/,
  /(?<!\b(?:Buffer|Array|Uint8Array|Observable|Stream))\.(?:from|rpc)\(\s*['"`][\w.]+['"`]\s*[,)]/,
  // Prisma, Drizzle, Convex
  /\b(?:prisma|db|tx|trx|database)\.\w+\.(?:find(?:Many|First|Unique)\w*|create(?:Many\w*)?|update(?:Many)?|delete(?:Many)?|upsert|count|aggregate|groupBy)\(/,
  /\b(?:db|tx|trx)\s*\.\s*(?:select|insert|update|delete|selectDistinct|execute|transaction)\(/,
  /\bctx\.db\b/,
  // Firestore
  /\b(?:getDocs?|setDoc|addDoc|updateDoc|deleteDoc|writeBatch|runTransaction|getCountFromServer)\(/,
  /\.collection(?:Group)?\(\s*['"`]/,
  // Mongoose, and the names repositories have for it everywhere
  /\b[A-Z]\w*\.(?:findOne\w*|findById\w*|insertMany|updateOne|updateMany|deleteOne|deleteMany|countDocuments|findAll|findByPk|findAndCountAll|bulkCreate)\(/,
  // SQLAlchemy and Django
  /\b(?:session|sess|db\.session)\.(?:query|add|add_all|commit|exec|execute|scalars?|merge|refresh|flush|rollback)\(/,
  /\.objects\.\w+/,
  // JDBC and friends
  /\b(?:jdbc\w*|jdbcTemplate|entityManager|em)\.(?:query\w*|update|execute|persist|merge|find|createQuery|createNativeQuery|remove)\(/,
  /\b(?:prepareStatement|createStatement|executeQuery|executeUpdate)\(/,
  // SQL itself, in capitals as it is mostly written
  /(?:^|['"`(])\s*(?:SELECT\s.+\sFROM\b|SELECT\s*$|INSERT\s+INTO\s|UPDATE\s+["\w.]+\s+SET\b|DELETE\s+FROM\s|CREATE\s+(?:TABLE|INDEX|UNIQUE)\s|ALTER\s+TABLE\s)/,
].map((r) => r.source).join('|'))
/** What such a line has in it at least; most lines have none, and this is much quicker to tell. */
const SOME = ['(', 'supabase', '.objects', '.db', 'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'ALTER']
export const asksDatabase = (line: string) => SOME.some((x) => line.includes(x)) && ASKS.test(line)

/** A line that makes the client that the rest of the repo asks. */
const MAKES = /\b(?:create(?:Browser|Server|Route\w*|Middleware|ServerComponent|ClientComponent)?Client|createPool|createConnection|drizzle|getFirestore|mongoose\.connect|create_(?:async_)?engine|create_client|sessionmaker|firebase_admin\.\w+)\(|\bnew\s+(?:PrismaClient|Pool|MongoClient|Client|DataSource|Sequelize|Redis|Dexie|ConvexReactClient|ConvexHttpClient)\(/
export const makesClient = (line: string) => MAKES.test(line)

/** A line that says that what is in this file is what a database holds, or the way to it. */
const HOLDS = new RegExp([
  /^\s*@(?:Entity|Table|Document|Repository|Dao|Database|Embeddable|MappedSuperclass|Schema)\b/,
  /\b(?:Jpa|Crud|Mongo|PagingAndSorting|ReactiveCrud|ReactiveMongo|ListCrud|Coroutine\w*|R2dbc|Elasticsearch)Repository\s*</,
  /\bnew\s+(?:mongoose\.)?Schema\s*[(<]/,
  /\b(?:pgTable|mysqlTable|sqliteTable|defineTable|defineSchema)\(/,
  /^\s*class\s+\w+\(.*\b(?:models\.Model|db\.Model|DeclarativeBase|Base|SQLModel|Document|BaseModel\s*,\s*Base|TimestampedModel|AbstractBaseUser)\b/,
  /^\s*\w+\s*(?::[^=]+)?=\s*(?:models\.\w+(?:Field|Key)|db\.Column|mapped_column|Column|mongoengine\.\w+Field)\(/,
].map((r) => r.source).join('|'))
export const holdsData = (line: string) => HOLDS.test(line)

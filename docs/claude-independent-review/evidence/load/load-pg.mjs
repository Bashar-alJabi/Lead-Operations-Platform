// Independent Claude Review evidence. Starts the load database.
// Findings: CLAUDE-035. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {cluster} from './pgx.mjs';import {writeFileSync} from 'node:fs';
const c=await cluster('template','load','shared_buffers=2GB\neffective_cache_size=8GB\nmax_wal_size=8GB\nmax_connections=100\nshared_preload_libraries=\'pg_stat_statements\'');writeFileSync('../out/load-pg.json',JSON.stringify({url:c.url('lead_operations_test'),dir:c.dir}));console.log('port',c.port);

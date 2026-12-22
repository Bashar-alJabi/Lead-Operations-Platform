import {maxManualFields,maxImportColumns,stringLimits,stringLimit} from './field-limits.js';
import type postgres from 'postgres';
import type { Database } from './db.js';
import type { Role } from './security.js';

type Sql = Database | postgres.TransactionSql;
type IntakeMethod = 'MANUAL' | 'IMPORT';
export const importCampaignSources = ['IMPORT_CSV','IMPORT_EXCEL','IMPORT_GOOGLE_SHEETS'] as const;
export function isImportCampaignSource(source: string) {
  return importCampaignSources.some(kind=>kind===source);
}

// The aliases match both the form/catalog evaluation and the current value/mapping writers.
export function intakeFieldWritable(sql: Sql, method: IntakeMethod, role: Role) {
  return sql`(fd.field_type<>'CALCULATED' AND
    (fd.value_mode='MANUAL' OR ${method==='IMPORT'} AND fd.value_mode='SOURCE') AND
    (${role==='SUPER_ADMIN'} OR ${role==='MANAGER'} AND cf.visible_to_manager
      AND (cf.editable_by_manager OR ${method==='IMPORT'} AND fd.value_mode='SOURCE')))`;
}

export function missingIntakeFields(sql: Sql, method: IntakeMethod, role: Role) {
  const limit=method==='IMPORT'?maxImportColumns:maxManualFields;
  // Include legacy definitions created before type limits were enforced.
  return sql`EXISTS(SELECT 1 FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
    WHERE cf.campaign_id=c.id AND fd.organization_id=c.organization_id AND cf.active AND fd.active
      AND cf.required_stage='LEAD_CREATION'
    HAVING count(*)>${limit} OR bool_or(NOT ${intakeFieldWritable(sql,method,role)}
      OR (fd.validation->>'minLength')::numeric >
        COALESCE((${JSON.stringify(stringLimits)}::jsonb->>fd.field_type)::integer,${stringLimit('TEXT')})))`;
}

export async function intakeFieldReadiness(sql: Sql, campaignId: string, lock = false) {
  if (lock) await sql`SELECT fd.id FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
    WHERE cf.campaign_id=${campaignId} ORDER BY fd.id FOR SHARE OF fd,cf`;
  const [readiness] = await sql`SELECT
    NOT ${missingIntakeFields(sql,'MANUAL','MANAGER')} AS "manualManager",
    NOT ${missingIntakeFields(sql,'MANUAL','SUPER_ADMIN')} AS "manualSuperAdmin",
    NOT ${missingIntakeFields(sql,'IMPORT','MANAGER')} AS "importManager",
    NOT ${missingIntakeFields(sql,'IMPORT','SUPER_ADMIN')} AS "importSuperAdmin"
    FROM campaign c WHERE c.id=${campaignId}`;
  return readiness! as {manualManager:boolean;manualSuperAdmin:boolean;importManager:boolean;importSuperAdmin:boolean};
}

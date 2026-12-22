import type postgres from 'postgres';
import {effectiveCampaignContext,type EffectiveCampaignContext} from './effective-context.js';
import {resolveConfiguredSender} from '../messaging/sender-resolution.js';
// Configuration prerequisites only. Runtime grants require an already active campaign.
export async function initialCampaignIssues(sql:postgres.TransactionSql,campaign:postgres.Row,preview?:EffectiveCampaignContext){
 const issues:string[]=[];
 if(campaign.messaging_config?.enabled&&!campaign.ai_config?.enabled){const sender=await resolveConfiguredSender(sql,{organizationId:campaign.organization_id,branchId:campaign.branch_id,campaignId:campaign.id});if(!sender.sender)issues.push('MESSAGING_CONFIGURATION_NOT_READY');}
 if(!campaign.ai_config?.enabled)return issues;
 if(!campaign.messaging_config?.enabled)issues.push('MESSAGING_CONFIGURATION_NOT_READY');
 const context=preview??await effectiveCampaignContext(sql,campaign.organization_id,campaign,
  (await sql`SELECT * FROM branch WHERE id=${campaign.branch_id} FOR SHARE`)[0]!);
 issues.push(...context.blockers);
 const [row]=await sql`SELECT ai_initial_message_context(${campaign.id}) AS message`;
 const disclosure=context.behavior.effective.disclosure?.text;
 if(!row?.message?.ready||!disclosure||!row.message.body?.includes(disclosure)||
   !context.allowedTools.includes('sendConversationMessage')||!context.allowedTools.includes('requestHumanHandoff'))
   issues.push('AI_CONFIGURATION_NOT_READY');
 if(context.qualification.definition.enabled && context.qualification.fieldVersions.length &&
    !context.allowedTools.includes('updateQualificationField'))issues.push('AI_QUALIFICATION_TOOL_REQUIRED');
 return [...new Set(issues)];
}

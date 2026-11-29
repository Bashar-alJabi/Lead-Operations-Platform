import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupOperationsTopics, operationsTopicEvidence } from '../src/ai/operations-topics.js';

test('Operations themes count distinct eligible excerpts and preserve the authorized lead references',()=>{
  const sample=operationsTopicEvidence([
    {id:'one',text:'Is tuition 50? Check https://example.test',leadId:'lead',contactName:'Person'},
    {id:'two',text:'Is tuition paid monthly?',leadId:'lead',contactName:'Person'},
    {id:'protected',text:'secret: hidden-record',leadId:'private',contactName:'Private'},
  ]);
  assert.deepEqual(sample.map(row=>row.text),['Is tuition [number]? Check [private reference]','Is tuition paid monthly?']);
  const labels=[{id:'1',topic:'PRICING_QUESTION'},{id:'2',topic:'PRICING_QUESTION'}];
  assert.deepEqual(groupOperationsTopics({labels},sample),[{topic:'PRICING_QUESTION',count:2,leads:[{id:'lead',name:'Person'}]}]);
  assert.throws(()=>groupOperationsTopics({labels:[labels[0],labels[0]]},sample),/OPERATIONS_TOPIC_RESULT_INVALID/);
  assert.throws(()=>groupOperationsTopics({labels:[labels[0],{id:'protected',topic:'OTHER'}]},sample),/OPERATIONS_TOPIC_RESULT_INVALID/);
  assert.throws(()=>groupOperationsTopics({labels:[labels[0],{id:'2',topic:'OTHER',count:999}]},sample),/OPERATIONS_TOPIC_RESULT_INVALID/);
});

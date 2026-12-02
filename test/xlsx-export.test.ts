import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buffer} from 'node:stream/consumers';
import {read} from 'xlsx';
import {streamLeadWorkbook} from '../src/exports/xlsx.js';

test('XLSX encodes literal values without formulas, truncation or inferred identifiers',async()=>{
 const large='مرحبا & <safe>\n'+'é'.repeat(19980);
 async function* rows(){
  yield ['=Caption','Phone','Identifier','Enabled','Count','Precision','Notes','XML escapes'];
  yield ['=HYPERLINK("https://invalid.test")','+15558889999','00000000000000002000',false,8,9007199254740991,large,'_x000A_\r!\n\u0001'];
 }
 const workbook=read(await buffer(streamLeadWorkbook(rows())),{type:'buffer'});
 const sheet=workbook.Sheets.Leads!;
 assert.equal(sheet.A1.v,'=Caption');
 assert.equal(sheet.A2.v,'=HYPERLINK("https://invalid.test")');
 assert.equal(sheet.A2.f,undefined);
 assert.equal(sheet.B2.v,'+15558889999');
 assert.equal(sheet.C2.v,'00000000000000002000');
 assert.equal(sheet.D2.v,false);
 assert.equal(sheet.E2.v,8);
 assert.equal(sheet.F2.v,'9007199254740991');
 assert.equal(sheet.G2.v,large);
 assert.equal(sheet.H2.v,'_x000A_\r!\n\u0001');
});

test('XLSX stream rejects a mid-download scope change',async()=>{
 async function* rows(){
  yield ['Lead ID'];
  throw new Error('EXPORT_SCOPE_CHANGED');
 }
 await assert.rejects(buffer(streamLeadWorkbook(rows())),/EXPORT_SCOPE_CHANGED/);
});

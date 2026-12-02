import {Readable} from 'node:stream';
import {ZipFile} from 'yazl';

const spreadsheet='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relation='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relationships='http://schemas.openxmlformats.org/package/2006/relationships';
const parts={
 '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
  '<Default Extension="xml" ContentType="application/xml"/>'+
  '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+
  '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
 '_rels/.rels':`<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${relation}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
 'xl/workbook.xml':`<workbook xmlns="${spreadsheet}" xmlns:r="${relation}"><sheets><sheet name="Leads" sheetId="1" r:id="rId1"/></sheets></workbook>`,
 'xl/_rels/workbook.xml.rels':`<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${relation}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
};

function excelText(value:string){
 // ST_Xstring escapes must survive XML parsing, including literal text resembling an escape.
 return value.replace(/_x[\da-fA-F]{4}_/g,s=>'_x005F_'+s.slice(1))
  .replace(/[\x00-\x08\x0b-\x1f\ufffe\uffff]/g,c=>'_x'+c.charCodeAt(0).toString(16).padStart(4,'0')+'_')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
}

function cell(reference:string,value:unknown){
 if(value==null)return '';
 if(typeof value==='boolean')return `<c r="${reference}" t="b"><v>${Number(value)}</v></c>`;
 // Excel keeps 15 significant digits. Preserve larger numeric precision as text.
 if(typeof value==='number'&&Number.isFinite(value)&&Number(value.toPrecision(15))===value){
  return `<c r="${reference}" t="n"><v>${value}</v></c>`;
 }
 const text=typeof value==='object'?JSON.stringify(value):String(value);
 return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${excelText(text)}</t></is></c>`;
}

function columnName(index:number){
 let name='';
 for(let n=index+1;n>0;n=Math.floor((n-1)/26))name=String.fromCharCode(65+(n-1)%26)+name;
 return name;
}

export function streamLeadWorkbook(rows:AsyncIterable<unknown[]>):Readable{
 async function* worksheet(){
  yield `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${spreadsheet}"><sheetData>`;
  let number=0;
  for await(const row of rows){
   number++;
   yield `<row r="${number}">`;
   for(const [index,value] of row.entries())yield cell(columnName(index)+number,value);
   yield '</row>';
  }
  yield '</sheetData></worksheet>';
 }
 const zip=new ZipFile();
 const output=zip.outputStream as Readable;
 const sheet=Readable.from(worksheet(),{objectMode:false,highWaterMark:64*1024});
 zip.on('error',error=>output.destroy(error));
 sheet.on('error',error=>output.destroy(error));
 output.once('close',()=>sheet.destroy());
 for(const [name,markup] of Object.entries(parts))zip.addBuffer(Buffer.from(markup),name);
 zip.addReadStream(sheet,'xl/worksheets/sheet1.xml');
 zip.end();
 return output;
}

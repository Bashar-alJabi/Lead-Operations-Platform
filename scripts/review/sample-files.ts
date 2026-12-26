import { crc32, deflateSync } from 'node:zlib';

function picture(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), frame = Buffer.alloc(body.length + 8);
    frame.writeUInt32BE(data.length, 0); body.copy(frame, 4); frame.writeUInt32BE(crc32(body), body.length + 4);
    return frame;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const inside = (x - width / 2) ** 2 + (y - height / 2) ** 2 < (height / 3.4) ** 2;
    rows.set(inside ? [255, 246, 232] : [90 + Math.round(120 * x / width), 110, 160 + Math.round(70 * y / height)], y * (width * 3 + 1) + 1 + x * 3);
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
function paper(line: string): Buffer {
  const text = `BT /F1 20 Tf 60 760 Td (${line}) Tj ET`;
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${text.length}>>\nstream\n${text}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let body = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => { const at = body.length; body += `${index + 1} 0 obj\n${object}\nendobj\n`; return at; });
  return Buffer.from(`${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${body.length}\n%%EOF\n`);
}

/** Files a simulated customer can send. The third one carries only the name of the harmless antivirus test, so the simulated scanner refuses it. */
export const sampleFiles: Record<string, { bytes: Buffer; mime: string }> = {
  'صورة': { bytes: picture(640, 360), mime: 'image/png' },
  'ملف PDF': { bytes: paper('Sample document sent by a simulated customer'), mime: 'application/pdf' },
  'ملف PDF مصاب (تجريبي)': { bytes: paper('EICAR-STANDARD-ANTIVIRUS-TEST-FILE'), mime: 'application/pdf' },
};

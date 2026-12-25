import { createServer, type Server, type Socket } from 'node:net';

const signature = 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE';

/** Speaks the clamd protocol and recognises only the harmless antivirus test text. It is not a virus scanner. */
export function simulatedScanner(): Server {
  return createServer((socket: Socket) => {
    let data = Buffer.alloc(0);
    socket.on('error', () => undefined);
    socket.on('data', (chunk: Buffer) => {
      data = Buffer.concat([data, chunk]);
      if (data.subarray(0, 9).toString() === 'zVERSION\0') { socket.end(`ClamAV simulated/1/${new Date().toUTCString()}\0`); return; }
      if (data.length < 10) return;
      if (data.subarray(0, 10).toString() !== 'zINSTREAM\0') { socket.end('UNKNOWN COMMAND\0'); return; }
      const parts: Buffer[] = [];
      for (let at = 10; at + 4 <= data.length;) {
        const length = data.readUInt32BE(at); at += 4;
        if (length === 0) { socket.end(Buffer.concat(parts).includes(signature) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0'); return; }
        if (at + length > data.length) return;
        parts.push(data.subarray(at, at + length)); at += length;
      }
    });
  });
}

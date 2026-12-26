import { randomUUID } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { createSecureContext, TLSSocket } from 'node:tls';

export type Mail = { id: string; at: string; to: string; subject: string; text: string };

const words = (value: string): string => value.replace(/\?=\s+=\?/g, '?==?').replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_all, kind: string, text: string) =>
  kind.toLowerCase() === 'b' ? Buffer.from(text, 'base64').toString() : quoted(text.replaceAll('_', ' ')).toString());
function quoted(text: string): Buffer {
  const bytes: number[] = [];
  const joined = text.replace(/=\r?\n/g, '');
  for (let at = 0; at < joined.length; at += 1) {
    const hex = joined[at] === '=' ? /^[0-9a-f]{2}/i.exec(joined.slice(at + 1, at + 3))?.[0] : undefined;
    if (hex) { bytes.push(parseInt(hex, 16)); at += 2; } else bytes.push(...Buffer.from(joined[at]!));
  }
  return Buffer.from(bytes);
}

/** Reads the plain-text messages the platform sends. Anything else is shown as it arrived. */
export function readMail(raw: string, to: string): Mail {
  const split = raw.indexOf('\r\n\r\n');
  const headers = new Map(raw.slice(0, split).replace(/\r\n[ \t]+/g, ' ').split('\r\n').map((line) => {
    const colon = line.indexOf(':');
    return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()] as const;
  }));
  const body = raw.slice(split + 4);
  const encoding = headers.get('content-transfer-encoding')?.toLowerCase();
  const text = encoding === 'base64' ? Buffer.from(body, 'base64').toString() : encoding === 'quoted-printable' ? quoted(body).toString() : body;
  return { id: randomUUID(), at: new Date().toISOString(), to, subject: words(headers.get('subject') ?? ''), text: text.trim() };
}

/** Accepts mail for every address over STARTTLS with one user name and password, and keeps it. Nothing is ever forwarded. */
export function mailServer(options: { host: string; key: string; certificate: string; username: string; password: string; receive: (mail: Mail) => void }): Server {
  const context = createSecureContext({ key: options.key, cert: options.certificate, minVersion: 'TLSv1.2' });
  const talk = (socket: Socket, secure: boolean): void => {
    let buffer = '', to = '', signedIn = false, reading = false;
    const say = (line: string) => { socket.write(`${line}\r\n`); };
    const login = (user: string, password: string) => {
      signedIn = user === options.username && password === options.password;
      say(signedIn ? '235 Signed in' : '535 Wrong user name or password');
    };
    const command = (line: string): void => {
      const verb = line.split(' ', 1)[0]!.toUpperCase();
      if (verb === 'EHLO' || verb === 'HELO') say(secure ? `250-${options.host}\r\n250-8BITMIME\r\n250 AUTH PLAIN` : `250-${options.host}\r\n250 STARTTLS`);
      else if (verb === 'STARTTLS' && !secure) {
        socket.removeListener('data', read);
        socket.write('220 Ready\r\n', () => talk(new TLSSocket(socket, { isServer: true, secureContext: context }), true));
      } else if (verb === 'AUTH' && secure && /^AUTH PLAIN \S+$/i.test(line)) {
        const [, user = '', password = ''] = Buffer.from(line.split(' ')[2]!, 'base64').toString().split('\0');
        login(user, password);
      } else if (verb === 'QUIT') { say('221 Goodbye'); socket.end(); }
      else if (verb === 'NOOP' || verb === 'RSET') say('250 OK');
      else if (!signedIn) say('530 Sign in first');
      else if (verb === 'MAIL') say('250 OK');
      else if (verb === 'RCPT') { to = /<([^>]*)>/.exec(line)?.[1] ?? ''; say('250 OK'); }
      else if (verb === 'DATA' && to) { reading = true; say('354 End with a dot'); }
      else say('502 Not supported');
    };
    const read = (chunk: Buffer): void => {
      buffer += chunk.toString('latin1');
      for (;;) {
        const end = buffer.indexOf(reading ? '\r\n.\r\n' : '\r\n');
        if (end < 0) return;
        const part = buffer.slice(0, end);
        buffer = buffer.slice(end + (reading ? 5 : 2));
        if (!reading) { command(part); continue; }
        reading = false;
        options.receive(readMail(Buffer.from(part.replace(/^\.\./gm, '.'), 'latin1').toString(), to));
        to = ''; say('250 Accepted');
      }
    };
    socket.on('error', () => socket.destroy());
    socket.setTimeout(30_000, () => socket.destroy());
    socket.on('data', read);
  };
  return createServer((socket) => { talk(socket, false); socket.write(`220 ${options.host} review mailbox\r\n`); });
}

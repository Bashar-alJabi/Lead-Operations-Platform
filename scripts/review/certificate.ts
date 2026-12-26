import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';

// Node cannot issue certificates. The simulated mail server needs one because the platform only sends mail over verified TLS.
const element = (tag: number, ...parts: Buffer[]): Buffer => {
  const content = Buffer.concat(parts);
  const size = content.length < 128 ? [content.length] : content.length < 256 ? [0x81, content.length] : [0x82, content.length >> 8, content.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), content]);
};
const sequence = (...parts: Buffer[]) => element(0x30, ...parts);
const identifier = (hex: string) => element(0x06, Buffer.from(hex, 'hex'));
const time = (date: Date) => element(0x17, Buffer.from(`${date.toISOString().slice(2, 19).replace(/[-:T]/g, '')}Z`));

/** A certificate for one host name, signed by itself. Only processes started with NODE_EXTRA_CA_CERTS pointing at it trust it. */
export function selfSignedCertificate(host: string, now = new Date()): { key: string; certificate: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const algorithm = sequence(identifier('2a8648ce3d040302'));
  const name = sequence(element(0x31, sequence(identifier('550403'), element(0x0c, Buffer.from(host)))));
  const serial = randomBytes(16);
  serial[0] = (serial[0]! & 0x7f) | 0x40;
  const extension = (id: string, critical: boolean, value: Buffer) =>
    sequence(identifier(id), ...critical ? [element(0x01, Buffer.from([0xff]))] : [], element(0x04, value));
  const body = sequence(element(0xa0, element(0x02, Buffer.from([2]))), element(0x02, serial), algorithm, name,
    sequence(time(new Date(now.getTime() - 86_400_000)), time(new Date(now.getTime() + 3650 * 86_400_000))), name,
    publicKey.export({ type: 'spki', format: 'der' }),
    element(0xa3, sequence(extension('551d13', true, sequence(element(0x01, Buffer.from([0xff])))), extension('551d11', false, sequence(element(0x82, Buffer.from(host)))))));
  const certificate = sequence(body, algorithm, element(0x03, Buffer.from([0]), sign('sha256', body, privateKey)));
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    certificate: `-----BEGIN CERTIFICATE-----\n${certificate.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n` };
}

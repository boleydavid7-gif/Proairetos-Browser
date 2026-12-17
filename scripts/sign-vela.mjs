// Compatible with ProairetOS App Center's proairetos-vela-v1 signature format.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';

const publicKey = createPublicKey(`-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEALrBfBlOUkLK6ERbDYVn3QMJajOUlb1aXJ0wUioQeYnU=
-----END PUBLIC KEY-----`);
const file = process.argv[2];
if (!file || !/^vela_[\w.+~-]+_amd64\.deb$/.test(basename(file))) throw new Error('Expected a Vela amd64 Debian package');
const raw = process.env.PROAIRETOS_BUNDLE_SIGNING_KEY;
if (!raw) throw new Error('Missing PROAIRETOS_BUNDLE_SIGNING_KEY');
const body = raw.replace(/\\n/g, '\n').replace(/-----(BEGIN|END) [A-Z ]*PRIVATE KEY-----/g, '').replace(/\s+/g, '');
const key = createPrivateKey({ key: Buffer.from(body, 'base64'), format: 'der', type: 'pkcs8' });
if (key.asymmetricKeyType !== 'ed25519' || !createPublicKey(key).export({type:'spki',format:'der'}).equals(publicKey.export({type:'spki',format:'der'}))) throw new Error('Signing key does not match ProairetOS trusted public key');
const bytes = await readFile(file);
const statement = Buffer.from(`proairetos-vela-v1\n${basename(file)}\n${createHash('sha256').update(bytes).digest('hex')}\n${bytes.length}\n`);
const signature = sign(null, statement, key);
if (!verify(null, statement, publicKey, signature)) throw new Error('Signature verification failed');
await writeFile(file + '.sig', signature.toString('base64') + '\n');
console.log('Package signature verified.');

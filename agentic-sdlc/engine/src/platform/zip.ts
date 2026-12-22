/** A zip archive that comes out byte for byte the same for the same input: fixed order, no timestamps. */
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  /** With forward slashes, relative. */
  path: string;
  data: Uint8Array;
  /** Marks a script that has to stay runnable after unpacking on Linux or macOS. */
  executable?: boolean;
}

// 1980-01-01, the earliest date a zip entry can hold.
const DOS_DATE = 0x21;

export function zip(entries: readonly ZipEntry[]): Uint8Array {
  const locals: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const { path, data, executable } of entries) {
    const name = Buffer.from(path, 'utf8');
    const packed = deflateRawSync(data, { level: 9 });
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0); // version needed
    fields.writeUInt16LE(0x0800, 2); // names are UTF-8
    fields.writeUInt16LE(8, 4); // deflate
    fields.writeUInt16LE(0, 6); // time
    fields.writeUInt16LE(DOS_DATE, 8);
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(name.length, 22);
    fields.writeUInt16LE(0, 24); // no extra field
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), fields, name, packed]);
    locals.push(local);

    const tail = Buffer.alloc(14); // comment length, disk, internal and external attributes, offset
    if (executable) tail.writeUInt32LE((0o100755 << 16) >>> 0, 6);
    tail.writeUInt32LE(offset, 10);
    // The second byte says which system the attributes are for: 3 is Unix.
    directory.push(Buffer.concat([Buffer.from([0x50, 0x4b, 0x01, 0x02, 20, executable ? 3 : 0]), fields, tail, name]));
    offset += local.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(directory.length, 8);
  end.writeUInt16LE(directory.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, central, end]));
}

const cut = () => new Error('the zip file is damaged or not complete');

/**
 * Reads the wanted files out of a zip. Everything else in it is left packed. Nothing is written to disk, so a name in it
 * cannot point anywhere, and `maxBytes` bounds what the files may unpack to together.
 */
export function unzip(bytes: Uint8Array, wanted: (path: string) => boolean, maxBytes: number): Map<string, Buffer> {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > buffer.length) throw cut();
  const found = new Map<string, Buffer>();
  let left = maxBytes;
  let at = buffer.readUInt32LE(end + 16);
  for (let n = buffer.readUInt16LE(end + 10); n > 0; n--) {
    if (at + 46 > end || buffer.readUInt32LE(at) !== 0x02014b50) throw cut();
    const [flags, method] = [buffer.readUInt16LE(at + 8), buffer.readUInt16LE(at + 10)];
    const [checksum, packed, size] = [buffer.readUInt32LE(at + 16), buffer.readUInt32LE(at + 20), buffer.readUInt32LE(at + 24)];
    const nameEnd = at + 46 + buffer.readUInt16LE(at + 28);
    const path = buffer.subarray(at + 46, nameEnd).toString('utf8');
    const local = buffer.readUInt32LE(at + 42);
    at = nameEnd + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    if (path.endsWith('/') || !wanted(path)) continue;
    if (found.has(path)) throw new Error(`the zip file contains ${path} twice`);
    if (flags & 1) throw new Error('the zip file is protected with a password');
    if (local + 30 > end || buffer.readUInt32LE(local) !== 0x04034b50) throw cut();
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    if (start + packed > end) throw cut();
    if (size > left) throw new Error('the zip file unpacks to more than is allowed');
    const raw = buffer.subarray(start, start + packed);
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) {
      try {
        data = size === 0 ? Buffer.alloc(0) : inflateRawSync(raw, { maxOutputLength: size });
      } catch {
        throw cut();
      }
    } else throw new Error('the zip file uses a kind of compression that is not supported');
    if (data.length !== size || crc32(data) !== checksum) throw cut();
    left -= size;
    found.set(path, data);
  }
  return found;
}

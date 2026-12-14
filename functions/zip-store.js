/**
 * A plain .zip of whole files, nothing compressed (MOS-34's "Download all").
 *
 * PDFs are already compressed, so storing them as they are costs almost
 * nothing and needs no library: a local header before each file, a central
 * directory after, and an end record. Names are written as UTF-8 (flag bit
 * 11), so "Tom & Mary Reyes" and accented names open correctly on a Mac and
 * on Windows. Under 65,535 files and 4 GB, which a church's statements are.
 *
 * Loaded by the root unit suite (`npm test`).
 */

const zlib = require("zlib");

const UTF8 = 0x0800;

/**
 * @param {Date} d
 * @return {{time: number, date: number}} MS-DOS time and date
 */
function dosTime(d) {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) |
      Math.floor(d.getSeconds() / 2),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) |
      d.getDate(),
  };
}

/**
 * @param {Array<{name: string, bytes: Uint8Array}>} files
 * @param {Date} [when] the time stamped on every file
 * @return {Buffer} the .zip
 */
function zipFiles(files, when) {
  const {time, date} = dosTime(when || new Date());
  /** @type {Buffer[]} */
  const parts = [];
  /** @type {Buffer[]} */
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const data = Buffer.from(f.bytes);
    const crc = zlib.crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(UTF8, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, data);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4); // made by
    dir.writeUInt16LE(20, 6); // version needed
    dir.writeUInt16LE(UTF8, 8);
    dir.writeUInt16LE(0, 10);
    dir.writeUInt16LE(time, 12);
    dir.writeUInt16LE(date, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(data.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    // extra, comment, disk, internal attrs: 0
    dir.writeUInt32LE(0, 38); // external attrs
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);

    offset += local.length + name.length + data.length;
  }
  const dirBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dirBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat(parts.concat([dirBytes, end]));
}

module.exports = {zipFiles};

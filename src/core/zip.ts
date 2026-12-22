import zlib from 'node:zlib'

/** Reads a zip in memory. Every entry is checked (paths, links, sizes) before anything is handed back to be written. */
export const LIMITS = { entries: 2000, file: 10 * 1048576, total: 50 * 1048576, archive: 100 * 1048576, depth: 24 }

export function safeParts(name: string): string[] {
  const unsafe = () => new Error(`Unsafe path in the source: ${JSON.stringify(name)}`)
  if (!name || name.startsWith('/') || name.includes('\\') || /[\x00-\x1f\x7f]/.test(name)) throw unsafe()
  const parts = name.split('/').filter(part => part && part !== '.')
  if (!parts.length || parts.length > LIMITS.depth || parts.some(part => part === '..' || part.length > 255 || part.includes(':'))) throw unsafe()
  return parts
}

export const isJunk = (parts: string[]) => parts.includes('__MACOSX') || parts.includes('.git') || ['.DS_Store', 'Thumbs.db'].includes(parts.at(-1)!)

const TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})
export function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) crc = TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export interface ZipEntry { parts: string[]; data?: Buffer; executable: boolean }

export function unzip(bytes: Buffer): ZipEntry[] {
  const damaged = () => new Error('That zip file is damaged or not a zip.')
  let end = bytes.length - 22
  while (end >= Math.max(0, bytes.length - 22 - 65535) && bytes.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0 || end < bytes.length - 22 - 65535) throw damaged()
  const count = bytes.readUInt16LE(end + 10)
  let cursor = bytes.readUInt32LE(end + 16)
  if (bytes.readUInt16LE(end + 4) !== 0) throw new Error('Multi-part archives are not supported.')
  if (count === 0xffff || cursor === 0xffffffff) throw new Error('Zip64 archives are not supported.')
  if (count > LIMITS.entries) throw new Error('More than 2000 files.')

  const out: ZipEntry[] = []
  const seen = new Set<string>()
  let total = 0
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > bytes.length || bytes.readUInt32LE(cursor) !== 0x02014b50) throw damaged()
    const madeBy = bytes.readUInt16LE(cursor + 4) >> 8, flags = bytes.readUInt16LE(cursor + 8), method = bytes.readUInt16LE(cursor + 10)
    const crc = bytes.readUInt32LE(cursor + 16), packed = bytes.readUInt32LE(cursor + 20), size = bytes.readUInt32LE(cursor + 24)
    const nameLength = bytes.readUInt16LE(cursor + 28)
    const mode = bytes.readUInt32LE(cursor + 38) >>> 16, offset = bytes.readUInt32LE(cursor + 42)
    if (cursor + 46 + nameLength > bytes.length) throw damaged()
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLength)
    cursor += 46 + nameLength + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32)

    if (flags & 0x41) throw new Error('Encrypted archives are not supported.')
    if (packed === 0xffffffff || size === 0xffffffff) throw new Error('Zip64 archives are not supported.')
    // The Unix file type lives in the top bits. Links and devices are never extracted.
    if (madeBy === 3 && [0xa000, 0x1000, 0x2000, 0x6000, 0xc000].includes(mode & 0xf000)) throw new Error(`It contains a link or special file (${name}).`)
    const parts = safeParts(name)
    if (isJunk(parts)) continue
    const key = parts.join('/').toLowerCase()
    if (seen.has(key)) throw new Error(`The same file is in the archive twice: ${parts.join('/')}`)
    seen.add(key)
    if (name.endsWith('/')) { out.push({ parts, executable: false }); continue }

    if (size > LIMITS.file) throw new Error(`${name} is larger than 10 MB.`)
    if (size > 1048576 && size / Math.max(packed, 1) > 100) throw new Error(`${name} expands suspiciously (possible zip bomb).`)
    total += size
    if (total > LIMITS.total) throw new Error('The contents are larger than 50 MB.')
    if (offset + 30 > bytes.length || bytes.readUInt32LE(offset) !== 0x04034b50) throw damaged()
    const start = offset + 30 + bytes.readUInt16LE(offset + 26) + bytes.readUInt16LE(offset + 28)
    if (start + packed > bytes.length) throw damaged()
    const body = bytes.subarray(start, start + packed)
    if (method !== 0 && method !== 8) throw new Error(`Unsupported compression in ${name}.`)
    // The output is capped at the declared size, so a lying header cannot make us allocate more.
    const data = size === 0 ? Buffer.alloc(0) : method === 0 ? Buffer.from(body) : zlib.inflateRawSync(body, { maxOutputLength: size })
    if (data.length !== size || crc32(data) !== crc) throw damaged()
    out.push({ parts, data, executable: madeBy === 3 && (mode & 0o100) !== 0 })
  }
  return out
}

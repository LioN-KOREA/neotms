/**
 * 압축 없이 묶기만 하는 아주 작은 zip 만들기 (팀장님 2026-12-17, PO 여러 건 다운로드).
 * PDF 는 이미 압축된 파일이라 따로 압축(deflate)하지 않고 'store' 방식으로 담는다 — 라이브러리 없이 충분하다.
 * 파일 이름은 UTF-8 (일반 목적 비트 11) 이라 한글 이름도 그대로 열린다. 가져오는 것이 없다 — jest 가 그대로 시험한다.
 */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export interface ZipEntry {
  name: string
  data: Uint8Array
}

/** 같은 이름이 둘이면 뒤의 것에 ' (2)' 를 붙여 구분한다 (확장자 앞). */
export function uniqueNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>()
  return names.map((n) => {
    const count = (seen.get(n) ?? 0) + 1
    seen.set(n, count)
    if (count === 1) return n
    const dot = n.lastIndexOf('.')
    return dot > 0 ? `${n.slice(0, dot)} (${String(count)})${n.slice(dot)}` : `${n} (${String(count)})`
  })
}

export function buildZip(entries: readonly ZipEntry[]): Uint8Array {
  const enc = new TextEncoder()
  const names = uniqueNames(entries.map((e) => e.name))
  const chunks: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  const u16 = (v: DataView, o: number, n: number) => v.setUint16(o, n, true)
  const u32 = (v: DataView, o: number, n: number) => v.setUint32(o, n >>> 0, true)

  entries.forEach((e, i) => {
    const name = enc.encode(names[i]!)
    const crc = crc32(e.data)
    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    u32(lv, 0, 0x04034b50)
    u16(lv, 4, 20)
    u16(lv, 6, 0x0800) // UTF-8 이름
    u16(lv, 8, 0) // store
    u16(lv, 10, 0)
    u16(lv, 12, 0x21) // 1980-01-01
    u32(lv, 14, crc)
    u32(lv, 18, e.data.length)
    u32(lv, 22, e.data.length)
    u16(lv, 26, name.length)
    u16(lv, 28, 0)
    local.set(name, 30)
    chunks.push(local, e.data)

    const cd = new Uint8Array(46 + name.length)
    const cv = new DataView(cd.buffer)
    u32(cv, 0, 0x02014b50)
    u16(cv, 4, 20)
    u16(cv, 6, 20)
    u16(cv, 8, 0x0800)
    u16(cv, 10, 0)
    u16(cv, 12, 0)
    u16(cv, 14, 0x21)
    u32(cv, 16, crc)
    u32(cv, 20, e.data.length)
    u32(cv, 24, e.data.length)
    u16(cv, 28, name.length)
    u32(cv, 42, offset)
    cd.set(name, 46)
    central.push(cd)
    offset += local.length + e.data.length
  })

  const cdSize = central.reduce((a, c) => a + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  u32(ev, 0, 0x06054b50)
  u16(ev, 8, entries.length)
  u16(ev, 10, entries.length)
  u32(ev, 12, cdSize)
  u32(ev, 16, offset)

  const out = new Uint8Array(offset + cdSize + end.length)
  let p = 0
  for (const c of [...chunks, ...central, end]) {
    out.set(c, p)
    p += c.length
  }
  return out
}

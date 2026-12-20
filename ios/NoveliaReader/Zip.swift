import Foundation
import Compression

private let crcTable: [UInt32] = {
    var table = [UInt32](repeating: 0, count: 256)
    for i in 0..<256 {
        var c = UInt32(i)
        for _ in 0..<8 {
            c = (c & 1) != 0 ? (0xEDB88320 ^ (c >> 1)) : (c >> 1)
        }
        table[i] = c
    }
    return table
}()

func crc32(_ data: Data) -> UInt32 {
    var crc: UInt32 = 0xFFFFFFFF
    for b in data {
        crc = crcTable[Int((crc ^ UInt32(b)) & 0xFF)] ^ (crc >> 8)
    }
    return crc ^ 0xFFFFFFFF
}

extension Data {
    mutating func appendLE16(_ v: UInt16) {
        append(UInt8(v & 0xFF))
        append(UInt8((v >> 8) & 0xFF))
    }
    mutating func appendLE32(_ v: UInt32) {
        append(UInt8(v & 0xFF))
        append(UInt8((v >> 8) & 0xFF))
        append(UInt8((v >> 16) & 0xFF))
        append(UInt8((v >> 24) & 0xFF))
    }
}

/// Minimal ZIP writer: all entries are STORED (method 0). This is valid for EPUB (only the
/// mimetype entry is required to be stored) and keeps the code path tiny and reliable.
final class ZipWriter {
    private var body = Data()
    private var central = Data()
    private var count = 0

    func add(_ path: String, _ data: Data) {
        let nameData = path.data(using: .utf8) ?? Data()
        let crc = crc32(data)
        let offset = UInt32(body.count)
        body.appendLE32(0x04034b50)
        body.appendLE16(20)          // version needed
        body.appendLE16(0x0800)      // UTF-8 names
        body.appendLE16(0)           // stored
        body.appendLE16(0)           // mod time
        body.appendLE16(0x21)        // mod date, valid DOS date
        body.appendLE32(crc)
        body.appendLE32(UInt32(data.count))
        body.appendLE32(UInt32(data.count))
        body.appendLE16(UInt16(nameData.count))
        body.appendLE16(0)
        body.append(nameData)
        body.append(data)

        central.appendLE32(0x02014b50)
        central.appendLE16(20)       // version made by
        central.appendLE16(20)       // version needed
        central.appendLE16(0x0800)
        central.appendLE16(0)
        central.appendLE16(0)
        central.appendLE16(0x21)
        central.appendLE32(crc)
        central.appendLE32(UInt32(data.count))
        central.appendLE32(UInt32(data.count))
        central.appendLE16(UInt16(nameData.count))
        central.appendLE16(0)
        central.appendLE16(0)
        central.appendLE16(0)
        central.appendLE16(0)
        central.appendLE32(0)
        central.appendLE32(offset)
        central.append(nameData)
        count += 1
    }

    func finish() -> Data {
        let cdOffset = UInt32(body.count)
        let cdSize = UInt32(central.count)
        var out = body
        out.append(central)
        out.appendLE32(0x06054b50)
        out.appendLE16(0)
        out.appendLE16(0)
        out.appendLE16(UInt16(count))
        out.appendLE16(UInt16(count))
        out.appendLE32(cdSize)
        out.appendLE32(cdOffset)
        out.appendLE16(0)
        return out
    }
}

/// Minimal ZIP reader with raw-deflate (method 8) inflate via the Compression framework.
final class ZipArchive {
    struct Entry {
        let name: String
        let method: UInt16
        let compressedSize: Int
        let uncompressedSize: Int
        let localOffset: Int
    }

    private let bytes: [UInt8]
    private(set) var entries: [Entry] = []
    private var byName: [String: Entry] = [:]

    init(_ data: Data) throws {
        bytes = [UInt8](data)
        guard let eocd = ZipArchive.findEOCD(bytes) else {
            throw ApiException(status: 0, message: "EPUB 文件损坏（ZIP 结束记录缺失）")
        }
        let total = Int(ZipArchive.le16(bytes, eocd + 10))
        let cdOffset = Int(ZipArchive.le32(bytes, eocd + 16))
        var p = cdOffset
        for _ in 0..<total {
            guard p + 46 <= bytes.count, ZipArchive.le32(bytes, p) == 0x02014b50 else { break }
            let method = ZipArchive.le16(bytes, p + 10)
            let compSize = Int(ZipArchive.le32(bytes, p + 20))
            let uncompSize = Int(ZipArchive.le32(bytes, p + 24))
            let fnLen = Int(ZipArchive.le16(bytes, p + 28))
            let extraLen = Int(ZipArchive.le16(bytes, p + 30))
            let commentLen = Int(ZipArchive.le16(bytes, p + 32))
            let localOffset = Int(ZipArchive.le32(bytes, p + 42))
            guard p + 46 + fnLen <= bytes.count else { break }
            let nameBytes = Array(bytes[(p + 46)..<(p + 46 + fnLen)])
            let name = String(bytes: nameBytes, encoding: .utf8)
                ?? String(bytes: nameBytes, encoding: .isoLatin1)
                ?? ""
            let e = Entry(name: name, method: method, compressedSize: compSize,
                          uncompressedSize: uncompSize, localOffset: localOffset)
            entries.append(e)
            byName[name] = e
            p += 46 + fnLen + extraLen + commentLen
        }
    }

    func extract(_ name: String) -> Data? {
        guard let e = byName[name] else { return nil }
        return extract(e)
    }

    func extract(_ e: Entry) -> Data? {
        let p = e.localOffset
        guard p >= 0, p + 30 <= bytes.count, ZipArchive.le32(bytes, p) == 0x04034b50 else { return nil }
        let fnLen = Int(ZipArchive.le16(bytes, p + 26))
        let extraLen = Int(ZipArchive.le16(bytes, p + 28))
        let start = p + 30 + fnLen + extraLen
        let end = start + e.compressedSize
        guard start >= 0, end <= bytes.count, start <= end else { return nil }
        let comp = Data(bytes[start..<end])
        if e.method == 0 { return comp }
        if e.method == 8 { return inflateRaw(comp, expectedSize: e.uncompressedSize) }
        return nil
    }

    private static func findEOCD(_ b: [UInt8]) -> Int? {
        if b.count < 22 { return nil }
        let minPos = max(0, b.count - 22 - 65535)
        var i = b.count - 22
        while i >= minPos {
            if b[i] == 0x50 && b[i + 1] == 0x4b && b[i + 2] == 0x05 && b[i + 3] == 0x06 {
                return i
            }
            i -= 1
        }
        return nil
    }

    private static func le16(_ b: [UInt8], _ o: Int) -> UInt16 {
        return UInt16(b[o]) | (UInt16(b[o + 1]) << 8)
    }

    private static func le32(_ b: [UInt8], _ o: Int) -> UInt32 {
        return UInt32(b[o]) | (UInt32(b[o + 1]) << 8) | (UInt32(b[o + 2]) << 16) | (UInt32(b[o + 3]) << 24)
    }
}

private func inflateRaw(_ input: Data, expectedSize: Int) -> Data? {
    if input.isEmpty { return Data() }
    let streamPtr = UnsafeMutablePointer<compression_stream>.allocate(capacity: 1)
    defer { streamPtr.deallocate() }
    guard compression_stream_init(streamPtr, COMPRESSION_STREAM_DECODE, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
        return nil
    }
    defer { compression_stream_destroy(streamPtr) }

    let dstSize = max(64 * 1024, min(expectedSize + 64, 4 * 1024 * 1024))
    let dst = UnsafeMutablePointer<UInt8>.allocate(capacity: dstSize)
    defer { dst.deallocate() }

    var out = Data()
    var ok = true
    input.withUnsafeBytes { rawBuf in
        guard let base = rawBuf.bindMemory(to: UInt8.self).baseAddress else {
            ok = false
            return
        }
        var srcPtr = base
        var srcSize = input.count
        while true {
            streamPtr.pointee.src_ptr = srcPtr
            streamPtr.pointee.src_size = srcSize
            streamPtr.pointee.dst_ptr = dst
            streamPtr.pointee.dst_size = dstSize
            let status = compression_stream_process(streamPtr, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
            let produced = dstSize - streamPtr.pointee.dst_size
            if produced > 0 { out.append(dst, count: produced) }
            let consumed = srcSize - streamPtr.pointee.src_size
            if consumed > 0 {
                srcPtr += consumed
                srcSize -= consumed
            }
            if status == COMPRESSION_STATUS_END { break }
            if status != COMPRESSION_STATUS_OK {
                ok = false
                break
            }
            if consumed == 0 && produced == 0 {
                ok = false
                break
            }
        }
    }
    return ok ? out : nil
}

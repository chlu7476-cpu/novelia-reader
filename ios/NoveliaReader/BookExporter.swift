import Foundation

/// Exports locally downloaded chapters to TXT or a minimal EPUB 3 file. Mirrors BookExporter.java,
/// including the exact output file names and XML structure.
final class BookExporter {
    static let shared = BookExporter()
    private let store = Store.shared
    private let fm = FileManager.default

    private init() {}

    func build(provider: String?, novel: String?, format: String?) throws -> URL {
        return try buildFor(provider: provider, novel: novel, explicitKey: nil, format: format, engine: "auto")
    }

    func buildFor(provider: String?, novel: String?, explicitKey: String?, format: String?, engine: String?) throws -> URL {
        let key = resolveKey(provider, novel, explicitKey)
        return try buildKey(key, format: format, engine: engine)
    }

    func cleanup() {
        let dir = store.cacheDir("exports")
        try? fm.removeItem(at: dir)
    }

    private func resolveKey(_ provider: String?, _ novel: String?, _ explicitKey: String?) -> String {
        let p = provider ?? ""
        let n = novel ?? ""
        let ek = explicitKey ?? ""
        let safePattern = "^[A-Za-z0-9._-]{1,120}$"
        if !ek.isEmpty && ek.range(of: safePattern, options: .regularExpression) != nil && !ek.contains("..") {
            return ek
        }
        if p == "local" && n.range(of: safePattern, options: .regularExpression) != nil && !n.contains("..") {
            if n.hasPrefix("local__") { return n }
        }
        return store.key(p, n)
    }

    private func buildKey(_ key: String, format: String?, engine: String?) throws -> URL {
        guard let meta = store.readMeta(key) else {
            throw ApiException(status: 0, message: "还没有下载这本书")
        }
        let title = firstNonEmpty([meta.optString("titleZh"), meta.optString("titleJp"), "Novelia"])
        let author = meta.optString("author")
        let toc = meta.optArray("toc") ?? []
        var chapters: [(title: String, paragraphs: [String])] = []
        for (i, rawItem) in toc.enumerated() {
            guard let item = rawItem as? [String: Any] else { continue }
            let raw = store.readChapter(key, i)
            if raw.isEmpty { continue }
            guard let c = jsonObject(raw) else { continue }
            let ct = firstNonEmpty([c.optString("titleZh"), c.optString("titleJp"),
                                    item.optString("titleZh"), item.optString("titleJp"),
                                    "第 \(i + 1) 章"])
            let paras = paragraphs(c, engine: engine)
            if !paras.isEmpty { chapters.append((ct, paras)) }
        }
        if chapters.isEmpty {
            throw ApiException(status: 0, message: "还没有下载章节，先下载整本再导出")
        }
        let exportsRoot = store.cacheDir("exports")
        var safeKey = key.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
        if safeKey.isEmpty { safeKey = "book" }
        let dir = exportsRoot.appendingPathComponent(safeKey, isDirectory: true)
        try? fm.removeItem(at: dir)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let safe = safeFileName(title, fallback: "Novelia")
        let isEpub = (format ?? "").lowercased() == "epub"
        let out = dir.appendingPathComponent(safe + (isEpub ? ".epub" : ".txt"))
        if isEpub {
            try writeEpub(out, title: title, author: author, chapters: chapters)
        } else {
            try writeTxt(out, title: title, author: author, chapters: chapters)
        }
        return out
    }

    private func firstNonEmpty(_ values: [String]) -> String {
        for v in values {
            let t = v.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { return t }
        }
        return ""
    }

    private func paragraphs(_ c: [String: Any], engine: String?) -> [String] {
        let wanted = (engine ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !wanted.isEmpty && wanted.lowercased() != "auto" {
            let preferred = readParagraphs(c, wanted + "Paragraphs")
            if !preferred.isEmpty { return preferred }
        }
        var best: [String] = []
        for e in ["sakura", "gpt", "youdao", "baidu"] {
            let arr = readParagraphs(c, e + "Paragraphs")
            if arr.count > best.count { best = arr }
        }
        if !best.isEmpty { return best }
        let legacy = readParagraphs(c, "zhParagraphs")
        if !legacy.isEmpty { return legacy }
        return readParagraphs(c, "paragraphs")
    }

    private func readParagraphs(_ c: [String: Any], _ field: String) -> [String] {
        guard let arr = c[field] as? [Any] else { return [] }
        var out: [String] = []
        for item in arr {
            let s = (item as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if s.isEmpty { continue }
            if s.range(of: "^!\\[[^\\]]*\\]\\(.*", options: .regularExpression) != nil { continue }
            out.append(s)
        }
        return out
    }

    private func writeTxt(_ out: URL, title: String, author: String, chapters: [(title: String, paragraphs: [String])]) throws {
        var sb = "\u{FEFF}"
        sb += title + "\n"
        if !author.isEmpty { sb += "作者：\(author)\n" }
        sb += "\n"
        for c in chapters {
            sb += "\n\n\(c.title)\n\n"
            for p in c.paragraphs { sb += p + "\n\n" }
        }
        guard let data = sb.data(using: .utf8) else {
            throw ApiException(status: 0, message: "导出失败")
        }
        try data.write(to: out, options: .atomic)
    }

    private func put(_ zip: ZipWriter, _ path: String, _ text: String) {
        zip.add(path, text.data(using: .utf8) ?? Data())
    }

    private func xmlEscape(_ s: String) -> String {
        let clean = regexReplace("[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]", in: s, options: [], with: "")
        return clean
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
            .replacingOccurrences(of: "'", with: "&apos;")
    }

    private func writeEpub(_ out: URL, title: String, author: String, chapters: [(title: String, paragraphs: [String])]) throws {
        let zip = ZipWriter()
        zip.add("mimetype", Data("application/epub+zip".utf8))
        put(zip, "META-INF/container.xml", "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<container version=\"1.0\" xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\"><rootfiles><rootfile full-path=\"OEBPS/content.opf\" media-type=\"application/oebps-package+xml\"/></rootfiles></container>")
        put(zip, "OEBPS/style.css", "body{font-family:serif;line-height:1.8;margin:1.2em}h1{font-size:1.35em;line-height:1.5}p{text-indent:2em;margin:0 0 .7em;text-align:justify}")

        var manifest = ""
        var spine = ""
        for (i, ch) in chapters.enumerated() {
            let name = "ch\(i + 1).xhtml"
            var x = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\"><head><meta charset=\"UTF-8\"/><title>\(xmlEscape(ch.title))</title><link rel=\"stylesheet\" href=\"style.css\"/></head><body><h1>\(xmlEscape(ch.title))</h1>"
            for p in ch.paragraphs { x += "<p>\(xmlEscape(p))</p>" }
            x += "</body></html>"
            put(zip, "OEBPS/\(name)", x)
            manifest += "<item id=\"c\(i + 1)\" href=\"\(name)\" media-type=\"application/xhtml+xml\"/>"
            spine += "<itemref idref=\"c\(i + 1)\"/>"
        }

        let fmt = DateFormatter()
        fmt.locale = Locale(identifier: "en_US_POSIX")
        fmt.timeZone = TimeZone(identifier: "UTC")
        fmt.dateFormat = "yyyy-MM-dd'T'HH:mm:ss'Z'"
        let modified = fmt.string(from: Date())
        let stamp = nowMs()

        var opf = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
        opf += "<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"3.0\" unique-identifier=\"bookid\">"
        opf += "<metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:identifier id=\"bookid\">novelia-\(stamp)</dc:identifier><dc:title>\(xmlEscape(title))</dc:title>"
        if !author.isEmpty { opf += "<dc:creator>\(xmlEscape(author))</dc:creator>" }
        opf += "<dc:language>zh-CN</dc:language><meta property=\"dcterms:modified\">\(modified)</meta></metadata>"
        opf += "<manifest><item id=\"css\" href=\"style.css\" media-type=\"text/css\"/><item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/><item id=\"ncx\" href=\"toc.ncx\" media-type=\"application/x-dtbncx+xml\"/>"
        opf += manifest + "</manifest><spine toc=\"ncx\">" + spine + "</spine></package>"
        put(zip, "OEBPS/content.opf", opf)

        var nav = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\"><head><title>\(xmlEscape(title))</title></head><body><nav epub:type=\"toc\"><h1>\(xmlEscape(title))</h1><ol>"
        for (i, ch) in chapters.enumerated() {
            nav += "<li><a href=\"ch\(i + 1).xhtml\">\(xmlEscape(ch.title))</a></li>"
        }
        nav += "</ol></nav></body></html>"
        put(zip, "OEBPS/nav.xhtml", nav)

        var ncx = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
        ncx += "<ncx xmlns=\"http://www.daisy.org/z3986/2005/ncx/\" version=\"2005-1\"><head><meta name=\"dtb:uid\" content=\"novelia-\(stamp)\"/></head><docTitle><text>\(xmlEscape(title))</text></docTitle><navMap>"
        for (i, ch) in chapters.enumerated() {
            ncx += "<navPoint id=\"np\(i + 1)\" playOrder=\"\(i + 1)\"><navLabel><text>\(xmlEscape(ch.title))</text></navLabel><content src=\"ch\(i + 1).xhtml\"/></navPoint>"
        }
        ncx += "</navMap></ncx>"
        put(zip, "OEBPS/toc.ncx", ncx)

        let data = zip.finish()
        try data.write(to: out, options: .atomic)
    }
}

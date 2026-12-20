import Foundation
import CryptoKit
import CoreFoundation

struct WenkuChapter {
    var title: String
    var paragraphs: [String]
}

struct WenkuParsedBook {
    var title: String = ""
    var author: String = ""
    var chapters: [WenkuChapter] = []
}

private func firstCapture(_ pattern: String, in text: String,
                          options: NSRegularExpression.Options = [.caseInsensitive, .dotMatchesLineSeparators]) -> String? {
    guard let rx = try? NSRegularExpression(pattern: pattern, options: options) else { return nil }
    let ns = text as NSString
    guard let m = rx.firstMatch(in: text, options: [], range: NSRange(location: 0, length: ns.length)),
          m.numberOfRanges > 1 else { return nil }
    return ns.substring(with: m.range(at: 1))
}

/// Port of Android Wenku.java: EPUB/TXT/SRT parsing, translation-engine retry, local import and
/// wenku volume preparation. The parsed output keeps the exact same meta/chapter JSON shape.
final class WenkuEngine {
    static let shared = WenkuEngine()
    private let translators = ["sakura", "gpt", "youdao", "baidu"]
    private let parserVersion = 6

    private init() {}

    // MARK: - Public API

    func prepare(novelId: String?, volumeId: String?, translator: String?) throws -> String {
        guard let novelId = novelId, !novelId.isEmpty, let volumeId = volumeId, !volumeId.isEmpty else {
            throw ApiException(status: 0, message: "缺少文库书籍信息")
        }
        let tr = normalizeTranslator(translator)
        let key = Store.shared.key("wenku", sha256Hex(novelId + "|" + volumeId + "|" + tr))
        if let old = Store.shared.readMeta(key),
           old.optInt("parserVersion") >= parserVersion,
           let toc = old.optArray("toc"), !toc.isEmpty {
            return Store.shared.metaJson(key)
        }

        let order = translatorOrder(novelId: novelId, volumeId: volumeId, requested: tr)
        var translated: WenkuParsedBook?
        var rawCandidate: WenkuParsedBook?
        var usedTr: String?
        var lastError: Error?
        for cand in order {
            let modes = cand == tr ? ["zh", "zh-jp"] : ["zh"]
            for mode in modes {
                do {
                    let data = try ApiClient.shared.getBytes(translatedUrl(novelId: novelId, volumeId: volumeId, translator: cand, mode: mode))
                    let p = try parseVolume(volumeId: volumeId, data: data)
                    if p.chapters.isEmpty {
                        throw ApiException(status: 0, message: "文库中没有找到可读章节")
                    }
                    if mode == "zh" && looksUntranslated(p) {
                        if rawCandidate == nil { rawCandidate = p }
                        break
                    }
                    translated = p
                    usedTr = cand
                    break
                } catch {
                    lastError = error
                }
            }
            if translated != nil { break }
        }

        if translated == nil {
            let rawBases = [
                "https://" + ApiClient.host + "/files-wenku/",
                "https://" + ApiClient.fallbackHost + "/files-wenku/"
            ]
            for base in rawBases {
                do {
                    let url = base + ApiClient.shared.urlEncode(novelId) + "/" + ApiClient.shared.urlEncode(volumeId)
                    let data = try ApiClient.shared.getBytes(url)
                    let p = try parseVolume(volumeId: volumeId, data: data)
                    if p.chapters.isEmpty { continue }
                    rawCandidate = p
                    break
                } catch {
                    lastError = error
                }
            }
        }

        let originalOnly = translated == nil
        guard var parsed = originalOnly ? rawCandidate : translated, !parsed.chapters.isEmpty else {
            throw ApiException(status: 0, message: lastError.map { apiErrorMessage($0) } ?? "文库文件下载失败")
        }
        if parsed.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            parsed.title = volumeId.replacingOccurrences(of: "\\.epub$", with: "", options: [.regularExpression, .caseInsensitive])
        }

        var meta: [String: Any] = [:]
        meta["providerId"] = "wenku"
        meta["novelId"] = novelId
        meta["source"] = "wenku"
        meta["parserVersion"] = parserVersion
        meta["volumeId"] = volumeId
        meta["translator"] = originalOnly ? "original" : (usedTr ?? tr)
        meta["requestedTranslator"] = tr
        meta["translated"] = !originalOnly
        meta["originalOnly"] = originalOnly
        if originalOnly {
            meta["note"] = "暂无译文，已打开日文原版"
        } else if let u = usedTr, u != tr {
            meta["fallbackTranslator"] = u
        }
        meta["titleJp"] = parsed.title
        meta["titleZh"] = parsed.title
        meta["author"] = parsed.author
        meta["total"] = parsed.chapters.count
        meta["downloadable"] = parsed.chapters.count
        meta["createdAt"] = nowMs()
        var toc: [[String: Any]] = []
        for (i, c) in parsed.chapters.enumerated() {
            toc.append(["titleJp": c.title, "titleZh": c.title, "chapterId": String(i)])
        }
        meta["toc"] = toc
        meta["_key"] = key

        for (i, c) in parsed.chapters.enumerated() {
            var ch: [String: Any] = [:]
            ch["titleJp"] = c.title
            ch["titleZh"] = c.title
            ch["novelTitleJp"] = parsed.title
            ch["novelTitleZh"] = parsed.title
            ch["paragraphs"] = c.paragraphs
            if !originalOnly {
                ch["sakuraParagraphs"] = c.paragraphs
                ch["gptParagraphs"] = c.paragraphs
                ch["youdaoParagraphs"] = c.paragraphs
                ch["baiduParagraphs"] = c.paragraphs
            }
            Store.shared.saveChapter(key, i, jsonEncode(ch))
        }
        Store.shared.saveMeta(key, meta)
        return Store.shared.metaJson(key)
    }

    func importLocal(filename: String?, data: Data) throws -> [String: Any] {
        if data.isEmpty { throw ApiException(status: 0, message: "文件为空") }
        let rawName = (filename ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let name = rawName.isEmpty ? "本地书籍" : rawName
        let lower = name.lowercased()
        let title = name.replacingOccurrences(of: "\\.(epub|txt|srt)$", with: "", options: [.regularExpression, .caseInsensitive])
        var parsed: WenkuParsedBook
        if lower.hasSuffix(".epub") {
            parsed = try parseEpub(data)
        } else if lower.hasSuffix(".srt") {
            parsed = parseSrt(decodeText(data))
        } else {
            parsed = parseTxtBook(decodeText(data), fallbackTitle: title)
        }
        if parsed.chapters.isEmpty { throw ApiException(status: 0, message: "没有找到可读内容") }
        if parsed.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { parsed.title = title }
        let key = Store.shared.key("local", sha256Hex(name + "|\(data.count)|\(nowMs())"))
        var meta: [String: Any] = [:]
        meta["providerId"] = "local"
        meta["novelId"] = key
        meta["source"] = "local"
        meta["local"] = true
        meta["parserVersion"] = 5
        meta["titleJp"] = parsed.title
        meta["titleZh"] = parsed.title
        meta["author"] = parsed.author
        meta["total"] = parsed.chapters.count
        meta["downloadable"] = parsed.chapters.count
        meta["createdAt"] = nowMs()
        var toc: [[String: Any]] = []
        for (i, c) in parsed.chapters.enumerated() {
            toc.append(["titleJp": c.title, "titleZh": c.title, "chapterId": String(i)])
        }
        meta["toc"] = toc
        meta["_key"] = key
        for (i, c) in parsed.chapters.enumerated() {
            var ch: [String: Any] = [:]
            ch["titleJp"] = c.title
            ch["titleZh"] = c.title
            ch["novelTitleJp"] = parsed.title
            ch["novelTitleZh"] = parsed.title
            ch["paragraphs"] = c.paragraphs
            ch["sakuraParagraphs"] = c.paragraphs
            ch["gptParagraphs"] = c.paragraphs
            ch["youdaoParagraphs"] = c.paragraphs
            ch["baiduParagraphs"] = c.paragraphs
            Store.shared.saveChapter(key, i, jsonEncode(ch))
        }
        Store.shared.saveMeta(key, meta)
        return jsonObject(Store.shared.metaJson(key)) ?? meta
    }

    // MARK: - Wenku helpers

    private func normalizeTranslator(_ translator: String?) -> String {
        if let t = translator?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), translators.contains(t) {
            return t
        }
        return "sakura"
    }

    private func translatedUrl(novelId: String, volumeId: String, translator: String, mode: String) -> String {
        let enc = ApiClient.shared.urlEncode
        return "wenku/" + enc(novelId) + "/file/" + enc(volumeId)
            + "?mode=" + mode + "&translationsMode=priority&filename=wenku.epub&translations=" + enc(translator)
    }

    private func parseVolume(volumeId: String, data: Data) throws -> WenkuParsedBook {
        if volumeId.lowercased().hasSuffix(".txt") {
            return parseTxt(String(data: data, encoding: .utf8) ?? "", volumeId: volumeId)
        }
        if data.count < 4 || data[0] != 0x50 || data[1] != 0x4B {
            throw ApiException(status: 0, message: "文库文件不是有效的 EPUB")
        }
        return try parseEpub(data)
    }

    private func translatorOrder(novelId: String, volumeId: String, requested: String) -> [String] {
        var counts: [String: Int]?
        if let raw = try? ApiClient.shared.get("wenku/" + ApiClient.shared.urlEncode(novelId)),
           raw.trimmingCharacters(in: .whitespacesAndNewlines).hasPrefix("{"),
           let novel = jsonObject(raw), let vols = novel.optArray("volumeJp") {
            for v in vols {
                guard let vd = v as? [String: Any], vd.optString("volumeId") == volumeId else { continue }
                var c: [String: Int] = [:]
                for t in translators { c[t] = vd.optInt(t) }
                counts = c
                break
            }
        }
        var order: [String] = []
        if let c = counts, (c[requested] ?? 0) <= 0 {
            var positive = translators.filter { $0 != requested && (c[$0] ?? 0) > 0 }
            positive.sort { (c[$0] ?? 0) > (c[$1] ?? 0) }
            order.append(contentsOf: positive)
            order.append(requested)
        } else {
            order.append(requested)
            let rest = translators.filter { $0 != requested }
            if let c = counts {
                var sorted = rest
                sorted.sort { (c[$0] ?? 0) > (c[$1] ?? 0) }
                order.append(contentsOf: sorted)
            } else {
                order.append(contentsOf: rest)
            }
        }
        return order
    }

    private func containsKana(_ s: String) -> Bool {
        for scalar in s.unicodeScalars {
            if scalar.value >= 0x3040 && scalar.value <= 0x30FF { return true }
        }
        return false
    }

    private func looksUntranslated(_ parsed: WenkuParsedBook) -> Bool {
        var total = 0
        var kana = 0
        for c in parsed.chapters {
            for p in c.paragraphs {
                if p.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
                total += 1
                if containsKana(p) { kana += 1 }
            }
        }
        return total > 0 && kana * 2 >= total
    }

    private func sha256Hex(_ input: String) -> String {
        let digest = SHA256.hash(data: Data(input.utf8))
        let hex = Data(digest).map { String(format: "%02x", $0) }.joined()
        return String(hex.prefix(24))
    }

    // MARK: - Plain text formats

    private func decodeText(_ data: Data) -> String {
        if let utf8 = String(data: data, encoding: .utf8), !utf8.contains("\u{FFFD}") {
            return utf8.replacingOccurrences(of: "\u{FEFF}", with: "")
        }
        let cfEnc = CFStringEncodings.GB_18030_2000
        let nsEnc = CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(cfEnc.rawValue))
        let enc = String.Encoding(rawValue: nsEnc)
        if let gb = String(data: data, encoding: enc) {
            return gb.replacingOccurrences(of: "\u{FEFF}", with: "")
        }
        return String(data: data, encoding: .utf8) ?? ""
    }

    private func parseTxtBook(_ text: String, fallbackTitle: String) -> WenkuParsedBook {
        var p = WenkuParsedBook()
        p.title = fallbackTitle
        let headingPattern = "^\\s*(第[零一二三四五六七八九十百千万0-9]+[章卷回节话]|Chapter\\s+\\d+|CHAPTER\\s+\\d+)\\s*.*$"
        let headingRX = try? NSRegularExpression(pattern: headingPattern, options: [.caseInsensitive])
        var current: WenkuChapter?
        for rawLine in text.components(separatedBy: .newlines) {
            let t = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if t.isEmpty { continue }
            let ns = t as NSString
            let isHeading = headingRX?.firstMatch(in: t, options: [], range: NSRange(location: 0, length: ns.length)) != nil
            if isHeading && t.count <= 90 {
                if let c = current, !c.paragraphs.isEmpty { p.chapters.append(c) }
                current = WenkuChapter(title: t, paragraphs: [])
            } else {
                if current == nil {
                    current = WenkuChapter(title: p.title, paragraphs: [])
                }
                current!.paragraphs.append(t)
            }
        }
        if let c = current, !c.paragraphs.isEmpty { p.chapters.append(c) }
        return p
    }

    private func parseSrt(_ text: String) -> WenkuParsedBook {
        var p = WenkuParsedBook()
        var paras: [String] = []
        let timeRX = try? NSRegularExpression(pattern: "\\d{1,2}:\\d{2}:\\d{2}[,.]\\d{3}\\s*-->", options: [])
        let numRX = try? NSRegularExpression(pattern: "^\\d+$", options: [])
        var block = ""
        func flush() {
            let t = block.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { paras.append(t) }
            block = ""
        }
        for rawLine in text.components(separatedBy: .newlines) {
            let t = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if t.isEmpty { flush(); continue }
            let ns = t as NSString
            let range = NSRange(location: 0, length: ns.length)
            if numRX?.firstMatch(in: t, options: [], range: range) != nil { continue }
            if timeRX?.firstMatch(in: t, options: [], range: range) != nil { continue }
            if !block.isEmpty { block += " " }
            block += t
        }
        flush()
        if !paras.isEmpty {
            p.chapters.append(WenkuChapter(title: "字幕文本", paragraphs: paras))
        }
        return p
    }

    private func parseTxt(_ text: String, volumeId: String) -> WenkuParsedBook {
        var p = WenkuParsedBook()
        p.title = volumeId.replacingOccurrences(of: "\\.txt$", with: "", options: [.regularExpression, .caseInsensitive])
        var paras: [String] = []
        for rawLine in text.components(separatedBy: .newlines) {
            let t = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { paras.append(t) }
        }
        if !paras.isEmpty {
            p.chapters.append(WenkuChapter(title: p.title, paragraphs: paras))
        }
        return p
    }

    // MARK: - EPUB

    private struct ManifestItem {
        var href: String
        var mediaType: String
        var properties: String
    }

    private final class OpfXMLParser: NSObject, XMLParserDelegate {
        var titles: [String] = []
        var creators: [String] = []
        var items: [String: ManifestItem] = [:]
        var spine: [String] = []
        private var buffer = ""
        private var inTitle = false
        private var inCreator = false

        func run(_ data: Data) -> OpfXMLParser {
            let parser = XMLParser(data: data)
            parser.delegate = self
            parser.shouldProcessNamespaces = false
            parser.shouldResolveExternalEntities = false
            _ = parser.parse()
            return self
        }

        private func local(_ name: String) -> String {
            return name.split(separator: ":").last.map(String.init) ?? name
        }

        func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                    qualifiedName qName: String?, attributes attributeDict: [String: String] = [:]) {
            let name = local(elementName)
            if name == "title" {
                inTitle = true
                buffer = ""
            } else if name == "creator" {
                inCreator = true
                buffer = ""
            } else if name == "item" {
                if let id = attributeDict["id"], let href = attributeDict["href"] {
                    items[id] = ManifestItem(href: href, mediaType: attributeDict["media-type"] ?? "",
                                             properties: attributeDict["properties"] ?? "")
                }
            } else if name == "itemref" {
                if let idref = attributeDict["idref"] {
                    if (attributeDict["linear"] ?? "").lowercased() != "no" {
                        spine.append(idref)
                    }
                }
            }
        }

        func parser(_ parser: XMLParser, foundCharacters string: String) {
            if inTitle || inCreator { buffer += string }
        }

        func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?, qualifiedName qName: String?) {
            let name = local(elementName)
            if name == "title" && inTitle {
                titles.append(buffer)
                inTitle = false
                buffer = ""
            } else if name == "creator" && inCreator {
                creators.append(buffer)
                inCreator = false
                buffer = ""
            }
        }
    }

    private func parseEpub(_ data: Data) throws -> WenkuParsedBook {
        let zip = try ZipArchive(data)
        var entries: [String: Data] = [:]
        var total = 0
        for e in zip.entries {
            if e.name.hasSuffix("/") { continue }
            guard let d = zip.extract(e) else { continue }
            total += d.count
            if total > 64 * 1024 * 1024 {
                throw ApiException(status: 0, message: "EPUB 过大")
            }
            entries[e.name] = d
        }

        guard let containerData = entries["META-INF/container.xml"],
              let container = String(data: containerData, encoding: .utf8) else {
            throw ApiException(status: 0, message: "EPUB 缺少 container.xml")
        }
        guard let opfPath = firstCapture("<rootfile\\b[^>]*full-path\\s*=\\s*[\"']([^\"']+)[\"']", in: container),
              !opfPath.isEmpty else {
            throw ApiException(status: 0, message: "EPUB 缺少 OPF")
        }
        guard let opfData = entries[opfPath] else {
            throw ApiException(status: 0, message: "EPUB 缺少 OPF 文件")
        }
        let opf = OpfXMLParser().run(opfData)

        var parsed = WenkuParsedBook()
        if let t = opf.titles.first {
            parsed.title = t.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        var authors: [String] = []
        for c in opf.creators {
            let name = c.trimmingCharacters(in: .whitespacesAndNewlines)
            if !name.isEmpty { authors.append(name) }
        }
        parsed.author = authors.joined(separator: " / ")

        let manifest = opf.items
        let baseDir = dirOf(opfPath)
        var navTitles: [String: String] = [:]

        for it in manifest.values {
            if !it.properties.contains("nav") || it.href.isEmpty { continue }
            guard let navData = entries[normalize(baseDir, it.href)],
                  let nav = String(data: navData, encoding: .utf8) else { continue }
            let rx = try? NSRegularExpression(pattern: "<a\\b[^>]*\\bhref\\s*=\\s*[\"']([^\"']+)[\"'][^>]*>(.*?)</a>",
                                              options: [.caseInsensitive, .dotMatchesLineSeparators])
            let ns = nav as NSString
            for m in rx?.matches(in: nav, options: [], range: NSRange(location: 0, length: ns.length)) ?? [] {
                if m.numberOfRanges < 3 { continue }
                let href = ns.substring(with: m.range(at: 1))
                let label = stripTags(ns.substring(with: m.range(at: 2)))
                let target = normalize(baseDir, href)
                if !target.isEmpty && !label.isEmpty { navTitles[target] = label }
            }
        }

        for it in manifest.values {
            let mt = it.mediaType.lowercased()
            if !mt.contains("dtbncx") && !it.href.lowercased().hasSuffix(".ncx") { continue }
            guard let ncxData = entries[normalize(baseDir, it.href)],
                  let ncx = String(data: ncxData, encoding: .utf8) else { continue }
            let pointRX = try? NSRegularExpression(pattern: "<navPoint\\b.*?</navPoint>",
                                                   options: [.caseInsensitive, .dotMatchesLineSeparators])
            let ns = ncx as NSString
            for m in pointRX?.matches(in: ncx, options: [], range: NSRange(location: 0, length: ns.length)) ?? [] {
                let block = ns.substring(with: m.range)
                guard let src = firstCapture("<content\\b[^>]*\\bsrc\\s*=\\s*[\"']([^\"']+)[\"']", in: block),
                      let labelRaw = firstCapture("<text\\b[^>]*>(.*?)</text>", in: block) else { continue }
                let label = cleanText(decodeEntities(labelRaw))
                let target = normalize(dirOf(normalize(baseDir, it.href)), src)
                if !target.isEmpty && !label.isEmpty && navTitles[target] == nil {
                    navTitles[target] = label
                }
            }
        }

        var imageCache: [String: String] = [:]
        var chapterIndex = 0
        for idref in opf.spine {
            guard let item = manifest[idref] else { continue }
            let mt = item.mediaType.lowercased()
            if !(mt.contains("xhtml") || mt.contains("html")) { continue }
            let path = normalize(baseDir, item.href)
            let lower = path.lowercased()
            if lower.contains("cover") || lower.contains("colophon") || lower.contains("titlepage")
                || lower.contains("caution") || lower.contains("navigation")
                || lower.contains("/nav") || lower.contains("toc") { continue }
            guard let bytes = entries[path], let html = String(data: bytes, encoding: .utf8) else { continue }
            let hasNav = navTitles[path] != nil
            var title = navTitles[path] ?? ""
            if title.isEmpty { title = extractTitle(html) }
            var imagePaths: [String] = []
            let withImages = replaceImages(html, xhtmlPath: path, entries: entries, imagePaths: &imagePaths)
            let paras = extractParagraphs(withImages, title: title, entries: entries, imagePaths: imagePaths, imageCache: &imageCache)
            if paras.isEmpty { continue }
            let joined = paras.joined(separator: " ")
            if isFrontMatter(paras, joined, parsed.title) { continue }
            if !navTitles.isEmpty && !hasNav && !parsed.chapters.isEmpty {
                parsed.chapters[parsed.chapters.count - 1].paragraphs.append(contentsOf: paras)
                continue
            }
            if title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                || title.range(of: "^[a-z0-9_-]{1,12}$", options: [.regularExpression, .caseInsensitive]) != nil {
                title = "第 \(chapterIndex + 1) 章"
            }
            parsed.chapters.append(WenkuChapter(title: cleanText(title), paragraphs: paras))
            chapterIndex += 1
        }
        mergeImageOnly(&parsed)
        return parsed
    }

    private func dirOf(_ path: String) -> String {
        guard let i = path.lastIndex(of: "/") else { return "" }
        return String(path[path.startIndex...i])
    }

    private func normalize(_ base: String, _ href: String) -> String {
        var clean = href
        if let h = clean.firstIndex(of: "#") { clean = String(clean[..<h]) }
        clean = clean.removingPercentEncoding ?? clean
        let full = clean.hasPrefix("/") ? String(clean.dropFirst()) : base + clean
        var parts: [String] = []
        for p in full.split(separator: "/", omittingEmptySubsequences: false) {
            let s = String(p)
            if s.isEmpty || s == "." { continue }
            if s == ".." {
                if !parts.isEmpty { parts.removeLast() }
                continue
            }
            parts.append(s)
        }
        return parts.joined(separator: "/")
    }

    private func extractTitle(_ html: String) -> String {
        if let raw = firstCapture("<h[1-3][^>]*>(.*?)</h[1-3]>", in: html) {
            let t = stripTags(raw)
            if !t.isEmpty { return t }
        }
        if let raw = firstCapture("<title[^>]*>(.*?)</title>", in: html) {
            return stripTags(raw)
        }
        return ""
    }

    private func replaceImages(_ html: String, xhtmlPath: String, entries: [String: Data], imagePaths: inout [String]) -> String {
        var paths: [String] = []
        let result = regexReplaceMatching("<(?:img|image)\\b[^>]*?\\b(?:src|xlink:href|href)\\s*=\\s*([\"'])(.*?)\\1[^>]*>",
                                          in: html) { m, ns in
            if m.numberOfRanges < 3 { return " " }
            let src = ns.substring(with: m.range(at: 2))
            let resolved = self.normalize(self.dirOf(xhtmlPath), src)
            if let img = entries[resolved], img.count <= 8 * 1024 * 1024, self.imageMime(resolved) != nil {
                paths.append(resolved)
                return "\n[[NIMG:\(paths.count - 1)]]\n"
            }
            return " "
        }
        imagePaths = paths
        return result
    }

    private func imageMime(_ path: String) -> String? {
        let p = path.lowercased()
        if p.hasSuffix(".jpg") || p.hasSuffix(".jpeg") { return "image/jpeg" }
        if p.hasSuffix(".png") { return "image/png" }
        if p.hasSuffix(".gif") { return "image/gif" }
        if p.hasSuffix(".webp") { return "image/webp" }
        return nil
    }

    private func imageData(_ path: String, entries: [String: Data], cache: inout [String: String]) -> String? {
        if let cached = cache[path] { return cached }
        guard let bytes = entries[path], let mime = imageMime(path), bytes.count <= 8 * 1024 * 1024 else { return nil }
        let uri = jsonDataURI(mime: mime, data: bytes)
        cache[path] = uri
        return uri
    }

    private func extractParagraphs(_ html: String, title: String, entries: [String: Data],
                                   imagePaths: [String], imageCache: inout [String: String]) -> [String] {
        var s = html
        s = regexReplace("<head\\b[^>]*>.*?</head>", in: s, with: " ")
        s = regexReplace("<script\\b[^>]*>.*?</script>", in: s, with: " ")
        s = regexReplace("<style\\b[^>]*>.*?</style>", in: s, with: " ")
        s = regexReplace("<nav\\b[^>]*>.*?</nav>", in: s, with: " ")
        s = regexReplace("<svg\\b[^>]*>.*?</svg>", in: s, with: " ")
        s = regexReplace("<br\\s*/?>", in: s, with: "\n")
        s = regexReplace("</(?:p|div|h[1-6]|li|section|article|blockquote|tr|td)>", in: s, with: "\n")
        s = flattenRuby(s)
        s = regexReplace("<[^>]+>", in: s, with: " ")
        let plain = decodeEntities(s)
        var out: [String] = []
        let cleanTitle = cleanText(title)
        for line in plain.components(separatedBy: .newlines) {
            let t = cleanText(line)
            if t.isEmpty { continue }
            if t.hasPrefix("[[NIMG:") && t.hasSuffix("]]") {
                let inner = String(t.dropFirst(7).dropLast(2))
                if let idx = Int(inner), idx >= 0, idx < imagePaths.count,
                   let data = imageData(imagePaths[idx], entries: entries, cache: &imageCache) {
                    out.append("![插图](\(data))")
                }
                continue
            }
            if !cleanTitle.isEmpty && t == cleanTitle && out.isEmpty { continue }
            out.append(t)
        }
        return out
    }

    private func flattenRuby(_ input: String) -> String {
        var s = regexReplace("<rp\\b[^>]*>.*?</rp>", in: input, with: "")
        s = regexReplaceMatching("<rt\\b[^>]*>(.*?)</rt>", in: s) { m, ns in
            if m.numberOfRanges < 2 { return "" }
            let inner = ns.substring(with: m.range(at: 1))
            let reading = regexReplace("<[^>]+>", in: inner, with: " ").trimmingCharacters(in: .whitespacesAndNewlines)
            return reading.isEmpty ? "" : "（" + reading + "）"
        }
        s = regexReplace("</?(?:ruby|rb)\\b[^>]*>", in: s, with: "")
        return s
    }

    private func stripTags(_ input: String) -> String {
        let noRuby = flattenRuby(input)
        let noTags = regexReplace("<[^>]+>", in: noRuby, with: " ")
        return cleanText(decodeEntities(noTags))
    }

    private func decodeEntities(_ text: String) -> String {
        var s = text
        let pairs: [(String, String)] = [
            ("&nbsp;", " "), ("&#160;", " "), ("&amp;", "&"), ("&lt;", "<"), ("&gt;", ">"),
            ("&quot;", "\""), ("&#39;", "'"), ("&apos;", "'"), ("&mdash;", "—"), ("&ndash;", "–"),
            ("&hellip;", "…"), ("&ldquo;", "“"), ("&rdquo;", "”"), ("&lsquo;", "‘"), ("&rsquo;", "’")
        ]
        for (a, b) in pairs { s = s.replacingOccurrences(of: a, with: b) }
        s = regexReplaceMatching("&#(x?[0-9a-fA-F]+);", in: s, options: []) { m, ns in
            if m.numberOfRanges < 2 { return nil }
            let num = ns.substring(with: m.range(at: 1))
            let cp: UInt32?
            if num.hasPrefix("x") || num.hasPrefix("X") {
                cp = UInt32(num.dropFirst(), radix: 16)
            } else {
                cp = UInt32(num)
            }
            if let cp = cp, let scalar = UnicodeScalar(cp) { return String(scalar) }
            return ns.substring(with: m.range)
        }
        return s
    }

    private func cleanText(_ input: String) -> String {
        var out = ""
        out.reserveCapacity(input.count)
        var lastSpace = false
        for ch in input {
            if ch == "\u{00A0}" {
                if !lastSpace { out.append(" "); lastSpace = true }
                continue
            }
            if ch == "\t" || ch == "\u{000B}" || ch == "\u{000C}" || ch == "\r" {
                if !lastSpace { out.append(" "); lastSpace = true }
                continue
            }
            if ch == " " {
                if lastSpace { continue }
                out.append(ch)
                lastSpace = true
                continue
            }
            out.append(ch)
            lastSpace = false
        }
        return out.trimmingCharacters(in: CharacterSet(charactersIn: " \t\r\n\u{3000}\u{00A0}"))
    }

    private func isFrontMatter(_ paras: [String], _ joined: String, _ bookTitle: String) -> Bool {
        if paras.isEmpty { return true }
        if paras.count > 12 { return false }
        let first = paras[0]
        if first == "作者" || first.hasPrefix("作者简介") { return true }
        if joined.contains("CONTENTS") || joined.contains("著作权") || joined.contains("版权") { return true }
        if joined.contains("封面") || joined.contains("刊头插画") { return true }
        if joined.contains("GA文库") || joined.contains("GA文庫") { return true }
        if joined.contains("粉丝信") { return true }
        if paras.count <= 3 && !bookTitle.isEmpty {
            let prefix = String(bookTitle.prefix(8))
            if !prefix.isEmpty && joined.contains(prefix) { return true }
        }
        if paras.count <= 3 && joined.count < 120
            && !first.hasPrefix("　") && !first.hasPrefix("「") && !first.hasPrefix("『") {
            return true
        }
        return false
    }

    private func mergeImageOnly(_ parsed: inout WenkuParsedBook) {
        var merged: [WenkuChapter] = []
        var pending: [String] = []
        for c in parsed.chapters {
            var onlyImages = !c.paragraphs.isEmpty
            for p in c.paragraphs {
                if !p.hasPrefix("![插图](") {
                    onlyImages = false
                    break
                }
            }
            if onlyImages {
                pending.append(contentsOf: c.paragraphs)
                continue
            }
            var nc = c
            if !pending.isEmpty {
                nc.paragraphs.insert(contentsOf: pending, at: 0)
                pending.removeAll()
            }
            merged.append(nc)
        }
        if !pending.isEmpty && !merged.isEmpty {
            merged[merged.count - 1].paragraphs.append(contentsOf: pending)
        }
        parsed.chapters = merged
    }
}

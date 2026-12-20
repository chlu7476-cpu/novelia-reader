import Foundation

/// On-device library. Mirrors the Android Store layout exactly so the two apps keep the same
/// folder structure:
///   Application Support/novels/<key>/meta.json
///   Application Support/novels/<key>/state.json
///   Application Support/novels/<key>/c00001.json
final class Store {
    static let shared = Store()
    private let lock = NSRecursiveLock()
    private let fm = FileManager.default

    private init() {}

    func root() -> URL {
        let base = (try? fm.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let dir = base.appendingPathComponent("novels", isDirectory: true)
        if !fm.fileExists(atPath: dir.path) {
            try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
        }
        return dir
    }

    func key(_ provider: String?, _ novel: String?) -> String {
        let raw = (provider ?? "") + "__" + (novel ?? "")
        var out = ""
        for ch in raw.unicodeScalars {
            if out.count >= 110 { break }
            let v = ch.value
            if (v >= 97 && v <= 122) || (v >= 65 && v <= 90) || (v >= 48 && v <= 57) || v == 46 || v == 95 || v == 45 {
                out.unicodeScalars.append(ch)
            } else {
                out.append("_")
            }
        }
        return out.isEmpty ? "book" : out
    }

    func dir(_ key: String) -> URL {
        return root().appendingPathComponent(key, isDirectory: true)
    }

    private func metaFile(_ key: String) -> URL { return dir(key).appendingPathComponent("meta.json") }
    private func stateFile(_ key: String) -> URL { return dir(key).appendingPathComponent("state.json") }
    private func chapterFile(_ key: String, _ index: Int) -> URL {
        return dir(key).appendingPathComponent(String(format: "c%05d.json", index))
    }

    private func ensureDir(_ key: String) {
        let d = dir(key)
        if !fm.fileExists(atPath: d.path) {
            try? fm.createDirectory(at: d, withIntermediateDirectories: true)
        }
    }

    func saveMeta(_ key: String, _ meta: [String: Any]) {
        lock.lock(); defer { lock.unlock() }
        ensureDir(key)
        writeAtomic(metaFile(key), jsonEncode(meta))
    }

    func saveState(_ key: String, _ state: [String: Any]) {
        lock.lock(); defer { lock.unlock() }
        ensureDir(key)
        var copy = state
        copy["updatedAt"] = nowMs()
        writeAtomic(stateFile(key), jsonEncode(copy))
    }

    func readMeta(_ key: String) -> [String: Any]? {
        return readJson(metaFile(key))
    }

    func readState(_ key: String) -> [String: Any]? {
        return readJson(stateFile(key))
    }

    func hasMeta(_ key: String) -> Bool {
        return fm.fileExists(atPath: metaFile(key).path)
    }

    func saveChapter(_ key: String, _ index: Int, _ json: String) {
        lock.lock(); defer { lock.unlock() }
        ensureDir(key)
        writeAtomic(chapterFile(key, index), json)
    }

    func hasChapter(_ key: String, _ index: Int) -> Bool {
        return fm.fileExists(atPath: chapterFile(key, index).path)
    }

    func chapterSize(_ key: String, _ index: Int) -> Int64 {
        return fileSize(chapterFile(key, index))
    }

    func readChapter(_ key: String, _ index: Int) -> String {
        let f = chapterFile(key, index)
        if !fm.fileExists(atPath: f.path) { return "" }
        return readString(f) ?? ""
    }

    func metaJson(_ key: String) -> String {
        guard var meta = readMeta(key) else { return "" }
        if let state = readState(key) {
            let keys = ["status", "done", "bytes", "error", "limit", "downloadable", "target",
                        "rangeStart", "rangeEnd", "startedAt", "finishedAt"]
            for k in keys {
                if let v = state[k] { meta[k] = v }
            }
        }
        return jsonEncode(meta)
    }

    func listJson() -> String {
        var arr: [[String: Any]] = []
        let dirs = (try? fm.contentsOfDirectory(at: root(), includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? []
        for d in dirs {
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: d.path, isDirectory: &isDir), isDir.boolValue else { continue }
            guard let meta = readJson(d.appendingPathComponent("meta.json")) else { continue }
            if meta.optString("source") == "wenku" { continue }
            let state = readJson(d.appendingPathComponent("state.json"))
            var o: [String: Any] = [:]
            o["key"] = d.lastPathComponent
            o["providerId"] = meta.optString("providerId")
            o["novelId"] = meta.optString("novelId")
            o["titleZh"] = meta.optString("titleZh")
            o["titleJp"] = meta.optString("titleJp")
            o["author"] = meta.optString("author")
            o["type"] = meta.optString("type")
            o["total"] = meta.optInt("total")
            o["downloadable"] = meta.optInt("downloadable")
            o["createdAt"] = meta.optInt64("createdAt")
            if let st = state {
                o["status"] = st.optString("status", "paused")
                o["done"] = st.optInt("done")
                o["bytes"] = st.optInt64("bytes")
                o["error"] = st.optString("error")
                o["limit"] = st.optInt("limit")
                o["target"] = st.optInt("target")
                o["rangeStart"] = st.optInt("rangeStart")
                o["rangeEnd"] = st.optInt("rangeEnd")
                o["updatedAt"] = st.optInt64("updatedAt")
            } else {
                o["status"] = "paused"
                o["done"] = 0
                o["bytes"] = Int64(0)
                o["error"] = ""
                o["updatedAt"] = meta.optInt64("createdAt")
            }
            arr.append(o)
        }
        arr.sort { a, b in a.optInt64("updatedAt") > b.optInt64("updatedAt") }
        return jsonEncodeArray(arr)
    }

    func storage() -> String {
        let used = dirSize(root())
        let free = freeSpace()
        return jsonEncode(["bytes": used, "free": free])
    }

    func remove(_ key: String) {
        lock.lock(); defer { lock.unlock() }
        try? fm.removeItem(at: dir(key))
    }

    func clearAll() {
        lock.lock(); defer { lock.unlock() }
        for d in (try? fm.contentsOfDirectory(at: root(), includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? [] {
            try? fm.removeItem(at: d)
        }
    }

    func cacheDir(_ sub: String) -> URL {
        let base = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let d = base.appendingPathComponent(sub, isDirectory: true)
        if !fm.fileExists(atPath: d.path) {
            try? fm.createDirectory(at: d, withIntermediateDirectories: true)
        }
        return d
    }

    private func dirSize(_ url: URL) -> Int64 {
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: url.path, isDirectory: &isDir) else { return 0 }
        if !isDir.boolValue { return fileSize(url) }
        var total: Int64 = 0
        for c in (try? fm.contentsOfDirectory(at: url, includingPropertiesForKeys: nil, options: [])) ?? [] {
            total += dirSize(c)
        }
        return total
    }

    private func freeSpace() -> Int64 {
        let base = root()
        if let v = try? base.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]),
           let cap = v.volumeAvailableCapacityForImportantUsage {
            return Int64(cap)
        }
        if let attrs = try? fm.attributesOfFileSystem(forPath: base.path),
           let free = attrs[.systemFreeSize] as? NSNumber {
            return free.int64Value
        }
        return 0
    }

    private func fileSize(_ url: URL) -> Int64 {
        if let attrs = try? fm.attributesOfItem(atPath: url.path), let n = attrs[.size] as? NSNumber {
            return n.int64Value
        }
        return 0
    }

    private func readJson(_ url: URL) -> [String: Any]? {
        guard let s = readString(url) else { return nil }
        return jsonObject(s)
    }

    private func readString(_ url: URL) -> String? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func writeAtomic(_ url: URL, _ text: String) {
        guard let data = text.data(using: .utf8) else { return }
        do {
            try data.write(to: url, options: .atomic)
        } catch {
            // Fallback: write via temp file in the same directory.
            let tmp = url.deletingLastPathComponent().appendingPathComponent(url.lastPathComponent + ".tmp")
            do {
                try data.write(to: tmp, options: .atomic)
                try? fm.removeItem(at: url)
                try fm.moveItem(at: tmp, to: url)
            } catch {
                // give up quietly; caller surfaces failures via missing file
            }
        }
    }
}

import Foundation
import UserNotifications

/// iOS port of DownloadService.java. Jobs run one at a time on a serial queue with the same
/// worker pool, retry and state.json schema as Android. When iOS suspends the app in the
/// background the job is resumed automatically the next time the app becomes active.
final class DownloadManager {
    static let shared = DownloadManager()

    private let store = Store.shared
    private let lock = NSLock()
    private var paused = Set<String>()
    private var cancelled = Set<String>()
    private var active = Set<String>()
    private let jobQueue = DispatchQueue(label: "cc.novelia.download.jobs")

    private init() {}

    func start(provider: String, novelId: String, limit: Int, start: Int, end: Int) -> String {
        let key = store.key(provider, novelId)
        lock.lock()
        paused.remove(key)
        cancelled.remove(key)
        lock.unlock()
        jobQueue.async { [weak self] in
            self?.runJob(provider: provider, novelId: novelId, limit: limit, start: max(1, start), end: max(0, end))
        }
        return key
    }

    func pause(_ key: String) {
        lock.lock()
        paused.insert(key)
        lock.unlock()
        if var st = store.readState(key) {
            st["status"] = "paused"
            store.saveState(key, st)
        }
    }

    func cancel(_ key: String) {
        lock.lock()
        cancelled.insert(key)
        lock.unlock()
        store.remove(key)
    }

    func cancelAll() {
        lock.lock()
        for k in active { cancelled.insert(k) }
        lock.unlock()
        store.clearAll()
    }

    func resumeInterrupted() {
        guard let items = jsonArray(store.listJson()) else { return }
        for it in items {
            guard let d = it as? [String: Any] else { continue }
            if d.optString("status") != "downloading" { continue }
            let key = d.optString("key")
            lock.lock()
            let isActive = active.contains(key)
            lock.unlock()
            if isActive { continue }
            let provider = d.optString("providerId")
            let novel = d.optString("novelId")
            if provider.isEmpty || novel.isEmpty { continue }
            _ = start(provider: provider, novelId: novel, limit: d.optInt("limit"),
                      start: max(1, d.optInt("rangeStart", 1)), end: d.optInt("rangeEnd"))
        }
    }

    private func isStopped(_ key: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return paused.contains(key) || cancelled.contains(key)
    }

    private func isPaused(_ key: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return paused.contains(key)
    }

    private func isCancelled(_ key: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return cancelled.contains(key)
    }

    private func joinAuthors(_ authors: [Any]) -> String {
        var names: [String] = []
        for a in authors {
            if let d = a as? [String: Any] {
                let n = d.optString("name")
                if !n.isEmpty { names.append(n) }
            }
        }
        return names.joined(separator: " / ")
    }

    private func runJob(provider: String, novelId: String, limit: Int, start: Int, end: Int) {
        let key = store.key(provider, novelId)
        lock.lock()
        active.insert(key)
        lock.unlock()
        defer {
            lock.lock()
            active.remove(key)
            lock.unlock()
        }

        var title = ""
        var state: [String: Any] = [:]
        do {
            let existingMeta = store.readMeta(key)
            let createdAt = existingMeta.map { $0.optInt64("createdAt", nowMs()) } ?? nowMs()

            let detailText = try ApiClient.shared.get("novel/" + ApiClient.shared.urlEncode(provider) + "/" + ApiClient.shared.urlEncode(novelId))
            guard let detail = jsonObject(detailText) else {
                throw ApiException(status: 0, message: "作品数据格式异常")
            }
            let toc = detail.optArray("toc") ?? []
            let authors = detail.optArray("authors") ?? []

            var meta: [String: Any] = [:]
            meta["providerId"] = provider
            meta["novelId"] = novelId
            meta["titleJp"] = detail.optString("titleJp")
            meta["titleZh"] = detail.optString("titleZh")
            meta["type"] = detail.optString("type")
            meta["introductionJp"] = detail.optString("introductionJp")
            meta["introductionZh"] = detail.optString("introductionZh")
            meta["totalCharacters"] = detail.optInt("totalCharacters")
            meta["points"] = detail.optInt("points")
            meta["visited"] = detail.optInt("visited")
            meta["attentions"] = detail.optArray("attentions") ?? []
            meta["keywords"] = detail.optArray("keywords") ?? []
            meta["authors"] = authors
            meta["author"] = joinAuthors(authors)
            meta["total"] = toc.count
            meta["createdAt"] = createdAt
            meta["toc"] = toc
            var downloadable = 0
            for t in toc {
                if let o = t as? [String: Any], !o.optString("chapterId").isEmpty { downloadable += 1 }
            }
            meta["downloadable"] = downloadable
            store.saveMeta(key, meta)

            let count = toc.count
            let from = max(0, min(count - 1, start - 1))
            let to = end > 0 ? max(from, min(count - 1, end - 1)) : count - 1
            var candidates: [Int] = []
            if from <= to && count > 0 {
                for i in from...to {
                    guard let item = toc[i] as? [String: Any], !item.optString("chapterId").isEmpty else { continue }
                    if limit > 0 && candidates.count >= limit { break }
                    candidates.append(i)
                }
            }
            let target = candidates.count
            var done = 0
            var bytes: Int64 = 0
            var tasks: [Int] = []
            for idx in candidates {
                if store.hasChapter(key, idx) {
                    done += 1
                    bytes += store.chapterSize(key, idx)
                } else {
                    tasks.append(idx)
                }
            }
            title = detail.optString("titleZh")
            if title.isEmpty { title = detail.optString("titleJp") }

            state = [
                "status": "downloading",
                "done": min(done, target),
                "bytes": bytes,
                "limit": limit,
                "downloadable": downloadable,
                "target": target,
                "rangeStart": from + 1,
                "rangeEnd": to + 1,
                "error": "",
                "startedAt": nowMs()
            ]
            store.saveState(key, state)

            var aborted = false
            var lastErr = ""
            var pausedAtEnd = false

            if !tasks.isEmpty {
                let workers = max(1, min(tasks.count, ApiClient.shared.relayActive() ? 3 : 8))
                let syncLock = NSLock()
                var cursor = 0
                var doneCount = done
                var byteCount = bytes
                var consecutiveErrors = 0
                var abortFlag = false
                let group = DispatchGroup()

                for _ in 0..<workers {
                    group.enter()
                    DispatchQueue.global(qos: .utility).async { [weak self] in
                        guard let self = self else { group.leave(); return }
                        while true {
                            if self.isStopped(key) { break }
                            syncLock.lock()
                            if abortFlag {
                                syncLock.unlock()
                                break
                            }
                            let pos = cursor
                            cursor += 1
                            syncLock.unlock()
                            if pos >= tasks.count { break }

                            let idx = tasks[pos]
                            guard let item = toc[idx] as? [String: Any] else { continue }
                            let chapterId = item.optString("chapterId")
                            if chapterId.isEmpty { continue }

                            var body: String?
                            for attempt in 0..<3 {
                                if self.isStopped(key) { break }
                                do {
                                    body = try ApiClient.shared.get("novel/" + ApiClient.shared.urlEncode(provider) + "/" + ApiClient.shared.urlEncode(novelId) + "/chapter/" + ApiClient.shared.urlEncode(chapterId))
                                    break
                                } catch {
                                    syncLock.lock()
                                    lastErr = apiErrorMessage(error)
                                    syncLock.unlock()
                                    if self.isStopped(key) { break }
                                    Thread.sleep(forTimeInterval: 0.7 * Double(attempt + 1))
                                }
                            }
                            if self.isStopped(key) { break }
                            guard let bodyText = body else {
                                syncLock.lock()
                                consecutiveErrors += 1
                                if consecutiveErrors >= 5 { abortFlag = true }
                                syncLock.unlock()
                                continue
                            }
                            if jsonObject(bodyText) == nil {
                                syncLock.lock()
                                lastErr = "章节数据格式异常"
                                consecutiveErrors += 1
                                if consecutiveErrors >= 5 { abortFlag = true }
                                syncLock.unlock()
                                continue
                            }
                            syncLock.lock()
                            consecutiveErrors = 0
                            syncLock.unlock()
                            if self.isStopped(key) { break }
                            self.store.saveChapter(key, idx, bodyText)
                            let chapterBytes = Int64(bodyText.utf8.count)
                            syncLock.lock()
                            doneCount += 1
                            byteCount += chapterBytes
                            state["done"] = min(doneCount, target)
                            state["bytes"] = byteCount
                            self.store.saveState(key, state)
                            syncLock.unlock()
                        }
                        group.leave()
                    }
                }
                group.wait()
                pausedAtEnd = isPaused(key)
                aborted = abortFlag
                state["done"] = min(doneCount, target)
                state["bytes"] = byteCount
            }

            if isCancelled(key) { return }
            if isPaused(key) || pausedAtEnd {
                state["status"] = "paused"
                state["error"] = ""
                store.saveState(key, state)
                postNotification(title: title.isEmpty ? "Novelia 下载" : title,
                                 body: "已暂停 · \(state["done"] ?? 0) / \(target) 章")
            } else if aborted {
                state["status"] = "error"
                state["error"] = "批量下载失败：" + lastErr
                store.saveState(key, state)
                postNotification(title: "下载中断", body: lastErr.isEmpty ? "批量下载失败" : lastErr)
            } else {
                state["status"] = "done"
                state["error"] = ""
                state["finishedAt"] = nowMs()
                store.saveState(key, state)
                postNotification(title: title.isEmpty ? "Novelia 下载" : title,
                                 body: "已下载 \(state["done"] ?? 0) / \(target) 章")
            }
        } catch {
            if isCancelled(key) { return }
            var st = store.readState(key) ?? [:]
            st["status"] = "error"
            st["error"] = apiErrorMessage(error)
            store.saveState(key, st)
            postNotification(title: "下载失败", body: apiErrorMessage(error))
        }
    }

    private func postNotification(title: String, body: String) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            content.sound = nil
            let request = UNNotificationRequest(identifier: "novelia-download-\(UUID().uuidString)", content: content, trigger: nil)
            center.add(request, withCompletionHandler: nil)
        }
    }
}

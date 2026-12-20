import UIKit
import UniformTypeIdentifiers
import Network

/// Network reachability helper for Bridge.isWifi().
final class NetworkStatus {
    static let shared = NetworkStatus()
    private let monitor = NWPathMonitor()
    private let lock = NSLock()
    private var wifi = false

    private init() {
        monitor.pathUpdateHandler = { [weak self] path in
            let ok = path.status == .satisfied &&
                (path.usesInterfaceType(.wifi) || path.usesInterfaceType(.wiredEthernet))
            self?.lock.lock()
            self?.wifi = ok
            self?.lock.unlock()
        }
        monitor.start(queue: DispatchQueue(label: "cc.novelia.network"))
    }

    func isWifi() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return wifi
    }
}

/// The single bridge between the bundled web UI and native code. Mirrors every
/// @JavascriptInterface method of Android Bridge.java.
///
/// Transport:
///   - synchronous methods use WKUIDelegate's prompt hook (see ViewController)
///   - async methods use WKScriptMessageHandler("native") + window.NativeBridge.resolve(id, status, body)
final class Bridge {
    static let shared = Bridge()

    weak var viewController: ViewController?
    var nonce: String = ""

    private let stateLock = NSLock()
    private var trusted = false
    private let queue = DispatchQueue(label: "cc.novelia.bridge", qos: .userInitiated, attributes: .concurrent)
    private let defaults = UserDefaults.standard

    private let trustedMethods: Set<String> = [
        "api", "forum", "forumRequest", "forumRegister", "authRegister",
        "authLogin", "forumLogin", "importLocalBook", "exportBooks", "exportBook",
        "exportBase64", "exportBackup", "importBackup"
    ]

    private init() {}

    func setTrusted(_ value: Bool) {
        stateLock.lock()
        trusted = value
        stateLock.unlock()
    }

    private func isTrusted() -> Bool {
        stateLock.lock(); defer { stateLock.unlock() }
        return trusted
    }

    // MARK: - Sync bridge

    func handleSync(_ payload: [String: Any]) -> String {
        let method = payload["m"] as? String ?? ""
        let args = payload["a"] as? [Any] ?? []
        do {
            let value = try syncValue(method: method, args: args)
            var out: [String: Any] = ["ok": true]
            if let v = value {
                out["v"] = v
            } else {
                out["v"] = NSNull()
            }
            return jsonEncode(out)
        } catch {
            let out: [String: Any] = ["ok": false, "err": apiErrorMessage(error)]
            return jsonEncode(out)
        }
    }

    private func syncValue(method: String, args: [Any]) throws -> Any? {
        switch method {
        case "version":
            return Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? NOVELIA_APP_VERSION
        case "versionCode":
            return UpdateManager.shared.currentVersionCode()
        case "toast":
            let text = str(args, 0) ?? ""
            ui { [weak self] in self?.viewController?.showToast(text) }
            return nil
        case "copyText":
            let text = str(args, 0) ?? ""
            ui { [weak self] in self?.viewController?.copyToClipboard(text) }
            return nil
        case "share":
            let text = str(args, 0) ?? ""
            ui { [weak self] in self?.viewController?.shareText(text) }
            return nil
        case "openWeb":
            let url = str(args, 0)
            ui { [weak self] in self?.viewController?.openWebURL(url) }
            return nil
        case "openExternal":
            let url = str(args, 0)
            ui { [weak self] in self?.viewController?.openExternalURL(url.flatMap { URL(string: $0) }) }
            return nil
        case "setDark":
            let dark = boolArg(args, 0)
            ui { [weak self] in self?.viewController?.applyDark(dark) }
            return nil
        case "setBrightness":
            let value = doubleArg(args, 0)
            ui { [weak self] in self?.viewController?.setBrightness(value) }
            return nil
        case "keepScreenOn":
            let on = boolArg(args, 0)
            ui { [weak self] in self?.viewController?.setKeepScreenOn(on) }
            return nil
        case "setVolumePaging":
            let on = boolArg(args, 0)
            ui { [weak self] in self?.viewController?.setVolumePaging(on) }
            return nil
        case "speak":
            let text = str(args, 0)
            ui { [weak self] in self?.viewController?.speakText(text) }
            return nil
        case "stopSpeak":
            ui { [weak self] in self?.viewController?.stopSpeak() }
            return nil
        case "requestNotifications":
            ui { [weak self] in self?.viewController?.requestNotificationPermission() }
            return nil
        case "exit":
            ui { [weak self] in self?.viewController?.exitApp() }
            return nil
        case "proxyGet":
            return ApiClient.shared.proxyInfo()
        case "proxySet":
            ApiClient.shared.setProxy(str(args, 0), str(args, 1), str(args, 2))
            return "ok"
        case "relayGet":
            return ApiClient.shared.relayMode()
        case "relaySet":
            ApiClient.shared.setRelayMode(str(args, 0))
            return "ok"
        case "authInfo":
            return ApiClient.shared.authInfo()
        case "authLogout":
            ApiClient.shared.logout()
            return "ok"
        case "saveForumToken":
            defaults.set(str(args, 0) ?? "", forKey: "forum.token")
            return nil
        case "loadForumToken":
            return defaults.string(forKey: "forum.token") ?? ""
        case "privacyInfo":
            return Privacy.shared.info()
        case "privacySetPin":
            if Privacy.shared.setPin(str(args, 0)) { return "ok" }
            return "PIN 需要 4-8 位数字"
        case "privacyVerify":
            return Privacy.shared.verify(str(args, 0))
        case "privacyClear":
            if !Privacy.shared.verify(str(args, 0)) { return "PIN 不正确" }
            Privacy.shared.clear()
            return "ok"
        case "privacyHideRecents":
            Privacy.shared.setHideRecents(boolArg(args, 0))
            return "ok"
        case "isWifi":
            return NetworkStatus.shared.isWifi()
        case "localChapter":
            return Store.shared.readChapter(str(args, 0) ?? "", intArg(args, 1))
        case "meta":
            return Store.shared.metaJson(str(args, 0) ?? "")
        case "downloads":
            return Store.shared.listJson()
        case "storage":
            return Store.shared.storage()
        case "key":
            return Store.shared.key(str(args, 0), str(args, 1))
        case "download":
            if !isTrusted() { return "" }
            let provider = str(args, 0) ?? ""
            let novel = str(args, 1) ?? ""
            return DownloadManager.shared.start(provider: provider, novelId: novel,
                                               limit: intArg(args, 2), start: intArg(args, 3, 1), end: intArg(args, 4))
        case "pause":
            DownloadManager.shared.pause(str(args, 0) ?? "")
            return nil
        case "resume":
            let provider = str(args, 0) ?? ""
            let novel = str(args, 1) ?? ""
            _ = DownloadManager.shared.start(provider: provider, novelId: novel,
                                            limit: intArg(args, 2), start: intArg(args, 3, 1), end: intArg(args, 4))
            return Store.shared.key(provider, novel)
        case "remove":
            let key = str(args, 0) ?? ""
            DownloadManager.shared.cancel(key)
            Store.shared.remove(key)
            return nil
        case "clearAll":
            DownloadManager.shared.cancelAll()
            Store.shared.clearAll()
            return nil
        default:
            return nil
        }
    }

    // MARK: - Async bridge

    func handleMessage(_ payload: [String: Any]) {
        guard payload.optString("n") == nonce else { return }
        guard let method = payload["m"] as? String else { return }
        let args = payload["a"] as? [Any] ?? []
        guard let id = args.first as? String, !id.isEmpty else { return }
        let rest = Array(args.dropFirst())
        if trustedMethods.contains(method) && !isTrusted() {
            resolve(id, 403, "页面来源不可信")
            return
        }
        queue.async { [weak self] in
            self?.runAsync(id: id, method: method, args: rest)
        }
    }

    func resolve(_ id: String, _ status: Int, _ body: String) {
        let js = "window.NativeBridge&&window.NativeBridge.resolve(\(jsonQuote(id)),\(status),\(jsonQuote(body)));"
        DispatchQueue.main.async { [weak self] in
            self?.viewController?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func runAsync(id: String, method: String, args: [Any]) {
        switch method {
        case "api":
            let path = str(args, 0)
            guard let path = path else { resolve(id, 0, "参数错误"); return }
            if !(path.hasPrefix("novel") || path.hasPrefix("wenku")) {
                resolve(id, 0, "不允许的接口")
                return
            }
            do {
                let body = try ApiClient.shared.get(path)
                resolve(id, 200, body)
            } catch {
                fail(id, error)
            }

        case "testProxy":
            let result = ApiClient.shared.test()
            let ok = jsonObject(result)?.optBool("ok") ?? false
            resolve(id, ok ? 200 : 0, result)

        case "commentSend":
            let subjectKey = str(args, 0) ?? ""
            let contentRaw = str(args, 1) ?? ""
            let content = contentRaw.trimmingCharacters(in: .whitespacesAndNewlines)
            let rootId = intArg(args, 2)
            if !subjectKey.hasPrefix("web-") || content.isEmpty {
                resolve(id, 0, "评论内容不能为空")
                return
            }
            if contentRaw.utf16.count > 4000 {
                resolve(id, 0, "评论内容过长")
                return
            }
            do {
                var body: [String: Any] = ["content": content]
                if rootId > 0 { body["rootId"] = rootId }
                let encoded = (subjectKey.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? subjectKey)
                    .replacingOccurrences(of: "/", with: "%2F")
                let path = "https://forum.novelia.cc/api/v1/external/comment/novel/" + encoded
                let result = try ApiClient.shared.postJson(path, jsonEncode(body))
                resolve(id, 200, result)
            } catch {
                fail(id, error)
            }

        case "forum":
            guard let path = str(args, 0), path.hasPrefix("external/comment/novel/") else {
                resolve(id, 0, "不允许的接口")
                return
            }
            do {
                let body = try ApiClient.shared.get("https://forum.novelia.cc/api/v1/" + path)
                resolve(id, 200, body)
            } catch {
                fail(id, error)
            }

        case "forumRequest":
            do {
                let raw = try ForumClient.shared.request(method: str(args, 0), path: str(args, 1),
                                                         body: str(args, 2), token: str(args, 3))
                resolve(id, 200, raw)
            } catch {
                fail(id, error, fallback: "论坛请求失败")
            }

        case "requestTurnstile":
            let app = str(args, 0) ?? "f"
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                guard let vc = self.viewController else {
                    self.resolve(id, 0, "无法打开人机验证")
                    return
                }
                vc.presentTurnstile(app: app) { token in
                    if let token = token, !token.isEmpty {
                        self.resolve(id, 200, token)
                    } else {
                        self.resolve(id, 0, "已取消人机验证")
                    }
                }
            }

        case "forumOtp":
            do {
                let r = try ForumClient.shared.requestOtp(email: str(args, 0), turnstile: str(args, 1))
                resolve(id, 200, r)
            } catch {
                fail(id, error, fallback: "验证码发送失败")
            }

        case "forumRegister":
            do {
                let r = try ForumClient.shared.register(username: str(args, 0), password: str(args, 1),
                                                        email: str(args, 2), otp: str(args, 3))
                resolve(id, 200, r)
            } catch {
                fail(id, error, fallback: "注册失败")
            }

        case "authOtp":
            do {
                let r = try ApiClient.shared.requestOtp(email: str(args, 0), turnstile: str(args, 1))
                resolve(id, 200, r)
            } catch {
                fail(id, error, fallback: "验证码发送失败")
            }

        case "authRegister":
            do {
                let r = try ApiClient.shared.register(username: str(args, 0), password: str(args, 1),
                                                      email: str(args, 2), otp: str(args, 3))
                resolve(id, 200, r)
            } catch {
                fail(id, error, fallback: "注册失败")
            }

        case "forumLogin":
            do {
                let r = try ForumClient.shared.login(username: str(args, 0), password: str(args, 1))
                resolve(id, 200, r)
            } catch {
                fail(id, error, fallback: "论坛登录失败")
            }

        case "authLogin":
            do {
                let r = try ApiClient.shared.login(username: str(args, 0), password: str(args, 1))
                resolve(id, 200, r)
            } catch {
                fail(id, error, fallback: "登录失败")
            }

        case "wenkuPrepare":
            do {
                let meta = try WenkuEngine.shared.prepare(novelId: str(args, 0), volumeId: str(args, 1),
                                                          translator: str(args, 2))
                resolve(id, 200, meta)
            } catch {
                fail(id, error, fallback: "文库准备失败")
            }

        case "importLocalBook":
            var types: [UTType] = [.plainText, .data]
            if let epub = UTType(filenameExtension: "epub") { types.insert(epub, at: 0) }
            if let srt = UTType(filenameExtension: "srt") { types.insert(srt, at: 0) }
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                guard let vc = self.viewController else {
                    self.resolve(id, 0, "无法打开文件选择器")
                    return
                }
                vc.presentDocumentPicker(types: types, allowMultiple: true) { urls in
                    if urls.isEmpty {
                        self.resolve(id, 0, "已取消")
                        return
                    }
                    self.queue.async {
                        var metas: [Any] = []
                        var lastErr = ""
                        for url in urls {
                            do {
                                let data = try Data(contentsOf: url)
                                if data.count > 64 * 1024 * 1024 {
                                    throw ApiException(status: 0, message: "文件不能超过 64 MB")
                                }
                                let meta = try WenkuEngine.shared.importLocal(filename: url.lastPathComponent, data: data)
                                metas.append(meta)
                            } catch {
                                lastErr = apiErrorMessage(error)
                            }
                        }
                        if metas.isEmpty {
                            self.resolve(id, 0, lastErr.isEmpty ? "导入失败" : lastErr)
                        } else {
                            self.resolve(id, 200, jsonEncodeArray(metas))
                        }
                    }
                }
            }

        case "exportBooks":
            let itemsJson = str(args, 0) ?? "[]"
            let format = str(args, 1) ?? "txt"
            do {
                let arr = jsonArray(itemsJson) ?? []
                BookExporter.shared.cleanup()
                var files: [URL] = []
                var failed = 0
                var firstErr = ""
                for raw in arr {
                    guard let o = raw as? [String: Any] else { continue }
                    do {
                        let url = try BookExporter.shared.buildFor(provider: o.optString("provider"),
                                                                   novel: o.optString("novel"),
                                                                   explicitKey: o.optString("key"),
                                                                   format: format,
                                                                   engine: o.optString("engine"))
                        files.append(url)
                    } catch {
                        failed += 1
                        if firstErr.isEmpty { firstErr = apiErrorMessage(error) }
                    }
                }
                if files.isEmpty {
                    resolve(id, 0, firstErr.isEmpty ? "所选书籍还没有下载章节" : firstErr)
                    return
                }
                DispatchQueue.main.async { [weak self] in
                    guard let self = self else { return }
                    guard let vc = self.viewController else {
                        self.resolve(id, 0, "无法打开分享面板")
                        return
                    }
                    vc.presentShare(urls: files) { completed in
                        if completed {
                            var msg = "saved:\(files.count)"
                            if failed > 0 { msg += ",failed:\(failed)" }
                            self.resolve(id, 200, msg)
                        } else {
                            self.resolve(id, 0, "已取消")
                        }
                    }
                }
            } catch {
                fail(id, error, fallback: "导出失败")
            }

        case "exportBook":
            do {
                let url = try BookExporter.shared.build(provider: str(args, 0), novel: str(args, 1), format: str(args, 2))
                DispatchQueue.main.async { [weak self] in
                    guard let self = self else { return }
                    guard let vc = self.viewController else {
                        self.resolve(id, 0, "无法打开分享面板")
                        return
                    }
                    vc.presentShare(urls: [url]) { completed in
                        self.resolve(id, completed ? 200 : 0, completed ? "saved" : "已取消")
                    }
                }
            } catch {
                fail(id, error, fallback: "导出失败")
            }

        case "exportBase64":
            let filename = safeFileName(str(args, 1) ?? "Novelia.txt", fallback: "Novelia.txt")
            let mime = str(args, 2) ?? "application/octet-stream"
            do {
                guard let base64 = str(args, 0), !base64.isEmpty else {
                    throw ApiException(status: 0, message: "导出内容为空")
                }
                guard let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else {
                    throw ApiException(status: 0, message: "导出数据格式错误")
                }
                let dir = Store.shared.cacheDir("exports")
                let file = dir.appendingPathComponent(filename)
                try data.write(to: file, options: .atomic)
                _ = mime
                DispatchQueue.main.async { [weak self] in
                    guard let self = self else { return }
                    guard let vc = self.viewController else {
                        self.resolve(id, 0, "无法打开分享面板")
                        return
                    }
                    vc.presentShare(urls: [file]) { completed in
                        self.resolve(id, completed ? 200 : 0, completed ? "saved" : "已取消")
                    }
                }
            } catch {
                fail(id, error, fallback: "导出失败")
            }

        case "exportBackup":
            guard let json = str(args, 0) else {
                resolve(id, 0, "备份内容为空")
                return
            }
            let rawName = str(args, 1) ?? ""
            let filename = safeFileName(rawName.isEmpty ? "Novelia-Backup.json" : rawName, fallback: "Novelia-Backup.json")
            do {
                let dir = Store.shared.cacheDir("exports")
                let file = dir.appendingPathComponent(filename)
                try Data(json.utf8).write(to: file, options: .atomic)
                DispatchQueue.main.async { [weak self] in
                    guard let self = self else { return }
                    guard let vc = self.viewController else {
                        self.resolve(id, 0, "无法打开分享面板")
                        return
                    }
                    vc.presentShare(urls: [file]) { completed in
                        self.resolve(id, completed ? 200 : 0, completed ? "saved" : "已取消")
                    }
                }
            } catch {
                fail(id, error, fallback: "导出失败")
            }

        case "importBackup":
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                guard let vc = self.viewController else {
                    self.resolve(id, 0, "无法打开文件选择器")
                    return
                }
                vc.presentDocumentPicker(types: [.json, .plainText, .data], allowMultiple: false) { urls in
                    guard let url = urls.first else {
                        self.resolve(id, 0, "已取消")
                        return
                    }
                    self.queue.async {
                        do {
                            let data = try Data(contentsOf: url)
                            if data.count > 8 * 1024 * 1024 {
                                throw ApiException(status: 0, message: "备份文件过大")
                            }
                            let text = String(data: data, encoding: .utf8) ?? ""
                            self.resolve(id, 200, text)
                        } catch {
                            self.fail(id, error, fallback: "读取失败")
                        }
                    }
                }
            }

        case "updateInfo":
            do {
                let r = try UpdateManager.shared.check()
                resolve(id, 200, r)
            } catch {
                fail(id, error, fallback: "检查更新失败")
            }

        case "installUpdate":
            do {
                let file = try UpdateManager.shared.downloadUpdate(url: str(args, 0) ?? "", sha: str(args, 1) ?? "")
                DispatchQueue.main.async { [weak self] in
                    guard let self = self else { return }
                    guard let vc = self.viewController else {
                        self.resolve(id, 0, "无法打开分享面板")
                        return
                    }
                    vc.presentShare(urls: [file]) { completed in
                        if completed {
                            self.resolve(id, 200, jsonEncode(["ok": true]))
                        } else {
                            self.resolve(id, 0, "已取消")
                        }
                    }
                }
            } catch {
                fail(id, error, fallback: "更新失败")
            }

        case "usageCount":
            do {
                let n = try Usage.count()
                resolve(id, 200, jsonEncode(["count": n]))
            } catch {
                fail(id, error, fallback: "暂时无法获取")
            }

        default:
            resolve(id, 0, "未知桥接方法：" + method)
        }
    }

    private func fail(_ id: String, _ error: Error, fallback: String = "请求失败") {
        if let ae = error as? ApiException {
            resolve(id, ae.status, ae.message.isEmpty ? fallback : ae.message)
            return
        }
        let m = apiErrorMessage(error)
        resolve(id, 0, m.isEmpty ? fallback : m)
    }

    // MARK: - Helpers

    private func ui(_ block: @escaping () -> Void) {
        if Thread.isMainThread {
            block()
        } else {
            DispatchQueue.main.async(execute: block)
        }
    }

    private func str(_ args: [Any], _ index: Int) -> String? {
        guard index >= 0, index < args.count else { return nil }
        let v = args[index]
        if v is NSNull { return nil }
        if let s = v as? String { return s }
        if let n = v as? NSNumber { return n.stringValue }
        return nil
    }

    private func intArg(_ args: [Any], _ index: Int, _ fallback: Int = 0) -> Int {
        guard index >= 0, index < args.count else { return fallback }
        let v = args[index]
        if let n = v as? NSNumber { return n.intValue }
        if let s = v as? String { return Int(s) ?? fallback }
        return fallback
    }

    private func boolArg(_ args: [Any], _ index: Int, _ fallback: Bool = false) -> Bool {
        guard index >= 0, index < args.count else { return fallback }
        let v = args[index]
        if let b = v as? Bool { return b }
        if let n = v as? NSNumber { return n.boolValue }
        if let s = v as? String {
            let l = s.lowercased()
            if l == "true" || l == "1" { return true }
            if l == "false" || l == "0" { return false }
        }
        return fallback
    }

    private func doubleArg(_ args: [Any], _ index: Int) -> Double {
        guard index >= 0, index < args.count else { return 0 }
        let v = args[index]
        if let n = v as? NSNumber { return n.doubleValue }
        if let s = v as? String { return Double(s) ?? 0 }
        return 0
    }
}

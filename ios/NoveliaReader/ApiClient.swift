import Foundation

struct ApiException: Error {
    let status: Int
    let message: String
}

func apiErrorMessage(_ error: Error) -> String {
    if let e = error as? ApiException { return e.message }
    let s = error.localizedDescription
    return s.isEmpty ? "请求失败" : s
}

/// Bridge of the Android ApiClient.java: public Novelia API, auth service, relay acceleration,
/// optional user proxy, JWT refresh via SSO cookies. All traffic goes through this one class.
final class ApiClient {
    static let shared = ApiClient()

    static let host = "books.fishhawk.top"
    static let apiBase = "https://books.fishhawk.top/api/"
    static let siteBase = "https://books.fishhawk.top/"
    static let fallbackHost = "n.novelia.cc"
    static let fallbackApiBase = "https://n.novelia.cc/api/"
    static let relayHost = "noveliarelay.dpdns.org"
    static let legacyRelayHost = "novelia-api.gainful-mantis.workers.dev"
    static let relayPrefix = "https://noveliarelay.dpdns.org/v1/relay?u="
    static let authBase = "https://auth.novelia.cc"

    private let defaults = UserDefaults.standard
    private let lock = NSRecursiveLock()
    private let UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 NoveliaReader/1.0"
    private let connectTimeout: TimeInterval = 15
    private let readTimeout: TimeInterval = 35
    private let maxBody = 12 * 1024 * 1024

    private var relayOnly = false
    private var activeBase = ApiClient.apiBase

    private init() {}

    // MARK: - Settings

    func relayActive() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return relayOnly
    }

    func resetRoute() {
        lock.lock(); defer { lock.unlock() }
        relayOnly = false
    }

    func relayMode() -> String {
        return defaults.string(forKey: "network.relay_mode") ?? "auto"
    }

    func setRelayMode(_ mode: String?) {
        defaults.set(mode ?? "auto", forKey: "network.relay_mode")
        resetRoute()
    }

    func proxyInfo() -> String {
        let mode = defaults.string(forKey: "network.proxy_mode") ?? "none"
        let host = defaults.string(forKey: "network.proxy_host") ?? ""
        let port = defaults.string(forKey: "network.proxy_port") ?? ""
        return jsonEncode(["mode": mode, "host": host, "port": port])
    }

    func setProxy(_ mode: String?, _ host: String?, _ port: String?) {
        defaults.set(mode ?? "none", forKey: "network.proxy_mode")
        defaults.set((host ?? "").trimmingCharacters(in: .whitespacesAndNewlines), forKey: "network.proxy_host")
        defaults.set((port ?? "").trimmingCharacters(in: .whitespacesAndNewlines), forKey: "network.proxy_port")
        resetRoute()
    }

    private func proxyDictionary() -> [AnyHashable: Any]? {
        let mode = defaults.string(forKey: "network.proxy_mode") ?? "none"
        if mode == "none" || mode.isEmpty { return nil }
        let host = (defaults.string(forKey: "network.proxy_host") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let portStr = (defaults.string(forKey: "network.proxy_port") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !host.isEmpty, let port = Int(portStr), port > 0, port <= 65535 else { return nil }
        if mode == "socks" {
            return ["SOCKSEnable": 1, "SOCKSProxy": host, "SOCKSPort": port]
        }
        return [
            "HTTPEnable": 1, "HTTPProxy": host, "HTTPPort": port,
            "HTTPSEnable": 1, "HTTPSProxy": host, "HTTPSPort": port
        ]
    }

    // MARK: - Relay helpers

    func looksJson(_ s: String?) -> Bool {
        guard let s = s else { return false }
        for ch in s {
            if ch == " " || ch == "\n" || ch == "\r" || ch == "\t" { continue }
            return ch == "{" || ch == "["
        }
        return false
    }

    private func urlEncodeQuery(_ s: String) -> String {
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
    }

    func urlEncode(_ s: String?) -> String {
        return urlEncodeQuery(s ?? "")
    }

    func relayTargetAllowed(_ url: URL?) -> Bool {
        guard let url = url, url.scheme?.lowercased() == "https", url.user == nil, url.password == nil else { return false }
        let host = url.host ?? ""
        let path = url.path
        if host == "books.fishhawk.top" || host == "n.novelia.cc" {
            return path.hasPrefix("/api/") || path.hasPrefix("/files-wenku/")
        }
        if host == "forum.novelia.cc" { return path.hasPrefix("/api/v1/") }
        if host == "auth.novelia.cc" { return path.hasPrefix("/api/v1/auth/") }
        return false
    }

    func workerRelayUrl(_ urlText: String) -> String? {
        guard let url = URL(string: urlText), relayTargetAllowed(url) else { return nil }
        return ApiClient.relayPrefix + urlEncodeQuery(urlText)
    }

    func isWorkerRelayUrl(_ urlText: String) -> Bool {
        guard let url = URL(string: urlText) else { return false }
        return url.host == ApiClient.relayHost && url.path == "/v1/relay"
    }

    func tokenFor(_ urlText: String) -> String {
        guard let url = URL(string: urlText) else { return "" }
        let host = url.host ?? ""
        if host == "books.fishhawk.top" || host == "n.novelia.cc" || host == "forum.novelia.cc" {
            return authToken()
        }
        if (host == ApiClient.relayHost || host == ApiClient.legacyRelayHost) && url.path == "/v1/relay" {
            return authToken()
        }
        return ""
    }

    private func isWorkerRelayActive() -> Bool {
        lock.lock(); defer { lock.unlock() }
        return relayOnly
    }

    private func setWorkerRelayActive(_ value: Bool) {
        lock.lock(); relayOnly = value; lock.unlock()
    }

    func relayCandidates(_ urlText: String) -> [String] {
        let mode = relayMode()
        guard let w = workerRelayUrl(urlText), mode != "off" else { return [urlText] }
        if mode == "on" { return [w, urlText] }
        if mode == "auto" && isWorkerRelayActive() { return [w, urlText] }
        return [urlText, w]
    }

    // MARK: - Low level HTTP

    private func mapError(_ error: Error) -> ApiException {
        if let e = error as? ApiException { return e }
        if let u = error as? URLError {
            switch u.code {
            case .timedOut:
                return ApiException(status: 0, message: "连接超时，请检查网络")
            case .serverCertificateHasBadDate, .serverCertificateUntrusted, .serverCertificateHasUnknownRoot,
                 .serverCertificateNotYetValid, .clientCertificateRejected, .clientCertificateRequired,
                 .secureConnectionFailed:
                return ApiException(status: 0, message: "TLS 握手失败，请检查网络")
            case .cannotFindHost, .dnsLookupFailed:
                return ApiException(status: 0, message: "无法解析域名")
            case .cannotConnectToHost:
                return ApiException(status: 0, message: "无法连接服务器，可能被网络屏蔽")
            default:
                break
            }
            let m = u.localizedDescription
            return ApiException(status: 0, message: m.isEmpty ? "请求失败" : m)
        }
        let m = error.localizedDescription
        return ApiException(status: 0, message: m.isEmpty ? "请求失败" : m)
    }

    private func send(_ request: URLRequest, timeout: TimeInterval, maxBytes: Int) throws -> (Int, Data, HTTPURLResponse?) {
        var req = request
        req.timeoutInterval = timeout
        let config = URLSessionConfiguration.ephemeral
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.urlCache = nil
        config.timeoutIntervalForRequest = timeout
        config.timeoutIntervalForResource = max(timeout, 120)
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        config.httpCookieStorage = nil
        if let px = proxyDictionary() { config.connectionProxyDictionary = px }

        let session = URLSession(configuration: config)
        let sem = DispatchSemaphore(value: 0)
        var resultData: Data?
        var resultResponse: URLResponse?
        var resultError: Error?
        let task = session.dataTask(with: req) { data, response, error in
            resultData = data
            resultResponse = response
            resultError = error
            sem.signal()
        }
        task.resume()
        let waited = sem.wait(timeout: .now() + timeout + 10)
        if waited == .timedOut {
            task.cancel()
            session.invalidateAndCancel()
            throw ApiException(status: 0, message: "连接超时，请检查网络")
        }
        session.finishTasksAndInvalidate()
        if let err = resultError { throw mapError(err) }
        guard let http = resultResponse as? HTTPURLResponse else {
            throw ApiException(status: 0, message: "请求失败")
        }
        let data = resultData ?? Data()
        if data.count > maxBytes { throw ApiException(status: 0, message: "响应过大") }
        return (http.statusCode, data, http)
    }

    private func persistResponseCookies(from http: HTTPURLResponse, url: URL) {
        var pairs: [String] = []
        for (k, v) in http.allHeaderFields {
            let key = (k as? String) ?? String(describing: k)
            if key.lowercased() != "set-cookie" { continue }
            let value = "\(v)"
            let cookies = HTTPCookie.cookies(withResponseHeaderFields: ["Set-Cookie": value], for: url)
            for c in cookies {
                if !c.name.isEmpty { pairs.append("\(c.name)=\(c.value)") }
            }
        }
        if !pairs.isEmpty {
            defaults.set(pairs.joined(separator: "; "), forKey: "auth.cookies")
        }
    }

    private func httpText(_ urlText: String, method: String, body: String?, token: String?,
                          origin: String?, cookie: String?, accept: String?, saveCookies: Bool,
                          readTimeout: TimeInterval) throws -> String {
        guard let url = URL(string: urlText) else {
            throw ApiException(status: 0, message: "地址无效")
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue(UA, forHTTPHeaderField: "User-Agent")
        req.setValue(accept ?? "application/json,text/plain,*/*", forHTTPHeaderField: "Accept")
        req.setValue("zh-CN,zh;q=0.9,ja;q=0.7", forHTTPHeaderField: "Accept-Language")
        if let token = token, !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let origin = origin, !origin.isEmpty {
            req.setValue(origin, forHTTPHeaderField: "Origin")
            req.setValue(origin + "/", forHTTPHeaderField: "Referer")
        }
        if let cookie = cookie, !cookie.isEmpty {
            req.setValue(cookie, forHTTPHeaderField: "Cookie")
        }
        if method == "POST" || method == "PUT" {
            let bytes = (body ?? "").data(using: .utf8) ?? Data()
            req.httpBody = bytes
            if !bytes.isEmpty { req.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        }
        let (code, data, http) = try send(req, timeout: readTimeout, maxBytes: maxBody)
        if saveCookies, let http = http { persistResponseCookies(from: http, url: url) }
        let text = String(data: data, encoding: .utf8) ?? ""
        if code < 200 || code >= 300 {
            var msg = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if msg.count > 300 { msg = String(msg.prefix(300)) }
            if msg.isEmpty { msg = "请求失败（\(code)）" }
            throw ApiException(status: code, message: msg)
        }
        return text
    }

    /// Used by ForumClient so it can send its own Origin/UA/Accept headers.
    func rawRequest(urlText: String, method: String, body: String?, token: String?, origin: String,
                    accept: String, userAgent: String, readTimeout: TimeInterval, saveCookies: Bool) throws -> String {
        guard let url = URL(string: urlText) else {
            throw ApiException(status: 0, message: "地址无效")
        }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
        req.setValue(accept, forHTTPHeaderField: "Accept")
        req.setValue(origin, forHTTPHeaderField: "Origin")
        req.setValue(origin + "/", forHTTPHeaderField: "Referer")
        if let token = token, !token.isEmpty {
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body = body, !body.isEmpty, method != "GET" {
            let bytes = body.data(using: .utf8) ?? Data()
            req.httpBody = bytes
            req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        }
        let (code, data, http) = try send(req, timeout: readTimeout, maxBytes: maxBody)
        if saveCookies, let http = http { persistResponseCookies(from: http, url: url) }
        let text = String(data: data, encoding: .utf8) ?? ""
        if code < 200 || code >= 300 {
            var msg = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if msg.count > 300 { msg = String(msg.prefix(300)) }
            throw ApiException(status: 0, message: msg.isEmpty ? "论坛请求失败（\(code)）" : msg)
        }
        if text.isEmpty && data.isEmpty {
            throw ApiException(status: 0, message: "论坛服务无响应")
        }
        return text
    }

    // MARK: - Auth

    private func jwtPayload(_ token: String) throws -> [String: Any] {
        let parts = token.split(separator: ".")
        guard parts.count >= 2 else { throw ApiException(status: 0, message: "无效令牌") }
        var b64 = String(parts[1]).replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64 += "=" }
        guard let data = Data(base64Encoded: b64),
              let obj = (try? JSONSerialization.jsonObject(with: data, options: [])) as? [String: Any] else {
            throw ApiException(status: 0, message: "无效令牌")
        }
        return obj
    }

    func authToken() -> String {
        lock.lock(); defer { lock.unlock() }
        var token = defaults.string(forKey: "auth.token") ?? ""
        var needRefresh = token.isEmpty
        if !needRefresh {
            if let payload = try? jwtPayload(token) {
                let exp = payload.optInt64("exp")
                if exp > 0 && exp * 1000 <= nowMs() + 60000 { needRefresh = true }
            } else {
                defaults.removeObject(forKey: "auth.token")
                defaults.removeObject(forKey: "auth.user")
                token = ""
                needRefresh = true
            }
        }
        if needRefresh {
            token = refreshSessionLocked()
            if token.isEmpty {
                defaults.removeObject(forKey: "auth.token")
                defaults.removeObject(forKey: "auth.user")
                defaults.removeObject(forKey: "auth.cookies")
                return ""
            }
        }
        return token
    }

    private func refreshSessionLocked() -> String {
        let cookies = defaults.string(forKey: "auth.cookies") ?? ""
        if cookies.isEmpty { return "" }
        let now = nowMs()
        let last = (defaults.object(forKey: "auth.lastRefresh") as? NSNumber)?.int64Value ?? 0
        if now - last < 60000 { return "" }
        defaults.set(now, forKey: "auth.lastRefresh")
        let url = ApiClient.authBase + "/api/v1/auth/refresh?app=n"
        for target in relayCandidates(url) {
            do {
                let body = try httpText(target, method: "POST", body: "", token: nil,
                                        origin: "https://books.fishhawk.top", cookie: cookies,
                                        accept: "application/json,text/plain,*/*", saveCookies: true,
                                        readTimeout: readTimeout)
                var token = body.trimmingCharacters(in: .whitespacesAndNewlines)
                if token.hasPrefix("\"") && token.hasSuffix("\"") && token.count > 2 {
                    token = String(token.dropFirst().dropLast())
                }
                if token.isEmpty { return "" }
                guard let info = try? jwtPayload(token) else {
                    defaults.removeObject(forKey: "auth.token")
                    defaults.removeObject(forKey: "auth.user")
                    return ""
                }
                let user = info.optString("sub", defaults.string(forKey: "auth.user") ?? "")
                defaults.set(token, forKey: "auth.token")
                defaults.set(user, forKey: "auth.user")
                defaults.set(nowMs(), forKey: "auth.savedAt")
                if isWorkerRelayUrl(target) { setWorkerRelayActive(true) }
                return token
            } catch {
                // try next route
            }
        }
        return ""
    }

    func authInfo() -> String {
        var o: [String: Any] = [:]
        let token = authToken()
        if token.isEmpty {
            return jsonEncode(["loggedIn": false, "user": "", "canR18": false, "ageDays": 0])
        }
        do {
            let p = try jwtPayload(token)
            let exp = p.optInt64("exp")
            let crat = p.optInt64("crat")
            let days: Int64 = crat > 0 ? max(0, (nowMs() / 1000 - crat) / 86400) : 0
            o["loggedIn"] = exp == 0 || exp * 1000 > nowMs()
            o["user"] = p.optString("sub")
            o["role"] = p.optString("role")
            o["exp"] = exp
            o["createdAt"] = crat
            o["ageDays"] = days
            o["canR18"] = days >= 30
        } catch {
            defaults.removeObject(forKey: "auth.token")
            defaults.removeObject(forKey: "auth.user")
            defaults.removeObject(forKey: "auth.cookies")
            o["loggedIn"] = false
            o["user"] = ""
            o["canR18"] = false
            o["ageDays"] = 0
            o["message"] = apiErrorMessage(error)
        }
        return jsonEncode(o)
    }

    func logout() {
        defaults.removeObject(forKey: "auth.token")
        defaults.removeObject(forKey: "auth.user")
        defaults.removeObject(forKey: "auth.cookies")
        defaults.removeObject(forKey: "auth.lastRefresh")
        defaults.removeObject(forKey: "auth.savedAt")
    }

    private func cleanToken(_ body: String) -> String {
        var token = body.trimmingCharacters(in: .whitespacesAndNewlines)
        if token.hasPrefix("\"") && token.hasSuffix("\"") && token.count > 2 {
            token = String(token.dropFirst().dropLast())
        }
        return token
    }

    func login(username: String?, password: String?) throws -> String {
        let user = (username ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !user.isEmpty, let password = password, !password.isEmpty else {
            throw ApiException(status: 0, message: "请填写用户名和密码")
        }
        let payload: [String: Any] = ["app": "n", "username": user, "password": password]
        let url = ApiClient.authBase + "/api/v1/auth/login"
        var last: Error = ApiException(status: 0, message: "登录失败")
        for target in relayCandidates(url) {
            do {
                let body = try httpText(target, method: "POST", body: jsonEncode(payload), token: nil,
                                        origin: "https://books.fishhawk.top", cookie: nil,
                                        accept: "application/json,text/plain,*/*", saveCookies: true,
                                        readTimeout: readTimeout)
                let token = cleanToken(body)
                if token.isEmpty { throw ApiException(status: 0, message: "登录服务没有返回令牌") }
                let info: [String: Any]
                do { info = try jwtPayload(token) }
                catch { throw ApiException(status: 0, message: "登录令牌格式异常") }
                let name = info.optString("sub", user)
                defaults.set(token, forKey: "auth.token")
                defaults.set(name, forKey: "auth.user")
                defaults.set(nowMs(), forKey: "auth.savedAt")
                if isWorkerRelayUrl(target) { setWorkerRelayActive(true) }
                guard let parsedResult = jsonObject(authInfo()) else {
                    throw ApiException(status: 0, message: "登录失败")
                }
                var result = parsedResult
                if !result.optBool("loggedIn") {
                    logout()
                    throw ApiException(status: 0, message: "登录令牌无效或已过期")
                }
                result["ok"] = true
                return jsonEncode(result)
            } catch {
                last = error
            }
        }
        throw last
    }

    func requestOtp(email: String?, turnstile: String?) throws -> String {
        guard let email = email, email.contains("@") else {
            throw ApiException(status: 0, message: "请填写有效邮箱")
        }
        guard let ts = turnstile, !ts.isEmpty, ts.count <= 2048 else {
            throw ApiException(status: 0, message: "请先完成人机验证")
        }
        let payload: [String: Any] = ["app": "n", "email": email.trimmingCharacters(in: .whitespacesAndNewlines),
                                      "type": "verify", "turnstileToken": ts]
        return try postAuth("https://auth.novelia.cc/api/v1/auth/otp/request", payload)
    }

    func register(username: String?, password: String?, email: String?, otp: String?) throws -> String {
        let user = (username ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard user.count >= 2 && user.count <= 16 else {
            throw ApiException(status: 0, message: "用户名应为 2–16 个字符")
        }
        guard let password = password, password.count >= 8 else {
            throw ApiException(status: 0, message: "密码至少 8 个字符")
        }
        guard let email = email, email.contains("@") else {
            throw ApiException(status: 0, message: "请填写有效邮箱")
        }
        let otpTrim = (otp ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard otpTrim.range(of: "^[0-9]{6}$", options: .regularExpression) != nil else {
            throw ApiException(status: 0, message: "验证码应为 6 位数字")
        }
        let payload: [String: Any] = ["app": "n", "username": user, "password": password,
                                      "email": email.trimmingCharacters(in: .whitespacesAndNewlines), "otp": otpTrim]
        let body = try postAuth("https://auth.novelia.cc/api/v1/auth/register", payload)
        let token = cleanToken(body)
        if token.isEmpty { throw ApiException(status: 0, message: "注册成功但没有返回登录令牌") }
        let info: [String: Any]
        do { info = try jwtPayload(token) }
        catch { throw ApiException(status: 0, message: "登录令牌格式异常") }
        let name = info.optString("sub", user)
        defaults.set(token, forKey: "auth.token")
        defaults.set(name, forKey: "auth.user")
        defaults.set(nowMs(), forKey: "auth.savedAt")
        guard let parsedResult = jsonObject(authInfo()) else {
            throw ApiException(status: 0, message: "注册失败")
        }
        var result = parsedResult
        if !result.optBool("loggedIn") {
            logout()
            throw ApiException(status: 0, message: "注册返回的令牌无效或已过期")
        }
        result["ok"] = true
        return jsonEncode(result)
    }

    private func postAuth(_ urlText: String, _ payload: [String: Any]) throws -> String {
        var last: Error = ApiException(status: 0, message: "请求失败")
        for target in relayCandidates(urlText) {
            do {
                let body = try httpText(target, method: "POST", body: jsonEncode(payload), token: nil,
                                        origin: "https://books.fishhawk.top", cookie: nil,
                                        accept: "application/json,text/plain,*/*", saveCookies: true,
                                        readTimeout: readTimeout)
                if isWorkerRelayUrl(target) { setWorkerRelayActive(true) }
                return body
            } catch {
                last = error
            }
        }
        throw last
    }

    // MARK: - API reads

    func getBytes(_ path: String) throws -> Data {
        lock.lock()
        var base = activeBase
        lock.unlock()
        let urlText = (path.hasPrefix("http://") || path.hasPrefix("https://"))
            ? path
            : base + (path.hasPrefix("/") ? String(path.dropFirst()) : path)
        do {
            return try fetchBytes(urlText)
        } catch {
            let first = error
            if urlText.hasPrefix(ApiClient.apiBase) {
                let alt = ApiClient.fallbackApiBase + urlText.replacingOccurrences(of: ApiClient.apiBase, with: "", options: .anchored)
                if let body = try? fetchBytes(alt) {
                    lock.lock(); activeBase = ApiClient.fallbackApiBase; lock.unlock()
                    return body
                }
            }
            let mode = relayMode()
            if mode != "off" {
                lock.lock(); base = activeBase; lock.unlock()
                let finalUrl = urlText.hasPrefix(ApiClient.apiBase) ? base + urlText.replacingOccurrences(of: ApiClient.apiBase, with: "", options: .anchored) : urlText
                if let w = workerRelayUrl(finalUrl) {
                    do {
                        let body = try fetchBytes(w)
                        if mode == "auto" { setWorkerRelayActive(true) }
                        return body
                    } catch {
                        throw ApiException(status: 0, message: "直连失败：\(apiErrorMessage(first))；中转也失败：\(apiErrorMessage(error))")
                    }
                }
            }
            throw first
        }
    }

    private func fetchBytes(_ urlText: String) throws -> Data {
        guard let url = URL(string: urlText) else {
            throw ApiException(status: 0, message: "地址无效")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.setValue(UA, forHTTPHeaderField: "User-Agent")
        req.setValue("application/epub+zip,application/octet-stream,text/plain,*/*", forHTTPHeaderField: "Accept")
        req.setValue("zh-CN,zh;q=0.9,ja;q=0.7", forHTTPHeaderField: "Accept-Language")
        let token = tokenFor(urlText)
        if !token.isEmpty { req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (code, data, _) = try send(req, timeout: 120, maxBytes: 64 * 1024 * 1024)
        if code < 200 || code >= 300 {
            var msg = (String(data: data, encoding: .utf8) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if msg.count > 300 { msg = String(msg.prefix(300)) }
            throw ApiException(status: code, message: msg.isEmpty ? "下载失败（\(code)）" : msg)
        }
        if data.isEmpty { throw ApiException(status: 0, message: "下载内容为空") }
        return data
    }

    private func requestDirect(_ urlText: String) throws -> String {
        do {
            return try request(urlText)
        } catch {
            let first = error
            if urlText.hasPrefix(ApiClient.apiBase) {
                let alt = ApiClient.fallbackApiBase + urlText.replacingOccurrences(of: ApiClient.apiBase, with: "", options: .anchored)
                if let body = try? request(alt) {
                    lock.lock(); activeBase = ApiClient.fallbackApiBase; lock.unlock()
                    return body
                }
            }
            throw first
        }
    }

    private func request(_ urlText: String) throws -> String {
        return try httpText(urlText, method: "GET", body: nil, token: tokenFor(urlText),
                            origin: nil, cookie: nil, accept: "application/json,text/plain,*/*",
                            saveCookies: false, readTimeout: readTimeout)
    }

    func get(_ path: String) throws -> String {
        lock.lock()
        var base = activeBase
        lock.unlock()
        let url = (path.hasPrefix("http://") || path.hasPrefix("https://"))
            ? path
            : base + (path.hasPrefix("/") ? String(path.dropFirst()) : path)
        let mode = relayMode()
        if mode == "on" {
            setWorkerRelayActive(true)
            return try requestRelay(url)
        }
        if mode == "auto" && isWorkerRelayActive() {
            do {
                return try requestRelay(url)
            } catch {
                setWorkerRelayActive(false)
                return try request(url)
            }
        }
        do {
            let body = try requestDirect(url)
            if mode == "auto" && url.contains("/api/") && !looksJson(body) {
                if let relayed = try? requestRelay(url), looksJson(relayed) {
                    setWorkerRelayActive(true)
                    return relayed
                }
            }
            return body
        } catch {
            let directError = error
            if mode != "auto" { throw directError }
            if let ae = directError as? ApiException, ae.status == 404 { throw directError }
            do {
                let relayed = try requestRelay(url)
                setWorkerRelayActive(true)
                return relayed
            } catch {
                throw ApiException(status: 0, message: "直连失败：\(apiErrorMessage(directError))；只读加速也失败：\(apiErrorMessage(error))")
            }
        }
    }

    private func requestRelay(_ target: String) throws -> String {
        var workerErr: Error?
        if let w = workerRelayUrl(target) {
            do {
                let raw = try request(w)
                if !looksJson(raw) { throw ApiException(status: 0, message: "中转返回了非 JSON 内容") }
                return raw
            } catch {
                workerErr = error
            }
        }
        let legacy = "https://" + ApiClient.legacyRelayHost + "/v1/relay?u=" + urlEncodeQuery(target)
        if let raw = try? request(legacy), looksJson(raw) {
            return raw
        }
        do {
            var raw = try request("https://r.jina.ai/" + target)
            if let r = raw.range(of: "Markdown Content:") {
                raw = String(raw[r.upperBound...])
            }
            raw = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if !looksJson(raw) { throw ApiException(status: 0, message: "只读加速返回了非 JSON 内容") }
            return raw
        } catch {
            if let we = workerErr {
                throw ApiException(status: 0, message: "中转失败：\(apiErrorMessage(we))；只读加速也失败：\(apiErrorMessage(error))")
            }
            throw error
        }
    }

    func postJson(_ urlText: String, _ jsonBody: String?) throws -> String {
        var last: Error = ApiException(status: 0, message: "评论请求失败")
        for target in relayCandidates(urlText) {
            do {
                let body = try httpText(target, method: "POST", body: jsonBody ?? "", token: tokenFor(target),
                                        origin: "https://books.fishhawk.top", cookie: nil,
                                        accept: "application/json,text/plain,*/*", saveCookies: false,
                                        readTimeout: readTimeout)
                if isWorkerRelayUrl(target) { setWorkerRelayActive(true) }
                return body
            } catch {
                last = error
            }
        }
        throw last
    }

    /// Plain GET returning UTF-8 text, used by UpdateManager and the install counter.
    func fetchPlainText(_ urlText: String, timeout: TimeInterval) throws -> String {
        return try httpText(urlText, method: "GET", body: nil, token: nil, origin: nil, cookie: nil,
                            accept: "application/json", saveCookies: false, readTimeout: timeout)
    }

    /// Download an IPA (or any update artifact) from an allow-listed HTTPS host.
    func downloadBytes(_ urlText: String, maxBytes: Int = 150 * 1024 * 1024, timeout: TimeInterval = 60) throws -> Data {
        guard let url = URL(string: urlText), url.scheme?.lowercased() == "https" else {
            throw ApiException(status: 0, message: "更新地址不合法")
        }
        let host = (url.host ?? "").lowercased()
        let allowed = ["chlu7476-cpu.github.io", "novelia-api.gainful-mantis.workers.dev", "noveliarelay.dpdns.org"]
        guard allowed.contains(host) else {
            throw ApiException(status: 0, message: "更新地址不合法")
        }
        var req = URLRequest(url: url)
        req.httpMethod = "GET"
        req.setValue(UA, forHTTPHeaderField: "User-Agent")
        let (code, data, _) = try send(req, timeout: timeout, maxBytes: maxBytes)
        if code < 200 || code >= 300 {
            throw ApiException(status: code, message: "下载失败（\(code)）")
        }
        if data.count < 1024 {
            throw ApiException(status: 0, message: "更新包下载不完整")
        }
        return data
    }

    func test() -> String {
        let t0 = nowMs()
        do {
            let body = try get("novel?page=0&pageSize=1&level=1&provider=syosetu&sort=0")
            let ms = nowMs() - t0
            let route = relayActive() ? "中转加速" : "直连"
            let out: [String: Any] = [
                "ok": true, "ms": ms, "route": route,
                "message": "连接正常 · \(ms) ms · \(route)", "sample": body.count
            ]
            return jsonEncode(out)
        } catch {
            let ms = nowMs() - t0
            let out: [String: Any] = ["ok": false, "ms": ms, "message": apiErrorMessage(error)]
            return jsonEncode(out)
        }
    }
}

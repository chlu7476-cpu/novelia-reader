import Foundation

/// Native client for the official forum API. Mirrors ForumClient.java.
final class ForumClient {
    static let shared = ForumClient()
    private let api = "https://forum.novelia.cc/api/v1/"
    private let loginURL = "https://auth.novelia.cc/api/v1/auth/login"
    private let otpURL = "https://auth.novelia.cc/api/v1/auth/otp/request"
    private let registerURL = "https://auth.novelia.cc/api/v1/auth/register"
    private let ua = "NoveliaReader/1.6.7"

    private init() {}

    func request(method: String?, path: String?, body: String?, token: String?) throws -> String {
        guard let path = path, !path.hasPrefix("http"), !path.contains(".."), !path.contains("\\") else {
            throw ApiException(status: 0, message: "论坛路径不合法")
        }
        guard path.hasPrefix("post/") || path.hasPrefix("category/") else {
            throw ApiException(status: 0, message: "论坛路径不合法")
        }
        let m = (method ?? "GET").uppercased()
        guard m == "GET" || m == "POST" else {
            throw ApiException(status: 0, message: "论坛请求方式不支持")
        }
        return try call(m, api + path, body: body, token: token, origin: "https://forum.novelia.cc")
    }

    func login(username: String?, password: String?) throws -> String {
        let user = (username ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard !user.isEmpty, let password = password, !password.isEmpty else {
            throw ApiException(status: 0, message: "请填写论坛账号和密码")
        }
        let body: [String: Any] = ["app": "f", "username": user, "password": password]
        return try call("POST", loginURL, body: jsonEncode(body), token: nil, origin: "https://forum.novelia.cc")
    }

    func requestOtp(email: String?, turnstile: String?) throws -> String {
        guard let email = email, email.contains("@") else {
            throw ApiException(status: 0, message: "请填写有效邮箱")
        }
        guard let ts = turnstile, !ts.isEmpty, ts.count <= 2048 else {
            throw ApiException(status: 0, message: "请先完成人机验证")
        }
        let body: [String: Any] = ["app": "f", "email": email.trimmingCharacters(in: .whitespacesAndNewlines),
                                   "type": "verify", "turnstileToken": ts]
        return try call("POST", otpURL, body: jsonEncode(body), token: nil, origin: "https://forum.novelia.cc")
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
        let body: [String: Any] = ["app": "f", "username": user, "password": password,
                                   "email": email.trimmingCharacters(in: .whitespacesAndNewlines), "otp": otpTrim]
        return try call("POST", registerURL, body: jsonEncode(body), token: nil, origin: "https://forum.novelia.cc")
    }

    private func call(_ method: String, _ urlText: String, body: String?, token: String?, origin: String) throws -> String {
        var last: Error = ApiException(status: 0, message: "论坛请求失败")
        for target in ApiClient.shared.relayCandidates(urlText) {
            do {
                return try ApiClient.shared.rawRequest(urlText: target, method: method, body: body,
                                                       token: token, origin: origin, accept: "application/json",
                                                       userAgent: ua, readTimeout: 25, saveCookies: false)
            } catch {
                last = error
            }
        }
        throw last
    }
}

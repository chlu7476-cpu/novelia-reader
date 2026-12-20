import Foundation
import CryptoKit

/// Update channel for the sideloaded iOS build. It reads the same update.json manifest as Android,
/// but only offers an update when the manifest contains an `ipaUrl` (added by the iOS release job),
/// so Android APKs are never offered inside the iOS app.
final class UpdateManager {
    static let shared = UpdateManager()

    let manifestURL = "https://noveliarelay.dpdns.org/v1/update"
    let fallbackManifestURL = "https://chlu7476-cpu.github.io/novelia-reader/update.json"

    private init() {}

    func currentVersionCode() -> Int {
        let raw = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "0"
        return Int(raw) ?? 0
    }

    func currentVersionName() -> String {
        return Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? NOVELIA_APP_VERSION
    }

    func check() throws -> String {
        var out: [String: Any] = [:]
        out["currentCode"] = currentVersionCode()
        out["currentName"] = currentVersionName()

        var remote: [String: Any]?
        var lastError: Error?
        let cacheBust = "?t=\(nowMs())"
        for manifest in [fallbackManifestURL, manifestURL] {
            do {
                let text = try ApiClient.shared.fetchPlainText(manifest + cacheBust, timeout: 9)
                guard let obj = jsonObject(text) else {
                    throw ApiException(status: 0, message: "更新服务返回格式异常")
                }
                remote = obj
                break
            } catch {
                lastError = error
            }
        }
        guard let r = remote else {
            throw ApiException(status: 0, message: lastError.map { apiErrorMessage($0) } ?? "更新服务不可用")
        }
        let code = r.optInt64("versionCode")
        let name = r.optString("versionName")
        let ipa = r.optString("ipaUrl")
        let apk = r.optString("apkUrl")
        let hasUpdate = code > Int64(currentVersionCode()) && !ipa.isEmpty
        let sha = r.optString("ipaSha256").isEmpty ? r.optString("sha256") : r.optString("ipaSha256")
        out["hasUpdate"] = hasUpdate
        out["versionCode"] = code
        out["versionName"] = name
        // app.js reads apkUrl for the download button; point it at the iOS IPA when present.
        out["apkUrl"] = ipa.isEmpty ? apk : ipa
        out["ipaUrl"] = ipa
        out["notes"] = r.optString("notes")
        out["sha256"] = sha
        out["size"] = r.optInt64("size")
        out["minVersionCode"] = r.optInt64("minVersionCode")
        out["force"] = r.optBool("force")
        if let notice = r.optDict("notice") { out["notice"] = notice }
        return jsonEncode(out)
    }

    /// Downloads the IPA to the cache directory, verifies SHA-256, and returns its file URL.
    /// iOS does not let a sideloaded app install an IPA by itself; the caller presents the share
    /// sheet so the user can hand it to AltStore/Scarlet or save it to Files.
    func downloadUpdate(url: String, sha: String) throws -> URL {
        if url.isEmpty { throw ApiException(status: 0, message: "更新地址为空") }
        let data = try ApiClient.shared.downloadBytes(url)
        let digest = SHA256.hash(data: data)
        let actual = Data(digest).map { String(format: "%02x", $0) }.joined()
        if !sha.isEmpty && sha.lowercased() != actual {
            throw ApiException(status: 0, message: "更新包校验失败，请重试")
        }
        let dir = Store.shared.cacheDir("update")
        let dst = dir.appendingPathComponent("NoveliaReader-latest.ipa")
        try data.write(to: dst, options: .atomic)
        return dst
    }
}

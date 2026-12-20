import Foundation

/// Anonymous, account-free install counter (same abacus namespace as Android Usage.java).
enum Usage {
    private static let ns = "novelia_reader_cc"
    private static let key = "installs"
    private static let base = "https://abacus.jasoncameron.dev"
    private static let reportedKey = "usage.reported"

    static func reportInstall() {
        if UserDefaults.standard.bool(forKey: reportedKey) { return }
        do {
            let text = try ApiClient.shared.fetchPlainText("\(base)/hit/\(ns)/\(key)", timeout: 8)
            if let o = jsonObject(text), o.optInt("value") > 0 {
                UserDefaults.standard.set(true, forKey: reportedKey)
            }
        } catch {
            // Offline or blocked: retry on a later launch; never block startup.
        }
    }

    static func count() throws -> Int {
        let text = try ApiClient.shared.fetchPlainText("\(base)/get/\(ns)/\(key)", timeout: 8)
        guard let o = jsonObject(text) else {
            throw ApiException(status: 0, message: "统计服务返回异常")
        }
        return o.optInt("value")
    }
}

import Foundation
import CryptoKit
import Security

/// Local privacy gate. Same model as Android Privacy.java: salted SHA-256 of the PIN stored in
/// UserDefaults, plus a hide-in-app-switcher flag. This is UI privacy, not disk encryption.
final class Privacy {
    static let shared = Privacy()
    private let defaults = UserDefaults.standard
    private let saltKey = "privacy.pin_salt"
    private let hashKey = "privacy.pin_hash"
    private let hideKey = "privacy.hide_recents"

    private init() {}

    private func matchesPinFormat(_ pin: String?) -> Bool {
        guard let pin = pin else { return false }
        return pin.range(of: "^[0-9]{4,8}$", options: .regularExpression) != nil
    }

    func hasPin() -> Bool {
        let h = defaults.string(forKey: hashKey) ?? ""
        return !h.isEmpty
    }

    func setPin(_ pin: String?) -> Bool {
        guard matchesPinFormat(pin), let pin = pin else { return false }
        var bytes = [UInt8](repeating: 0, count: 16)
        let status = bytes.withUnsafeMutableBytes { buf -> OSStatus in
            guard let base = buf.baseAddress else { return errSecInternalError }
            return SecRandomCopyBytes(kSecRandomDefault, buf.count, base)
        }
        if status != errSecSuccess {
            for i in 0..<bytes.count { bytes[i] = UInt8.random(in: 0...255) }
        }
        let salt = Data(bytes).base64EncodedString()
        defaults.set(salt, forKey: saltKey)
        defaults.set(hash(salt: salt, pin: pin), forKey: hashKey)
        return true
    }

    func verify(_ pin: String?) -> Bool {
        guard let pin = pin else { return false }
        let salt = defaults.string(forKey: saltKey) ?? ""
        let expected = defaults.string(forKey: hashKey) ?? ""
        if salt.isEmpty || expected.isEmpty { return false }
        return constantTimeEquals(hash(salt: salt, pin: pin), expected)
    }

    func clear() {
        defaults.removeObject(forKey: saltKey)
        defaults.removeObject(forKey: hashKey)
    }

    func hideRecents() -> Bool {
        if defaults.object(forKey: hideKey) == nil { return true }
        return defaults.bool(forKey: hideKey)
    }

    func setHideRecents(_ value: Bool) {
        defaults.set(value, forKey: hideKey)
    }

    func info() -> String {
        return jsonEncode(["hasPin": hasPin(), "hideRecents": hideRecents()])
    }

    private func hash(salt: String, pin: String) -> String {
        let input = Data("\(salt):\(pin):novelia-reader".utf8)
        let digest = SHA256.hash(data: input)
        return Data(digest).base64EncodedString()
    }

    private func constantTimeEquals(_ a: String, _ b: String) -> Bool {
        let ab = Array(a.utf8), bb = Array(b.utf8)
        if ab.count != bb.count { return false }
        var diff: UInt8 = 0
        for i in 0..<ab.count { diff |= ab[i] ^ bb[i] }
        return diff == 0
    }
}

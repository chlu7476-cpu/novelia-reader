import Foundation

// Small shared helpers. Keep this file dependency-free so every other Swift file can use it.

let NOVELIA_APP_VERSION = "2.0.18"
let NOVELIA_BUNDLE_VERSION = "129"

func nowMs() -> Int64 {
    return Int64(Date().timeIntervalSince1970 * 1000.0)
}

extension Dictionary where Key == String, Value == Any {
    func optString(_ key: String, _ fallback: String = "") -> String {
        guard let v = self[key], !(v is NSNull) else { return fallback }
        if let s = v as? String { return s }
        if let n = v as? NSNumber { return n.stringValue }
        return fallback
    }

    func optInt(_ key: String, _ fallback: Int = 0) -> Int {
        guard let v = self[key], !(v is NSNull) else { return fallback }
        if let n = v as? NSNumber { return n.intValue }
        if let s = v as? String { return Int(s) ?? fallback }
        return fallback
    }

    func optInt64(_ key: String, _ fallback: Int64 = 0) -> Int64 {
        guard let v = self[key], !(v is NSNull) else { return fallback }
        if let n = v as? NSNumber { return n.int64Value }
        if let s = v as? String { return Int64(s) ?? fallback }
        return fallback
    }

    func optBool(_ key: String, _ fallback: Bool = false) -> Bool {
        guard let v = self[key], !(v is NSNull) else { return fallback }
        if let b = v as? Bool { return b }
        if let n = v as? NSNumber { return n.boolValue }
        if let s = v as? String {
            let l = s.lowercased()
            if l == "true" || l == "1" { return true }
            if l == "false" || l == "0" { return false }
        }
        return fallback
    }

    func optDict(_ key: String) -> [String: Any]? {
        return self[key] as? [String: Any]
    }

    func optArray(_ key: String) -> [Any]? {
        return self[key] as? [Any]
    }
}

func jsonEncode(_ obj: Any) -> String {
    if !JSONSerialization.isValidJSONObject(obj) { return "{}" }
    guard let data = try? JSONSerialization.data(withJSONObject: obj, options: []) else { return "{}" }
    return String(data: data, encoding: .utf8) ?? "{}"
}

func jsonEncodeArray(_ arr: [Any]) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: arr, options: []) else { return "[]" }
    return String(data: data, encoding: .utf8) ?? "[]"
}

func jsonObject(_ text: String) -> [String: Any]? {
    guard let data = text.data(using: .utf8) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data, options: [])) as? [String: Any]
}

func jsonArray(_ text: String) -> [Any]? {
    guard let data = text.data(using: .utf8) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data, options: [])) as? [Any]
}

/// JSON-quote a single string so it can be embedded in evaluateJavaScript calls.
func jsonQuote(_ s: String) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: [s], options: []),
          let text = String(data: data, encoding: .utf8), text.count >= 2 else {
        return "\"\""
    }
    let start = text.index(after: text.startIndex)
    let end = text.index(before: text.endIndex)
    return String(text[start..<end])
}

func safeFileName(_ name: String, fallback: String = "Novelia") -> String {
    var s = name
    let bad = CharacterSet(charactersIn: "\\/:*?\"<>|\r\n\t")
    s = s.components(separatedBy: bad).joined(separator: "_")
    s = s.trimmingCharacters(in: .whitespacesAndNewlines)
    if s.count > 60 { s = String(s.prefix(60)) }
    return s.isEmpty ? fallback : s
}

func regexReplace(_ pattern: String, in text: String, options: NSRegularExpression.Options = [.caseInsensitive, .dotMatchesLineSeparators], with template: String) -> String {
    guard let rx = try? NSRegularExpression(pattern: pattern, options: options) else { return text }
    let range = NSRange(location: 0, length: (text as NSString).length)
    return rx.stringByReplacingMatches(in: text, options: [], range: range, withTemplate: template)
}

func regexReplaceMatching(_ pattern: String, in text: String, options: NSRegularExpression.Options = [.caseInsensitive, .dotMatchesLineSeparators], _ body: (NSTextCheckingResult, NSString) -> String?) -> String {
    guard let rx = try? NSRegularExpression(pattern: pattern, options: options) else { return text }
    let ns = text as NSString
    let matches = rx.matches(in: text, options: [], range: NSRange(location: 0, length: ns.length))
    if matches.isEmpty { return text }
    var out = ""
    var last = 0
    for m in matches {
        if m.range.location < last { continue }
        if m.range.location > last {
            out += ns.substring(with: NSRange(location: last, length: m.range.location - last))
        }
        if let rep = body(m, ns) {
            out += rep
        } else {
            out += ns.substring(with: m.range)
        }
        last = m.range.location + m.range.length
    }
    if last < ns.length {
        out += ns.substring(with: NSRange(location: last, length: ns.length - last))
    }
    return out
}

func jsonDataURI(mime: String, data: Data) -> String {
    return "data:\(mime);base64,\(data.base64EncodedString())"
}

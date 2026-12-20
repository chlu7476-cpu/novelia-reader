import UIKit
import WebKit
import SafariServices
import AVFoundation
import UniformTypeIdentifiers
import UserNotifications

final class ViewController: UIViewController, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler,
                          UIDocumentPickerDelegate, AVSpeechSynthesizerDelegate {
    private(set) var webView: WKWebView!
    private var wwwDir: URL?
    let bridgeNonce = UUID().uuidString
    private let bridge = Bridge.shared
    private var currentDark = false
    private var systemBrightness: CGFloat?
    private var toastLabel: UILabel?
    private var toastHideWork: DispatchWorkItem?
    private let speech = AVSpeechSynthesizer()
    private var lastInsetsKey = ""
    private var pendingPicker: (([URL]) -> Void)?
    private var volumePagingEnabled = false
    private var lastVolume: Float = 0
    private var volumeObserver: NSKeyValueObservation?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.96, green: 0.96, blue: 0.96, alpha: 1)
        speech.delegate = self
        bridge.viewController = self
        bridge.nonce = bridgeNonce
        setupWebView()
        applyDark(UITraitCollection.current.userInterfaceStyle == .dark)
        NotificationCenter.default.addObserver(self, selector: #selector(appDidBecomeActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
        DispatchQueue.global(qos: .utility).async {
            Usage.reportInstall()
        }
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return currentDark ? .lightContent : .darkContent
    }

    @objc private func appDidBecomeActive() {
        DownloadManager.shared.resumeInterrupted()
        lastInsetsKey = ""
        injectInsets()
        webView?.evaluateJavaScript("window.App&&window.App.onResume&&window.App.onResume();", completionHandler: nil)
    }

    // MARK: - WebView setup

    private func setupWebView() {
        let controller = WKUserContentController()
        let nonceJS = "window.__NOVELIA_NONCE__ = \(jsonQuote(bridgeNonce));"
        controller.addUserScript(WKUserScript(source: nonceJS, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if let shimURL = Bundle.main.url(forResource: "ios-shim", withExtension: "js"),
           let shim = try? String(contentsOf: shimURL, encoding: .utf8) {
            controller.addUserScript(WKUserScript(source: shim, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        controller.add(self, name: "native")

        let config = WKWebViewConfiguration()
        config.userContentController = controller
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.applicationNameForUserAgent = "NoveliaReader/\(NOVELIA_APP_VERSION)"
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsInlineMediaPlayback = true
        config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")
        config.preferences.setValue(true, forKey: "allowUniversalAccessFromFileURLs")

        let web = WKWebView(frame: .zero, configuration: config)
        web.translatesAutoresizingMaskIntoConstraints = false
        web.uiDelegate = self
        web.navigationDelegate = self
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 0.96, green: 0.96, blue: 0.96, alpha: 1)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.bounces = false
        web.scrollView.showsVerticalScrollIndicator = false
        web.scrollView.showsHorizontalScrollIndicator = false
        web.scrollView.keyboardDismissMode = .onDrag
        webView = web

        view.addSubview(web)
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: view.topAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])

        guard let www = Bundle.main.url(forResource: "www", withExtension: nil) else {
            showBundledError("缺少 www 资源，请重新运行构建脚本复制 assets/www")
            return
        }
        wwwDir = www
        let index = www.appendingPathComponent("index.html")
        guard FileManager.default.fileExists(atPath: index.path) else {
            showBundledError("缺少 index.html，请检查构建产物")
            return
        }
        bridge.setTrusted(true)
        web.loadFileURL(index, allowingReadAccessTo: www)
    }

    private func showBundledError(_ message: String) {
        let label = UILabel()
        label.text = message
        label.numberOfLines = 0
        label.textAlignment = .center
        label.textColor = UIColor(red: 0.45, green: 0.18, blue: 0.18, alpha: 1)
        label.font = UIFont.systemFont(ofSize: 14)
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 28),
            label.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -28)
        ])
    }

    // MARK: - Safe-area insets

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        injectInsets()
    }

    private func injectInsets() {
        guard let web = webView else { return }
        let safe = view.safeAreaInsets
        let top = Int(round(safe.top))
        let bottom = Int(round(safe.bottom))
        let left = Int(round(safe.left))
        let right = Int(round(safe.right))
        let key = "\(top)-\(bottom)-\(left)-\(right)"
        if key == lastInsetsKey { return }
        lastInsetsKey = key
        let js = "(function(){var s=document.documentElement.style;"
            + "s.setProperty('--sat','\(top)px');"
            + "s.setProperty('--sab','\(bottom)px');"
            + "s.setProperty('--sal','\(left)px');"
            + "s.setProperty('--sar','\(right)px');"
            + "})();"
        web.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: - Navigation

    private func updateTrusted(_ webView: WKWebView) {
        // WebView.url can still be nil in didStartProvisionalNavigation on the very first load;
        // in that case keep the previous trust flag instead of breaking startup API calls.
        guard let url = webView.url else { return }
        var trusted = false
        if url.isFileURL, let root = wwwDir?.standardizedFileURL.path {
            let path = url.standardizedFileURL.path
            trusted = path.hasPrefix(root) && !path.contains("..")
        }
        bridge.setTrusted(trusted)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        if url.isFileURL {
            let path = url.standardizedFileURL.path
            if let root = wwwDir?.standardizedFileURL.path, path.hasPrefix(root) && !path.contains("..") {
                decisionHandler(.allow)
            } else {
                decisionHandler(.cancel)
            }
            return
        }
        if let scheme = url.scheme?.lowercased(), ["about", "blob", "data"].contains(scheme) {
            decisionHandler(.allow)
            return
        }
        if let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        updateTrusted(webView)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        updateTrusted(webView)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        updateTrusted(webView)
        lastInsetsKey = ""
        injectInsets()
        applyDark(currentDark)
    }

    // MARK: - WKUIDelegate

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { openExternalURL(url) }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        if prompt == "__novelia_bridge__", let text = defaultText, let payload = jsonObject(text),
           payload.optString("n") == bridgeNonce {
            completionHandler(bridge.handleSync(payload))
            return
        }
        completionHandler(nil)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
        present(alert, animated: true, completion: nil)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true, completion: nil)
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "native", let dict = message.body as? [String: Any] {
            bridge.handleMessage(dict)
        }
    }

    // MARK: - Dark mode / system UI

    func applyDark(_ dark: Bool) {
        currentDark = dark
        let bg = dark ? UIColor(red: 0.067, green: 0.075, blue: 0.071, alpha: 1)
                      : UIColor(red: 0.96, green: 0.96, blue: 0.96, alpha: 1)
        view.backgroundColor = bg
        webView?.backgroundColor = bg
        webView?.scrollView.backgroundColor = bg
        webView?.scrollView.indicatorStyle = dark ? .white : .black
        if #available(iOS 13.0, *) {
            overrideUserInterfaceStyle = dark ? .dark : .light
        }
        setNeedsStatusBarAppearanceUpdate()
    }

    func setBrightness(_ value: Double) {
        if value <= 0 {
            if let original = systemBrightness {
                UIScreen.main.brightness = original
                systemBrightness = nil
            }
            return
        }
        if systemBrightness == nil { systemBrightness = UIScreen.main.brightness }
        UIScreen.main.brightness = CGFloat(max(0.05, min(1.0, value)))
    }

    func setKeepScreenOn(_ on: Bool) {
        UIApplication.shared.isIdleTimerDisabled = on
    }

    func setVolumePaging(_ enabled: Bool) {
        volumePagingEnabled = enabled
        let session = AVAudioSession.sharedInstance()
        if enabled {
            if volumeObserver == nil {
                try? session.setCategory(.ambient, options: [.mixWithOthers])
                try? session.setActive(true)
                lastVolume = session.outputVolume
                volumeObserver = session.observe(\.outputVolume, options: [.new]) { [weak self] _, change in
                    guard let self = self, let v = change.newValue else { return }
                    DispatchQueue.main.async {
                        if v == self.lastVolume { return }
                        let dir = v > self.lastVolume ? -1 : 1
                        self.lastVolume = v
                        if self.volumePagingEnabled {
                            self.webView?.evaluateJavaScript("window.ReaderApp&&ReaderApp.turnPage(\(dir));", completionHandler: nil)
                        }
                    }
                }
            }
        } else {
            volumeObserver?.invalidate()
            volumeObserver = nil
            try? session.setActive(false, options: [.notifyOthersOnDeactivation])
        }
    }

    // MARK: - TTS

    func speakText(_ text: String?) {
        guard let raw = text?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else { return }
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
        try? session.setActive(true)
        speech.stopSpeaking(at: .immediate)
        let chars = Array(raw)
        var i = 0
        let maxLen = 1800
        while i < chars.count {
            var end = min(chars.count, i + maxLen)
            if end < chars.count {
                let half = i + maxLen / 2
                var cut = end
                var j = end - 1
                while j > half {
                    let c = chars[j]
                    if c == "。" || c == "！" || c == "？" {
                        cut = j + 1
                        break
                    }
                    j -= 1
                }
                end = cut
            }
            if end <= i { end = min(chars.count, i + maxLen) }
            let chunk = String(chars[i..<end])
            let utt = AVSpeechUtterance(string: chunk)
            utt.voice = AVSpeechSynthesisVoice(language: "zh-CN") ?? AVSpeechSynthesisVoice(language: "ja-JP")
            utt.rate = AVSpeechUtteranceDefaultSpeechRate
            speech.speak(utt)
            i = end
        }
    }

    func stopSpeak() {
        speech.stopSpeaking(at: .immediate)
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        if !synthesizer.isSpeaking {
            try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
        }
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        if !synthesizer.isSpeaking {
            try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
        }
    }

    // MARK: - UI helpers called from Bridge

    func showToast(_ text: String) {
        let message = text.isEmpty ? " " : text
        toastHideWork?.cancel()
        if toastLabel == nil {
            let label = UILabel()
            label.numberOfLines = 0
            label.textAlignment = .center
            label.font = UIFont.systemFont(ofSize: 13)
            label.textColor = .white
            label.backgroundColor = UIColor(white: 0.1, alpha: 0.88)
            label.layer.cornerRadius = 10
            label.layer.masksToBounds = true
            label.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(label)
            NSLayoutConstraint.activate([
                label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                label.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -84),
                label.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
                label.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24)
            ])
            toastLabel = label
        }
        guard let label = toastLabel else { return }
        label.text = "  " + message + "  "
        label.isHidden = false
        label.alpha = 1
        let work = DispatchWorkItem { [weak self] in
            UIView.animate(withDuration: 0.25, animations: { self?.toastLabel?.alpha = 0 }, completion: { _ in
                self?.toastLabel?.isHidden = true
            })
        }
        toastHideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.0, execute: work)
    }

    func openWebURL(_ raw: String?) {
        guard let raw = raw, let url = URL(string: raw), url.scheme?.lowercased() == "https",
              let host = url.host else { return }
        // Same whitelist as Android Bridge.openWeb: only novelia.cc and its subdomains.
        if host != "novelia.cc" && !host.hasSuffix(".novelia.cc") { return }
        let safari = SFSafariViewController(url: url)
        present(safari, animated: true, completion: nil)
    }

    func openExternalURL(_ url: URL?) {
        guard let url = url else { return }
        UIApplication.shared.open(url, options: [:]) { success in
            if !success { self.showToast("没有可用的浏览器") }
        }
    }

    func shareText(_ text: String?) {
        let vc = UIActivityViewController(activityItems: [text ?? ""], applicationActivities: nil)
        presentShareController(vc) { _ in }
    }

    func copyToClipboard(_ text: String?) {
        UIPasteboard.general.string = text ?? ""
    }

    func exitApp() {
        exit(0)
    }

    func requestNotificationPermission() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    func presentTurnstile(app: String, completion: @escaping (String?) -> Void) {
        let vc = TurnstileViewController(app: app)
        vc.onFinish = completion
        present(vc, animated: true, completion: nil)
    }

    func presentShare(urls: [URL], completion: @escaping (Bool) -> Void) {
        guard !urls.isEmpty else {
            completion(false)
            return
        }
        let vc = UIActivityViewController(activityItems: urls, applicationActivities: nil)
        presentShareController(vc, completion: completion)
    }

    private func presentShareController(_ vc: UIActivityViewController, completion: @escaping (Bool) -> Void) {
        var called = false
        vc.completionWithItemsHandler = { _, completed, _, _ in
            if called { return }
            called = true
            completion(completed)
        }
        if let pop = vc.popoverPresentationController {
            pop.sourceView = view
            pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
            pop.permittedArrowDirections = []
        }
        present(vc, animated: true, completion: nil)
    }

    func presentDocumentPicker(types: [UTType], allowMultiple: Bool, completion: @escaping ([URL]) -> Void) {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        picker.delegate = self
        picker.allowsMultipleSelection = allowMultiple
        pendingPicker = completion
        present(picker, animated: true, completion: nil)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        let callback = pendingPicker
        pendingPicker = nil
        callback?(urls)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        let callback = pendingPicker
        pendingPicker = nil
        callback?([])
    }
}

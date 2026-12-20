import UIKit
import WebKit

/// One-shot Cloudflare Turnstile page, mirroring Android TurnstileActivity.java.
/// It only returns the Turnstile token; registration itself is done by the native API client.
final class TurnstileViewController: UIViewController, WKUIDelegate {
    private let appName: String
    private var webView: WKWebView!
    private var timer: Timer?
    private var finished = false
    var onFinish: ((String?) -> Void)?

    init(app: String) {
        self.appName = app.isEmpty ? "f" : app
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.96, green: 0.96, blue: 0.96, alpha: 1)

        let blue = UIColor(red: 0.259, green: 0.518, blue: 0.961, alpha: 1)
        let dark = UIColor(red: 0.086, green: 0.133, blue: 0.106, alpha: 1)

        let close = UIButton(type: .system)
        close.setTitle("‹", for: .normal)
        close.titleLabel?.font = UIFont.systemFont(ofSize: 30)
        close.setTitleColor(blue, for: .normal)
        close.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
        close.translatesAutoresizingMaskIntoConstraints = false

        let title = UILabel()
        title.text = "人机验证"
        title.font = UIFont.systemFont(ofSize: 16, weight: .medium)
        title.textColor = dark

        let bar = UIStackView(arrangedSubviews: [close, title])
        bar.axis = .horizontal
        bar.alignment = .center
        bar.spacing = 4
        bar.translatesAutoresizingMaskIntoConstraints = false

        let hint = UILabel()
        hint.text = "完成验证后会自动返回，继续发送邮箱验证码。"
        hint.font = UIFont.systemFont(ofSize: 11)
        hint.textColor = UIColor(red: 0.42, green: 0.50, blue: 0.44, alpha: 1)
        hint.translatesAutoresizingMaskIntoConstraints = false

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        let web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        web.translatesAutoresizingMaskIntoConstraints = false
        webView = web

        view.addSubview(bar)
        view.addSubview(hint)
        view.addSubview(web)

        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            bar.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 10),
            bar.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -10),
            bar.heightAnchor.constraint(equalToConstant: 52),
            close.widthAnchor.constraint(equalToConstant: 42),
            close.heightAnchor.constraint(equalToConstant: 52),
            hint.topAnchor.constraint(equalTo: bar.bottomAnchor),
            hint.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            hint.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            hint.heightAnchor.constraint(equalToConstant: 28),
            web.topAnchor.constraint(equalTo: hint.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])

        let encoded = appName.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "f"
        if let url = URL(string: "https://auth.novelia.cc/register?app=\(encoded)&theme=dark") {
            web.load(URLRequest(url: url))
        }
        timer = Timer.scheduledTimer(withTimeInterval: 0.8, repeats: true) { [weak self] _ in
            self?.poll()
        }
    }

    private func poll() {
        guard !finished, let web = webView else { return }
        let js = "(function(){try{if(location.origin!=='https://auth.novelia.cc')return '';if(window.turnstile){var t=window.turnstile.getResponse();if(t&&t.length<=2048&&t.length>10){return t;}}}catch(e){}return '';})()"
        web.evaluateJavaScript(js) { [weak self] result, _ in
            guard let self = self, !self.finished, let token = result as? String,
                  token.count > 10, token.count <= 2048 else { return }
            self.finish(token)
        }
    }

    private func finish(_ token: String?) {
        if finished { return }
        finished = true
        timer?.invalidate()
        timer = nil
        let callback = onFinish
        onFinish = nil
        dismiss(animated: true) {
            callback?(token)
        }
    }

    @objc private func closeTapped() {
        finish(nil)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        timer?.invalidate()
        timer = nil
        if !finished {
            finished = true
            let callback = onFinish
            onFinish = nil
            callback?(nil)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url {
            webView.load(URLRequest(url: url))
        }
        return nil
    }
}

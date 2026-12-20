import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private var privacyCover: UIView?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.backgroundColor = UIColor(red: 0.96, green: 0.96, blue: 0.96, alpha: 1)
        w.rootViewController = ViewController()
        w.makeKeyAndVisible()
        window = w

        NotificationCenter.default.addObserver(self, selector: #selector(willResignActive),
                                               name: UIApplication.willResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(didBecomeActive),
                                               name: UIApplication.didBecomeActiveNotification, object: nil)
        return true
    }

    @objc private func willResignActive() {
        if Privacy.shared.hasPin() && Privacy.shared.hideRecents() {
            showPrivacyCover()
        }
    }

    @objc private func didBecomeActive() {
        hidePrivacyCover()
    }

    private func showPrivacyCover() {
        guard privacyCover == nil, let w = window else { return }
        let cover = UIView(frame: w.bounds)
        cover.backgroundColor = UIColor(red: 0.067, green: 0.075, blue: 0.071, alpha: 1)
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        let label = UILabel(frame: cover.bounds)
        label.text = "NOVELIA"
        label.textAlignment = .center
        label.textColor = UIColor(white: 0.85, alpha: 1)
        label.font = UIFont.systemFont(ofSize: 18, weight: .semibold)
        label.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cover.addSubview(label)
        w.addSubview(cover)
        privacyCover = cover
    }

    private func hidePrivacyCover() {
        privacyCover?.removeFromSuperview()
        privacyCover = nil
    }
}

import UIKit
import WebKit

class MainViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {

    private var webView: WKWebView!
    private var splashView: UIView!
    private let bgColor = UIColor(red: 8/255, green: 10/255, blue: 15/255, alpha: 1)

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return .lightContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = bgColor

        let contentController = WKUserContentController()
        contentController.add(self, name: "skycord")

        if let bridgePath = Bundle.main.path(forResource: "skycord-mobile-bridge", ofType: "js"),
           let bridgeSource = try? String(contentsOfFile: bridgePath, encoding: .utf8) {
            let userScript = WKUserScript(
                source: bridgeSource,
                injectionTime: .atDocumentEnd,
                forMainFrameOnly: true
            )
            contentController.addUserScript(userScript)
        }

        let config = WKWebViewConfiguration()
        config.userContentController = contentController
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.defaultWebpagePreferences.preferredContentMode = .desktop

        webView = WKWebView(frame: .zero, configuration: config)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.backgroundColor = bgColor
        webView.isOpaque = false
        webView.scrollView.backgroundColor = bgColor
        webView.scrollView.bounces = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15"

        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        ])

        buildSplash()

        if let url = URL(string: "https://discord.com/app") {
            webView.load(URLRequest(url: url))
        }
    }

    private func buildSplash() {
        splashView = UIView(frame: .zero)
        splashView.translatesAutoresizingMaskIntoConstraints = false
        splashView.backgroundColor = bgColor

        let stack = UIStackView()
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 12

        let title = UILabel()
        title.text = "SKYCORD"
        title.font = UIFont.systemFont(ofSize: 26, weight: .bold)
        title.textColor = UIColor(red: 157/255, green: 191/255, blue: 234/255, alpha: 1)

        let sub = UILabel()
        sub.text = "Loading Discord + Skycord plugins..."
        sub.font = UIFont.systemFont(ofSize: 13, weight: .medium)
        sub.textColor = UIColor(red: 126/255, green: 140/255, blue: 163/255, alpha: 1)

        let spinner = UIActivityIndicatorView(style: .medium)
        spinner.color = UIColor(red: 157/255, green: 191/255, blue: 234/255, alpha: 1)
        spinner.startAnimating()

        stack.addArrangedSubview(title)
        stack.addArrangedSubview(sub)
        stack.addArrangedSubview(spinner)
        splashView.addSubview(stack)
        view.addSubview(splashView)

        NSLayoutConstraint.activate([
            splashView.topAnchor.constraint(equalTo: view.topAnchor),
            splashView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            splashView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            splashView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.centerXAnchor.constraint(equalTo: splashView.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: splashView.centerYAnchor)
        ])
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if splashView.alpha > 0 {
            UIView.animate(withDuration: 0.22, animations: {
                self.splashView.alpha = 0
            }, completion: { _ in
                self.splashView.isHidden = true
            })
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }
        let host = (url.host ?? "").lowercased()
        let keepInside = host.isEmpty
            || host.hasSuffix("discord.com")
            || host.hasSuffix("discordapp.com")
            || host.hasSuffix("discord.gg")
            || host.hasSuffix("hcaptcha.com")
            || host.hasSuffix("cloudflare.com")
            || host.hasSuffix("accounts.google.com")
            || host.hasSuffix("appleid.apple.com")
        if keepInside || navigationAction.navigationType == .other {
            decisionHandler(.allow)
        } else {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            decisionHandler(.cancel)
        }
    }

    @available(iOS 15.0, *)
    func webView(
        _ webView: WKWebView,
        requestMediaCapturePermissionFor origin: WKSecurityOrigin,
        initiatedByFrame frame: WKFrameInfo,
        type: WKMediaCaptureType,
        decisionHandler: @escaping (WKPermissionDecision) -> Void
    ) {
        decisionHandler(.grant)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "skycord",
              let dict = message.body as? [String: Any],
              let type = dict["type"] as? String,
              type == "http",
              let reqId = dict["reqId"] as? String,
              let urlStr = dict["url"] as? String,
              let url = URL(string: urlStr),
              url.scheme == "https" else {
            return
        }

        let method = ((dict["method"] as? String) ?? "GET").uppercased()
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8.0)
        request.httpMethod = method == "POST" ? "POST" : "GET"

        if let headers = dict["headers"] as? [String: String] {
            for (k, v) in headers {
                request.setValue(v, forHTTPHeaderField: k)
            }
        }
        if request.httpMethod == "POST", let body = dict["body"] as? String {
            request.httpBody = body.data(using: .utf8)
        }

        URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
            guard let self = self else { return }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            let bodyText = data.flatMap { String(data: $0, encoding: .utf8) } ?? ""
            let errStr = error?.localizedDescription ?? ""
            self.dispatchNativeRes(reqId: reqId, status: status, body: bodyText, error: errStr)
        }.resume()
    }

    private func jsonQuote(_ str: String) -> String {
        if let d = try? JSONSerialization.data(withJSONObject: [str], options: []),
           let s = String(data: d, encoding: .utf8),
           s.count >= 2 {
            return String(s.dropFirst().dropLast())
        }
        return "\"\""
    }

    private func dispatchNativeRes(reqId: String, status: Int, body: String, error: String) {
        let js = "window.__skycordNativeRes && window.__skycordNativeRes(\(jsonQuote(reqId)),\(status),\(jsonQuote(body)),\(jsonQuote(error)));"
        DispatchQueue.main.async {
            self.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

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

        // Inject real device name early so Cloud Sync displays the true iPhone/iPad model
        let devName = currentDeviceName()
        let metaScript = WKUserScript(
            source: "window.__skycordIosDeviceName = \(jsonQuote(devName));",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        contentController.addUserScript(metaScript)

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
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.defaultWebpagePreferences.preferredContentMode = .desktop

        webView = WKWebView(frame: .zero, configuration: config)
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.backgroundColor = bgColor
        webView.isOpaque = false
        webView.scrollView.backgroundColor = bgColor
        webView.scrollView.bounces = false
        webView.allowsBackForwardNavigationGestures = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15"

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

    private func currentDeviceName() -> String {
        let model = UIDevice.current.model.trimmingCharacters(in: .whitespacesAndNewlines)
        let name = UIDevice.current.name.trimmingCharacters(in: .whitespacesAndNewlines)
        let chosen = name.isEmpty ? (model.isEmpty ? "iPhone" : model) : name
        return String(chosen.replacingOccurrences(of: "\n", with: " ").prefix(48))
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

    private func shouldKeepInside(_ url: URL) -> Bool {
        let host = (url.host ?? "").lowercased()
        return host.isEmpty
            || host.hasSuffix("discord.com")
            || host.hasSuffix("discordapp.com")
            || host.hasSuffix("discord.gg")
            || host.hasSuffix("hcaptcha.com")
            || host.hasSuffix("cloudflare.com")
            || host.hasSuffix("accounts.google.com")
            || host.hasSuffix("appleid.apple.com")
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
        if shouldKeepInside(url) || navigationAction.navigationType == .other {
            decisionHandler(.allow)
        } else {
            UIApplication.shared.open(url, options: [:], completionHandler: nil)
            decisionHandler(.cancel)
        }
    }

    // Handle target="_blank" links cleanly on iOS (View Icons, Invites, Downloads, External Links)
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            if shouldKeepInside(url) {
                webView.load(URLRequest(url: url))
            } else {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
        }
        return nil
    }

    // Native iOS alert / confirm / prompt dialogs so all Discord & Skycord plugin dialogs work
    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let ac = UIAlertController(title: "Skycord", message: message, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(ac, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let ac = UIAlertController(title: "Skycord", message: message, preferredStyle: .alert)
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(ac, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let ac = UIAlertController(title: "Skycord", message: prompt, preferredStyle: .alert)
        ac.addTextField { tf in tf.text = defaultText }
        ac.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        ac.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(ac.textFields?.first?.text) })
        present(ac, animated: true)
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
              let type = dict["type"] as? String else {
            return
        }

        if type == "readAsset" {
            let reqId = (dict["reqId"] as? String) ?? ""
            let relPath = ((dict["path"] as? String) ?? "")
                .replacingOccurrences(of: "\\", with: "/")
                .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            guard !reqId.isEmpty, !relPath.isEmpty, !relPath.contains("..") else {
                dispatchAssetRes(reqId: reqId, text: "")
                return
            }
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                var text = ""
                if let resRoot = Bundle.main.resourceURL?.appendingPathComponent("skycord_assets", isDirectory: true) {
                    let fileUrl = resRoot.appendingPathComponent(relPath)
                    if fileUrl.standardizedFileURL.path.hasPrefix(resRoot.standardizedFileURL.path),
                       let content = try? String(contentsOf: fileUrl, encoding: .utf8) {
                        text = content
                    }
                }
                self?.dispatchAssetRes(reqId: reqId, text: text)
            }
            return
        }

        if type == "download" {
            guard let urlStr = dict["url"] as? String,
                  let url = URL(string: urlStr),
                  url.scheme == "https" || url.scheme == "http" else { return }
            let rawName = ((dict["filename"] as? String) ?? "skycord_media.png").trimmingCharacters(in: .whitespacesAndNewlines)
            let safeName = rawName.isEmpty ? "skycord_media.png" : rawName.replacingOccurrences(of: "/", with: "_")
            URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
                guard let self = self, let data = data, !data.isEmpty else {
                    DispatchQueue.main.async {
                        UIApplication.shared.open(url, options: [:], completionHandler: nil)
                    }
                    return
                }
                let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(safeName)
                do {
                    try data.write(to: tmp, options: .atomic)
                    DispatchQueue.main.async {
                        let av = UIActivityViewController(activityItems: [tmp], applicationActivities: nil)
                        if let pop = av.popoverPresentationController {
                            pop.sourceView = self.view
                            pop.sourceRect = CGRect(x: self.view.bounds.midX, y: self.view.bounds.maxY - 80, width: 1, height: 1)
                        }
                        self.present(av, animated: true)
                    }
                } catch {
                    DispatchQueue.main.async {
                        UIApplication.shared.open(url, options: [:], completionHandler: nil)
                    }
                }
            }.resume()
            return
        }

        guard type == "http",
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

    private func dispatchAssetRes(reqId: String, text: String) {
        let js = "window.__skycordNativeAssetRes && window.__skycordNativeAssetRes(\(jsonQuote(reqId)),\(jsonQuote(text)));"
        DispatchQueue.main.async {
            self.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}

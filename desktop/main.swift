// glimmer chat のデスクトップアプリ。
// 同梱した Python バックエンドを子プロセスで動かし、その画面を macOS 標準の WebKit で表示する。
import AppKit
import WebKit

let port = 5181  // 会話は origin ごとに保存されるので、番号は変えない
let home = URL(string: "http://127.0.0.1:\(port)/")!

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    var window: NSWindow!
    var web: WKWebView!
    var backend: Process?
    let alive = Pipe()  // このアプリが終わると閉じ、バックエンドも終わる
    let logURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/glimmer-chat.log")

    func applicationDidFinishLaunching(_ note: Notification) {
        buildMenu()
        showIcon(UserDefaults.standard.string(forKey: "icon"))
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "pickFolder")
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "setAppIcon")
        config.userContentController.addUserScript(WKUserScript(
            source: """
            window.pickFolder = () => window.webkit.messageHandlers.pickFolder.postMessage(null);
            window.setAppIcon = name => { window.webkit.messageHandlers.setAppIcon.postMessage(name); };
            """,
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.underPageBackgroundColor = .windowBackgroundColor

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "glimmer chat"
        window.contentView = web
        window.contentMinSize = NSSize(width: 900, height: 560)
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        do { try startBackend() } catch { return fail("Could not start the backend", error.localizedDescription) }
        waitUntilReady(attempt: 0)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
    func applicationWillTerminate(_ note: Notification) { backend?.terminate() }

    // MARK: バックエンド

    /// Finder から開いたアプリには PATH が通っていないので、使える Python を自分で探す。
    func findPython() -> String? {
        let user = FileManager.default.homeDirectoryForCurrentUser.path
        let candidates = ["/opt/homebrew/opt/python@3.12/libexec/bin/python3", "/opt/homebrew/bin/python3",
                          "/opt/homebrew/bin/python3.13", "/opt/homebrew/bin/python3.12", "/usr/local/bin/python3",
                          "\(user)/.local/share/uv/tools/muse-inference/bin/python", "/usr/bin/python3"]
        return candidates.first { path in
            guard FileManager.default.isExecutableFile(atPath: path) else { return false }
            let test = Process()
            test.executableURL = URL(fileURLWithPath: path)
            test.arguments = ["-c", "import sys; sys.exit(sys.version_info < (3, 10))"]
            test.standardError = FileHandle.nullDevice
            do { try test.run() } catch { return false }
            test.waitUntilExit()
            return test.terminationStatus == 0
        }
    }

    func startBackend() throws {
        guard let python = findPython() else {
            throw NSError(domain: "glimmer", code: 1, userInfo: [NSLocalizedDescriptionKey: "Python 3.10 or later was not found."])
        }
        FileManager.default.createFile(atPath: logURL.path, contents: nil)
        let log = try FileHandle(forWritingTo: logURL)
        let user = FileManager.default.homeDirectoryForCurrentUser.path
        var env = ProcessInfo.processInfo.environment
        env["GLIMMER_CHAT_PORT"] = String(port)
        env["PATH"] = [(python as NSString).deletingLastPathComponent, "\(user)/.local/bin", "/opt/homebrew/bin",
                       "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"].joined(separator: ":")
        env["PYTHONUTF8"] = "1"
        let process = Process()
        process.executableURL = URL(fileURLWithPath: python)
        process.arguments = ["-B", Bundle.main.resourcePath! + "/server/app.py", "--with-parent"]
        process.environment = env
        process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        process.standardInput = alive
        process.standardOutput = log
        process.standardError = log
        try process.run()
        backend = process
    }

    func waitUntilReady(attempt: Int) {
        if backend?.isRunning != true || attempt > 100 {
            let text = (try? String(contentsOf: logURL, encoding: .utf8)) ?? ""
            return fail("Could not start the backend", String(text.suffix(600)))
        }
        URLSession.shared.dataTask(with: home.appendingPathComponent("api/status")) { _, response, _ in
            let ready = (response as? HTTPURLResponse)?.statusCode == 200
            DispatchQueue.main.asyncAfter(deadline: .now() + (ready ? 0 : 0.15)) {
                if ready { self.web.load(URLRequest(url: home)) } else { self.waitUntilReady(attempt: attempt + 1) }
            }
        }.resume()
    }

    func fail(_ title: String, _ detail: String) {
        let alert = NSAlert()
        alert.alertStyle = .critical
        alert.messageText = title
        alert.informativeText = "\(detail)\n\nLog: \(logURL.path)"
        alert.runModal()
        NSApp.terminate(nil)
    }

    /// Dock のアイコンを配色に合わせる。変わるのは起動中だけで、Finder のアイコンはビルド時のもののまま。
    /// アプリ自身を書き換えれば Finder 側も変えられるが、署名が壊れるのでしない。
    func showIcon(_ name: String?) {
        let icons = Bundle.main.urls(forResourcesWithExtension: "icns", subdirectory: "icons") ?? []
        let url = icons.first { $0.deletingPathExtension().lastPathComponent == name }
        NSApp.applicationIconImage = url.flatMap { NSImage(contentsOf: $0) }  // nil なら元のアイコンに戻る
    }

    // MARK: 画面からの呼び出し

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        if message.name == "setAppIcon" {
            let name = message.body as? String
            UserDefaults.standard.set(name, forKey: "icon")
            showIcon(name)
            return replyHandler(nil, nil)
        }
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "Open"
        panel.message = "Choose a folder for the model to read"
        panel.beginSheetModal(for: window) { result in
            replyHandler(result == .OK ? (panel.url?.path as Any?) ?? NSNull() : NSNull(), nil)
        }
    }

    /// 回答の中の外部リンクは、普段のブラウザで開く。
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, action.targetFrame?.isMainFrame != false,
              url.scheme != "about", url.host != home.host || url.port != home.port else { return decisionHandler(.allow) }
        if action.navigationType == .linkActivated, ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url, ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }

    // MARK: メニュー

    @objc func newChat() { web.evaluateJavaScript("window.appMenu?.newChat()") }
    @objc func openFolder() { web.evaluateJavaScript("window.appMenu?.openFolder()") }
    @objc func openSettings() { web.evaluateJavaScript("window.appMenu?.openSettings()") }
    @objc func toggleSidebar() { web.evaluateJavaScript("window.appMenu?.toggleSidebar()") }
    @objc func reload() { web.reload() }
    @objc func zoomIn() { web.pageZoom = min(web.pageZoom + 0.1, 2) }
    @objc func zoomOut() { web.pageZoom = max(web.pageZoom - 0.1, 0.6) }
    @objc func zoomReset() { web.pageZoom = 1 }

    func buildMenu() {
        let bar = NSMenu()
        func menu(_ title: String, _ items: [(String, Selector?, String)]) {
            let sub = NSMenu(title: title)
            for (name, action, key) in items {
                sub.addItem(name.isEmpty ? .separator() : NSMenuItem(title: name, action: action, keyEquivalent: key))
            }
            let item = NSMenuItem()
            item.submenu = sub
            bar.addItem(item)
        }
        menu("glimmer chat", [("About glimmer chat", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), ("", nil, ""),
                              ("Settings…", #selector(openSettings), ","), ("", nil, ""),
                              ("Hide glimmer chat", #selector(NSApplication.hide(_:)), "h"),
                              ("Quit glimmer chat", #selector(NSApplication.terminate(_:)), "q")])
        menu("File", [("New Chat", #selector(newChat), "n"), ("Open Folder…", #selector(openFolder), "o"), ("", nil, ""),
                       ("Close", #selector(NSWindow.performClose(_:)), "w")])
        menu("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), ("", nil, ""),
                     ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"),
                     ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
        menu("View", [("Toggle Sidebar", #selector(toggleSidebar), "b"), ("Reload", #selector(reload), "r"), ("", nil, ""), ("Zoom In", #selector(zoomIn), "+"),
                     ("Zoom Out", #selector(zoomOut), "-"), ("Actual Size", #selector(zoomReset), "0"), ("", nil, ""),
                     ("Toggle Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f")])
        bar.items.last?.submenu?.items.last?.keyEquivalentModifierMask = [.command, .control]
        NSApp.mainMenu = bar
    }

    #if TESTING
    /// 動作確認用: 環境変数の JS を画面で実行し、結果と画像を書き出して終了する。
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let env = ProcessInfo.processInfo.environment
        guard let js = env["TEST_JS"], let out = env["TEST_OUT"] else { return }
        web.callAsyncJavaScript(js, in: nil, in: .page) { result in
            print("RESULT", result)
            self.web.takeSnapshot(with: nil) { image, _ in
                if let tiff = image?.tiffRepresentation {
                    try? NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: out))
                }
                if let icon = NSApp.applicationIconImage.tiffRepresentation {
                    try? icon.write(to: URL(fileURLWithPath: out + ".icon.tiff"))
                }
                if env["TEST_KEEP"] == nil { NSApp.terminate(nil) }
            }
        }
    }
    #endif
}

setvbuf(stdout, nil, _IONBF, 0)
let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()

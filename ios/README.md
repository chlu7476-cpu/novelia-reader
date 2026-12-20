# Novelia Reader iOS（自签未签名 IPA）

这是 Novelia Reader 的 iOS 工程骨架与完整 Swift 桥接实现，目标是**用 GitHub Actions 的 macOS 云构建产出未签名 IPA，再用 Sideloadly / AltStore 自签安装**。Web UI 直接复用 Android 版 `assets/www`，不修改任何 Android 源码。

- Bundle ID：`cc.novelia.reader.ios`
- 版本：`2.0.15`（`CFBundleVersion` 125，与 Android 当前版本对齐）
- 最低系统：iOS 15.0
- 工程生成：XcodeGen（`project.yml`）
- 入口：`WKWebView` 加载应用包内的 `www/index.html`，通过注入的 `ios-shim.js` 提供 `window.Native`，接口与 Android `Bridge.java` 的 `@JavascriptInterface` 对齐
- 桥接清单与优先级见 [BRIDGE_IMPLEMENTATION.md](./BRIDGE_IMPLEMENTATION.md)

## 目录结构

```
ios/
  project.yml                     XcodeGen 配置（不签名）
  ios-shim.js                     文档开始时注入的 window.Native 兼容层
  README.md                       本文件
  BRIDGE_IMPLEMENTATION.md        Swift 桥接完整清单、优先级、平台差异与下一步
  NoveliaReader/
    AppDelegate.swift             窗口、后台隐私遮罩
    ViewController.swift          WKWebView、同步 prompt 桥、托盘、分享、文件选择、TTS、亮度、常亮、音量翻页
    Bridge.swift                  全部同步/异步方法分发
    ApiClient.swift               原站 API、登录/注册/OTP、SSO Cookie 续期、代理、中转加速、直连回退
    ForumClient.swift             论坛 API（get/post/category、论坛登录/注册/OTP）
    Store.swift                   本地书库（与 Android Store.java 相同的目录与 JSON 结构）
    Privacy.swift                 PIN（加盐 SHA-256）、隐藏最近任务开关
    DownloadManager.swift         批量下载、暂停/继续/取消、状态文件、前台恢复
    WenkuEngine.swift             文库 EPUB/TXT/SRT 解析、翻译引擎回退、本地导入
    BookExporter.swift            已下载章节导出 TXT / EPUB 3
    Zip.swift                     ZIP 读写（EPUB 用，raw deflate 解压）
    UpdateManager.swift           更新清单检查（仅在清单提供 ipaUrl 时提示）与 IPA 下载
    Usage.swift                   匿名安装计数（与 Android 相同 abacus 命名空间）
    TurnstileViewController.swift Cloudflare Turnstile 人机验证页
    Support.swift                 共享小工具（JSON、正则、文件名）
    Info.plist
    Assets.xcassets/AppIcon      1024x1024 应用图标（单尺寸 AppIcon）
    Resources/www/.gitkeep        CI 构建前会把 assets/www 复制到这里
```

## 本地 macOS 构建

前置：macOS + Xcode 15/16、`brew install xcodegen`。

```bash
cd ios
# 1. 复制前端资源（仓库根目录已有 assets/www）
rm -rf NoveliaReader/Resources/www
mkdir -p NoveliaReader/Resources
cp -R ../assets/www NoveliaReader/Resources/www
rm -f NoveliaReader/Resources/www/.gitkeep

# 2. 生成 Xcode 工程
xcodegen generate

# 3. 无签名构建
xcodebuild -project NoveliaReader.xcodeproj -scheme NoveliaReader \
  -configuration Release -sdk iphoneos -destination 'generic/platform=iOS' \
  -derivedDataPath build \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" DEVELOPMENT_TEAM="" build

# 4. 打包未签名 IPA
rm -rf /tmp/Payload NoveliaReader-unsigned.ipa
mkdir -p /tmp/Payload
cp -R build/Build/Products/Release-iphoneos/NoveliaReader.app /tmp/Payload/
(cd /tmp && zip -qry "$OLDPWD/NoveliaReader-unsigned.ipa" Payload)
shasum -a 256 NoveliaReader-unsigned.ipa
```

## GitHub Actions 云构建

工作流：`.github/workflows/ios.yml`（在仓库根目录，手动 `workflow_dispatch` 或修改 `ios/**` / `assets/www/**` 触发）。

流程：

1. `actions/checkout`
2. `brew install xcodegen`
3. 校验 `ios/ios-shim.js` 语法与 `Info.plist`
4. 复制 `src/NoveliaReader/assets/www`（若存在）或仓库根 `assets/www` 到 `ios/NoveliaReader/Resources/www`
5. `xcodegen generate`
6. `xcodebuild ... -sdk iphoneos CODE_SIGNING_ALLOWED=NO build`
7. 检查包内 `www/index.html`、`www/app.js`、`ios-shim.js` 存在后打成 `NoveliaReader-unsigned.ipa`
8. 上传 artifact：`NoveliaReader-unsigned-ipa`（含 `.sha256`）

**不会**自动 commit、push、发版、改 `docs/update.json`。在 GitHub 页面 Actions → `iOS Unsigned IPA` → Run workflow → 下载 artifact 即可。

## Sideloadly 自签安装

前置：Windows 或 macOS 上的 Sideloadly、iPhone 数据线、Apple ID。

1. 下载 Actions artifact 并解压，得到 `NoveliaReader-unsigned.ipa`。
2. 打开 Sideloadly，设备选你的 iPhone，把 IPA 拖进窗口。
3. 填写 Apple ID（建议用专用小号）。若账号开启双重认证，Sideloadly 会提示输入验证码或 App 专用密码。
4. 点 Start，等待注入与安装完成。
5. 首次打开会提示“不受信任的开发者”：设置 → 通用 → VPN与设备管理 → 信任你的 Apple ID 开发者证书。
6. 免费 Apple ID 签名的有效期是 7 天，过期后重新用 Sideloadly 覆盖安装；付费开发者账号有效期 1 年。

Bundle ID 固定为 `cc.novelia.reader.ios`，与 Android 的 `cc.novelia.reader` 不冲突。Sideloadly 的 “Change bundle ID” 可以留空；如果同一台设备曾用其他 Apple ID 签过不同 bundle id，覆盖安装时可能需要先删除旧版（会清掉应用内书库，请先导出备份）。

## AltStore / AltServer 自签安装

1. 电脑安装 AltServer（Windows/macOS），手机安装 AltStore（通过 AltServer 安装）。
2. 把 `NoveliaReader-unsigned.ipa` 传到手机，或在 AltStore 的 My Apps 页面点左上角 `+` 选择 IPA（电脑端也可直接拖入 AltServer 图标）。
3. 输入 Apple ID 与密码完成签名，AltStore 会安装并接管刷新。
4. 开启 AltStore 后台刷新后，免费账号每 6–7 天自动重签，无需重复手动安装。
5. 免费账号同时最多保留 3 个 AltStore 侧载应用、10 个 App ID（含 AltStore 本身），额度满时先删除旧应用。

## 已知限制（与 Android 的差异）

- **未签名 IPA**：本工程不配置证书与描述文件，产物只能自签；企业证书/App Store 需另行配置 `DEVELOPMENT_TEAM` 与签名。
- **后台下载**：iOS 不提供 Android 前台服务。App 在前台时下载正常；退到后台会被系统挂起，回到前台时 `DownloadManager.resumeInterrupted()` 会自动续跑未完成章节（已下载章节不重复下载）。App 被手动上划杀死则下次打开后同样从 `state.json` 续跑。
- **安装更新**：侧载 App 不能像 Android 那样调起安装器。`updateInfo` 读取同一份 `update.json`，但只有当清单里出现 `ipaUrl`（可选 `ipaSha256`）时才提示更新；`installUpdate` 下载并校验 IPA 后弹出系统分享面板，由用户交给 AltStore 或存到“文件”。未加 `ipaUrl` 前，iOS 端保持静默不提示更新。
- **导出/导入**：Android 用 SAF 选择文件夹/文件；iOS 用系统分享面板（可“存储到文件”、AirDrop 等）和 DocumentPicker。`exportBooks` 多本导出返回 `saved:N`，取消返回错误“已取消”。
- **音量键翻页**：iOS 不向第三方 App 暴露硬件音量键事件。当前用 `AVAudioSession` 监听 `outputVolume` 实现（阅读页开启音量翻页时生效），可能影响其他 App 的音频输出；若发现异常可在阅读设置里关闭，不影响触屏翻页。
- **隐私遮罩**：Android 用 `FLAG_SECURE` 禁止截屏/最近任务预览；iOS 没有同等 API，改为 App 失活时显示纯色遮罩（仅在设置 PIN 且“隐藏最近任务”开启时），截屏本身无法阻止。
- **openWeb 白名单**：与 Android `Bridge.java` 保持一致，只允许打开 `https://*.novelia.cc`；前端里指向 `books.fishhawk.top` 的 openWeb 调用在两端都会被忽略（这是现状，不是 iOS 新增限制）。
- **TLS/网络**：全部业务请求走原生 `ApiClient`（支持 HTTP/SOCKS 代理与中转加速），不依赖 WKWebView 的 CORS。前端里少量直接 `fetch`（在线统计、心跳、反馈）从 `file://` 页面发出，WebView 已开启 file URL 通用访问；若被目标站 CORS 拒绝，会像 Android 一样静默降级。
- **数据迁移**：iOS 与 Android 的数据目录互相独立，不直接互通。可用应用内“备份与恢复”导出 JSON 迁移书架/进度/设置；已下载章节和本地导入书籍需在 iOS 重新下载或导入。
- **WenkuEngine**：已按 `Wenku.java` 逐段移植（EPUB ZIP 解析、ruby 还原、图片内嵌 data URI、翻译引擎顺序回退、日文原版兜底、TXT/SRT 导入）。需用真实 EPUB 样本在真机回归验证。

## 版本发布时同步

与 Android 一样，发布新版本时需要同步：

1. `ios/NoveliaReader/Info.plist` 的 `CFBundleShortVersionString` / `CFBundleVersion`
2. `ios/NoveliaReader/Support.swift` 的 `NOVELIA_APP_VERSION` / `NOVELIA_BUNDLE_VERSION`
3. `ios/project.yml` 的 `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION`
4. 如需 iOS 更新弹窗，在 `docs/update.json` 增加 `ipaUrl`、`ipaSha256`，并保证 `versionCode` 大于当前 `CFBundleVersion`

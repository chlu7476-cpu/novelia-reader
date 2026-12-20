# Swift 桥接实现清单与优先级

对应 Android `cc.novelia.reader.Bridge` 的全部 62 个 `@JavascriptInterface` 方法（含 2 个 `requestTurnstile` 重载）。本清单同时记录实现位置、优先级、当前状态与平台差异。

## 传输层

- **同步方法**：`ios-shim.js` 调 `window.prompt('__novelia_bridge__', JSON)`；`ViewController` 的 `WKUIDelegate` 拦截 prompt（不弹系统输入框），交给 `Bridge.handleSync` 同步返回 `{"ok":true,"v":...}`。请求带每启动随机 nonce，非法页面/无 nonce 一律返回 `nil`。
- **异步方法（首参为 id）**：`ios-shim.js` 用 `window.webkit.messageHandlers.native.postMessage({m,a,n})`；`Bridge` 在并发队列执行后通过 `evaluateJavaScript("window.NativeBridge.resolve(id,status,body)")` 回调，与 Android 前端协议完全一致。
- **可信页面校验**：与 Android `denyUntrusted` 相同，`api/forum/forumRequest/forumRegister/authRegister/authLogin/forumLogin/importLocalBook/exportBooks/exportBook/exportBase64/exportBackup/importBackup` 在非打包页面返回 403「页面来源不可信」；`download` 非可信返回空字符串。

## 方法清单

状态说明：
- ✅ 已实现：逻辑与 Android 对齐，待在 macOS/真机做首次完整回归
- 🟡 已实现但平台机制不同：功能可用，交互/行为有说明
- 🔬 已移植待样本验证：代码已完整移植，需用真实样本回归

### P0 — 基础同步（shim 每次启动就会调用）

- ✅ `version()` → `Bridge.swift` / `Bundle CFBundleShortVersionString`（2.0.15）
- ✅ `versionCode()` → `Bridge.swift` / `Bundle CFBundleVersion`（125）
- ✅ `authInfo()` → `ApiClient.authInfo()`（JWT 解析、过期清理、`canR18`/`ageDays`）
- ✅ `authLogout()` → `ApiClient.logout()`
- ✅ `proxyGet()` / `proxySet(mode, host, port)` → `ApiClient.proxyInfo/setProxy`（UserDefaults + URLSession `connectionProxyDictionary`，支持 HTTP/SOCKS）
- ✅ `relayGet()` / `relaySet(mode)` → `ApiClient.relayMode/setRelayMode`
- ✅ `isWifi()` → `NetworkStatus`（`NWPathMonitor`，wifi/有线）
- ✅ `key(provider, novel)` → `Store.key`（字符过滤与 110 长度上限一致）
- ✅ `meta(key)` → `Store.metaJson`（meta + state 合并字段一致）
- ✅ `localChapter(key, index)` → `Store.readChapter`（`c00000.json` 命名一致）
- ✅ `downloads()` → `Store.listJson`（跳过 source=wenku，按 updatedAt 倒序）
- ✅ `storage()` → `Store.storage`（已用字节 + 可用容量）
- ✅ `saveForumToken(token)` / `loadForumToken()` → UserDefaults `forum.token`
- ✅ `privacyInfo()` / `privacySetPin(pin)` / `privacyVerify(pin)` / `privacyClear(pin)` / `privacyHideRecents(value)` → `Privacy.swift`（加盐 SHA-256，格式校验与返回文案一致）
- ✅ `copyText(text)` → `UIPasteboard`
- ✅ `toast(text)` → `ViewController.showToast`（底部浮层，2 秒淡出）
- ✅ `setDark(bool)` → `ViewController.applyDark`（背景色、状态栏样式、界面风格）
- ✅ `setBrightness(value)` → `ViewController.setBrightness`（≤0 恢复系统亮度，否则 0.05–1.0）
- ✅ `keepScreenOn(bool)` → `UIApplication.isIdleTimerDisabled`
- ✅ `setVolumePaging(enabled)` → 🟡 `AVAudioSession.outputVolume` KVO 模拟（见已知差异）
- ✅ `speak(text)` / `stopSpeak()` → `AVSpeechSynthesizer`，1800 字分块并按 `。！？` 断句，`AVAudioSession.playback`
- ✅ `openWeb(url)` → `SFSafariViewController`，白名单与 Android 相同（仅 `https://*.novelia.cc`）
- ✅ `openExternal(url)` → `UIApplication.open`
- ✅ `share(text)` → `UIActivityViewController`
- ✅ `requestNotifications()` → `UNUserNotificationCenter` 申请通知权限（下载完成本地通知）
- ✅ `exit()` → `exit(0)`

### P0 — 网络与账号（异步）

- ✅ `api(id, path)` → `ApiClient.get`：仅允许 `novel*` / `wenku*`；含直连→`n.novelia.cc` 回退→中转（worker/legacy/jina）完整逻辑
- ✅ `testProxy(id)` → `ApiClient.test`（返回 ok/ms/route/message/sample）
- ✅ `authLogin(id, username, password)` → `ApiClient.login`（auth 服务、JWT 校验、Set-Cookie 保存、relay 候选）
- ✅ `authOtp(id, email, token)` → `ApiClient.requestOtp`
- ✅ `authRegister(id, username, password, email, otp)` → `ApiClient.register`
- ✅ `thread` 相关：`forum(id, path)`（仅 `external/comment/novel/`）、`commentSend(id, subjectKey, content, rootId)`（`web-` 前缀、4000 字上限、forum postJson）
- ✅ `forumRequest(id, method, path, body, token)` → `ForumClient.request`（仅 `post/`、`category/`，GET/POST，relay 候选）
- ✅ `forumLogin(id, username, password)` → `ForumClient.login`
- ✅ `forumOtp(id, email, token)` → `ForumClient.requestOtp`
- ✅ `forumRegister(id, username, password, email, otp)` → `ForumClient.register`
- ✅ `requestTurnstile(id)` / `requestTurnstile(id, app)` → `TurnstileViewController`（加载 `auth.novelia.cc/register?app=…&theme=dark`，0.8 秒轮询 `turnstile.getResponse()`，≤2048 字符返回，取消返回「已取消人机验证」）
- ✅ `usageCount(id)` → `Usage.count`（同 abacus 命名空间）

### P1 — 下载、本地存储、导出、备份

- ✅ `download(provider, novelId, limit, start, end)` / `pause(key)` / `resume(provider, novelId, limit, start, end)` / `remove(key)` / `clearAll()` → `DownloadManager`：
  - 详情字段、`toc`、`author` 拼接、`downloadable` 统计与 `DownloadService.java` 一致
  - 范围/上限计算、跳过已存在章节、并发 worker（中转 3 / 直连 8）、单章 3 次重试、连续 5 次错误中止
  - `state.json` 字段（status/done/bytes/limit/downloadable/target/rangeStart/rangeEnd/error/startedAt/finishedAt/updatedAt）一致
  - 暂停/取消标记语义一致；前台恢复 `resumeInterrupted()` 续跑 `status=downloading` 的任务
- ✅ `exportBook(id, provider, novel, format)` / `exportBooks(id, itemsJson, format)` → `BookExporter`（TXT 带 BOM；EPUB 3 的 mimetype 首项 stored、container/opf/nav/ncx/style/chN.xhtml 结构与 Android 一致；引擎段落选择顺序 sakura/gpt/youdao/baidu→zhParagraphs→paragraphs 一致）；iOS 用系统分享面板落盘，返回 `saved` / `saved:N[,failed:M]` / 「已取消」
- ✅ `exportBase64(id, base64, filename, mime)` → 解码写入 cache/exports 后分享
- ✅ `exportBackup(id, json, filename)` → 写入 JSON 文件后分享
- ✅ `importBackup(id)` → DocumentPicker 读取 JSON（8 MB 上限），返回文本由前端校验恢复
- ✅ `importLocalBook(id)` → 多选 DocumentPicker（epub/txt/srt/plain/data），调用 `WenkuEngine.importLocal`，返回 meta 数组；取消返回「已取消」
- ✅ `updateInfo(id)` → `UpdateManager.check`（同清单 URL 与缓存破坏参数；**仅当清单含 `ipaUrl` 且 versionCode 更大时 `hasUpdate=true`**，避免把 Android APK 当更新推送）
- 🟡 `installUpdate(id, url, sha)` → 校验 HTTPS 主机白名单 + SHA-256，下载 IPA 到 cache 后弹分享面板交给 AltStore/文件（iOS 无法由 App 自行安装 IPA）
- ✅ `wenkuPrepare(id, novelId, volumeId, translator)` → `WenkuEngine.prepare` 🔬：
  - 缓存键 = `Store.key("wenku", sha256(novelId|volumeId|translator).prefix(24))`，`parserVersion=6`
  - 译文引擎顺序（请求引擎优先，按各引擎计数排序）、`zh`/`zh-jp` 两种 mode、未翻译检测（假名占比 ≥ 50%）后保留原文兜底、全部失败后直接下载 `/files-wenku/<novel>/<volume>`
  - 生成的 meta（`providerId/source/volumeId/translator/requestedTranslator/translated/originalOnly/note/fallbackTranslator/titleJp/titleZh/author/total/downloadable/createdAt/toc/_key`）与章节 JSON（`paragraphs` + 四个引擎段落字段）与 Android 字段一致
  - EPUB 解析：ZIP 中央目录 + raw deflate 解压（Compression 框架）、`container.xml`→OPF→manifest/spine、nav.xhtml/NCX 章节标题、跳过 cover/colophon/titlepage/caution/navigation/toc、跨文件续章合并、纯图片章节合并、front matter 过滤、ruby→`（注音）`、图片转 data URI、HTML 实体与数字实体解码、GB18030 文本兜底
  - 本地导入 `.txt`（章节标题正则）与 `.srt`（时间轴过滤）同样已实现

### P1 — 工程与其他 Android 模块对应

- ✅ `Bridge.java` → `Bridge.swift`（同步/异步分发、可信页面、错误状态码映射）
- ✅ `ApiClient.java` → `ApiClient.swift`（全部常量、relayTargetAllowed、tokenFor、relayCandidates、JWT 刷新、login/register/otp、get/getBytes/postJson、test）
- ✅ `ForumClient.java` → `ForumClient.swift`
- ✅ `Store.java` → `Store.swift`（Application Support/novels/<key>/，原子写入）
- ✅ `Privacy.java` → `Privacy.swift`
- ✅ `DownloadService.java` → `DownloadManager.swift`
- ✅ `BookExporter.java` → `BookExporter.swift` + `Zip.swift`（ZipWriter 全 stored；mimetype 首项）
- ✅ `Wenku.java` → `WenkuEngine.swift` + `Zip.swift`（ZipArchive）
- ✅ `UpdateManager.java` → `UpdateManager.swift`
- ✅ `Usage.java` → `Usage.swift`
- ✅ `TurnstileActivity.java` → `TurnstileViewController.swift`
- ✅ `MainActivity.java`（WebView 配置、URL 白名单、trustedPage、insets 注入 `--sat/--sab/--sal/--sar`、深浅色、亮度、常亮、TTS、隐私遮罩、返回键代理）→ `AppDelegate.swift` + `ViewController.swift`：
  - 返回键策略：WebView 内 `App.handleBack / ReaderApp.handleBack` 由页面自身处理；iOS 使用系统边缘返回手势 + 页面内返回按钮（无硬件返回键）
  - `applicationDidBecomeActive` 触发 `App.onResume()`、`DownloadManager.resumeInterrupted()`、重新注入 insets

## 已知平台差异与处理

1. **后台下载**：无 Android 前台服务权限模型；以前台任务 + `resumeInterrupted()` 续跑代替。若后续需要锁屏持续下载，可接入 `BGProcessingTask` 或后台 `URLSession`（需额外工程配置）。
2. **IPA 自更新**：`installUpdate` 改为下载+校验+分享面板，不能直接调起安装器；`updateInfo` 以 `ipaUrl` 字段为开关。
3. **导出目录**：iOS 无目录选择器，统一用分享面板；“存储到文件”可保存到任意目录。
4. **音量键翻页**：用 `AVAudioSession` 输出音量监听，可能影响其他音频；可通过阅读设置关闭。
5. **隐藏最近任务**：用失活遮罩代替 `FLAG_SECURE`，不能阻止截屏。
6. **openWeb**：白名单与 Android 源码保持一致（仅 `*.novelia.cc`），`books.fishhawk.top` 的调用在两端都被忽略；若要放开需同时改 Android `Bridge.java` 与 iOS `ViewController.openWebURL`。

## 下一步

1. **CI 首次编译与修正**：在 GitHub Actions `iOS Unsigned IPA` 上跑通 `xcodegen + xcodebuild`，根据 `ios-build-log` 修复编译告警/错误；本机（Linux/proot）无 Swift 工具链，尚未实际编译验证。
2. **真机回归清单**（Sideloadly 安装后）：
   - 首页/搜索/文库/详情/书架（`api`、`nativeKey`）
   - 登录、注册、邮箱验证码、Turnstile、退出、SSO Cookie 续期（`authLogin/authRegister/authOtp/requestTurnstile/authInfo/authLogout`）
   - 论坛列表、帖子、发评论、论坛登录/注册/OTP（`forum*`、`commentSend`）
   - 下载整本/范围/暂停/继续/取消/删除/清空，杀掉进程后重开续跑（`download/pause/resume/remove/clearAll/downloads/storage`）
   - 离线阅读（`meta/localChapter`）、阅读设置、亮度、常亮、TTS、音量翻页
   - 导出单本/多本 TXT+EPUB，用另一阅读器打开检查目录和正文；导出/导入备份
   - 本地导入 EPUB（含 ruby/插图）、TXT、SRT；文库 4 个翻译引擎 + 日文原版兜底（`wenkuPrepare`、`importLocalBook`）
   - 隐私 PIN、隐藏最近任务遮罩、深浅色切换、旋转/安全区
   - 代理（HTTP/SOCKS）、中转模式切换（自动/强制/关闭）、`testProxy`
3. **Wenku/下载二阶段加固**：
   - 用 10+ 本真实 EPUB（EPUB2/EPUB3、ZIP64 检测、多 spine、NCX/nav、注音、竖排、插图）比对 Android 与 iOS 的章数、标题和段落文本
   - 若遇到 ZIP64 或异常压缩流，补 ZIP64 分支与错误提示
   - 下载任务接入后台保活（可选 `BGProcessingTask`），完善系统通知文案与点击跳转
4. **发布流程**：
   - 在 `docs/update.json` 增加 `ipaUrl`、`ipaSha256`（并让 Actions 构建后可选自动上传 IPA 到 Release/Pages，需另行确认后再开启自动提交）
   - `docs/index.html` 增加 iOS 自签下载说明
5. **安全增强（可选）**：把 `auth.token`、`auth.cookies`、论坛 token 从 UserDefaults 迁移到 Keychain；下载书籍目录加入 iCloud 备份排除（类似 Android 私有目录不对外可见）。

## 变更约束记录

- 未修改 `/root/workspace/src/NoveliaReader` 下任何 Android 源码或前端资源
- 未改动 `keystore/novelia.jks`、`PRIVATE.md` 或任何密钥文件
- 未执行 git commit / push / 发布
- 所有新增文件都在 `ios/` 与 `.github/workflows/ios.yml`

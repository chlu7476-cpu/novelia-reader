package cc.novelia.reader;

import android.app.Activity;
import android.content.Intent;
import android.content.ClipData;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.DocumentsContract;
import android.speech.tts.TextToSpeech;
import android.util.Log;
import android.view.Display;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;

public class MainActivity extends Activity {
    private static final String TAG = "NoveliaReader";
    private static final String START_URL = "file:///android_asset/www/index.html";
    private WebView webView;
    private boolean dark = false;
    private boolean readerMode = false;
    private volatile boolean volumePaging = false;
    private int insetTop = 0, insetBottom = 0, insetLeft = 0, insetRight = 0;
    private Bridge bridge;
    private static final int REQ_EXPORT_BACKUP = 901;
    private static final int REQ_IMPORT_BACKUP = 902;
    private static final int REQ_EXPORT_BOOK = 903;
    private static final int REQ_EXPORT_FOLDER = 904;
    private static final int REQ_IMPORT_LOCAL = 905;
    private static final int REQ_TURNSTILE = 906;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private String pendingExportId;
    private String pendingExportData;
    private String pendingImportId;
    private String pendingBookId;
    private File pendingBookFile;
    private String pendingBookMime;
    private String pendingFolderId;
    private java.util.ArrayList<File> pendingFolderFiles;
    private int pendingFolderPreFailed = 0;
    private String pendingLocalImportId;
    private String pendingTurnstileId;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(0xFFF5F5F5);
        configure(webView);
        webView.clearCache(true);
        setContentView(webView);
        applyHighRefreshRate();
        setupInsets();
        applyPrivacyFlags();
        initTts();
        boolean systemDark = (getResources().getConfiguration().uiMode
                & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        setDark(systemDark);
        new Thread(() -> cc.novelia.reader.Usage.reportInstall(this)).start();
        webView.loadUrl(START_URL);
    }

    void applyPrivacyFlags() {
        try {
            if (Privacy.hasPin(this) && Privacy.hideRecents(this)) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        } catch (Exception ignored) {}
    }

    /** Request the highest refresh rate mode at the current resolution so WebView renders up to 120Hz. */
    private void applyHighRefreshRate() {
        try {
            Display display = getWindowManager().getDefaultDisplay();
            Display.Mode current = display.getMode();
            Display.Mode best = current;
            float bestRate = current.getRefreshRate();
            for (Display.Mode m : display.getSupportedModes()) {
                if (m.getPhysicalWidth() == current.getPhysicalWidth()
                        && m.getPhysicalHeight() == current.getPhysicalHeight()
                        && m.getRefreshRate() > bestRate + 0.01f) {
                    best = m;
                    bestRate = m.getRefreshRate();
                }
            }
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.preferredDisplayModeId = best.getModeId();
            lp.preferredRefreshRate = best.getRefreshRate();
            getWindow().setAttributes(lp);
            if (Build.VERSION.SDK_INT >= 31) {
                try { getWindow().setFrameRateBoostOnTouchEnabled(true); } catch (Exception ignored) {}
            }
        } catch (Exception ignored) {}
    }

    private void initTts() {
        try {
            tts = new TextToSpeech(this, status -> {
                if (status == TextToSpeech.SUCCESS && tts != null) {
                    try {
                        int r = tts.setLanguage(Locale.CHINESE);
                        if (r == TextToSpeech.LANG_MISSING_DATA || r == TextToSpeech.LANG_NOT_SUPPORTED) {
                            tts.setLanguage(Locale.getDefault());
                        }
                        tts.setSpeechRate(1.0f);
                    } catch (Exception ignored) {}
                    ttsReady = true;
                }
            });
        } catch (Exception e) {
            ttsReady = false;
        }
    }

    void setBrightness(double value) {
        runOnUiThread(() -> {
            try {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.screenBrightness = value <= 0 ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : (float) Math.max(0.05, Math.min(1.0, value));
                getWindow().setAttributes(lp);
            } catch (Exception ignored) {}
        });
    }

    void setKeepScreenOn(boolean on) {
        runOnUiThread(() -> {
            try { if (webView != null) webView.setKeepScreenOn(on); } catch (Exception ignored) {}
        });
    }

    void speakText(String text) {
        runOnUiThread(() -> {
            if (text == null || text.trim().isEmpty()) return;
            if (!ttsReady || tts == null) {
                android.widget.Toast.makeText(this, "系统没有可用的语音引擎", android.widget.Toast.LENGTH_SHORT).show();
                return;
            }
            try {
                tts.stop();
                int max = 1800;
                int i = 0;
                int part = 0;
                while (i < text.length()) {
                    int end = Math.min(text.length(), i + max);
                    // Prefer a sentence boundary near the chunk end.
                    if (end < text.length()) {
                        int cut = Math.max(text.lastIndexOf('。', end), Math.max(text.lastIndexOf('！', end), text.lastIndexOf('？', end)));
                        if (cut > i + max / 2) end = cut + 1;
                    }
                    tts.speak(text.substring(i, end), part == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, null, "novelia-" + part);
                    i = end;
                    part++;
                }
            } catch (Exception ignored) {}
        });
    }

    void stopSpeak() {
        runOnUiThread(() -> { try { if (tts != null) tts.stop(); } catch (Exception ignored) {} });
    }

    private void setupInsets() {
        if (Build.VERSION.SDK_INT < 35 || webView == null) return;
        webView.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            insetTop = bars.top;
            insetBottom = bars.bottom;
            insetLeft = bars.left;
            insetRight = bars.right;
            injectInsets();
            return insets;
        });
        webView.requestApplyInsets();
    }

    private void injectInsets() {
        if (webView == null) return;
        // WindowInsets are physical pixels; CSS px in the WebView viewport are dp.
        float density = getResources().getDisplayMetrics().density;
        if (density <= 0) density = 1f;
        int top = Math.round(insetTop / density);
        int bottom = Math.round(insetBottom / density);
        int left = Math.round(insetLeft / density);
        int right = Math.round(insetRight / density);
        String js = "(function(){var s=document.documentElement.style;"
                + "s.setProperty('--sat','" + top + "px');"
                + "s.setProperty('--sab','" + bottom + "px');"
                + "s.setProperty('--sal','" + left + "px');"
                + "s.setProperty('--sar','" + right + "px');"
                + "})();";
        try { webView.evaluateJavascript(js, null); } catch (Exception ignored) {}
    }

    private void configure(WebView w) {
        w.setLayerType(View.LAYER_TYPE_HARDWARE, null);
        w.setOverScrollMode(View.OVER_SCROLL_NEVER);
        w.setVerticalScrollBarEnabled(false);
        w.setHorizontalScrollBarEnabled(false);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        // 部分 ROM/WebView 在 setAllowFileAccess(false) 下会连 android_asset 一起拦截导致白屏/打不开，
        // 这里恢复本地资源访问；外部页面导航由 shouldOverrideUrlLoading 白名单 + Bridge trustedPage 双重拦截。
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadsImagesAutomatically(true);
        s.setBlockNetworkImage(false);
        s.setDefaultTextEncodingName("UTF-8");
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        if (Build.VERSION.SDK_INT >= 26) {
            s.setSafeBrowsingEnabled(false);
        }
        bridge = new Bridge(this, w);
        w.addJavascriptInterface(bridge, "Native");
        w.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request == null || request.getUrl() == null) return true;
                String raw = request.getUrl().toString();
                String scheme = request.getUrl().getScheme();
                // 仅允许打包的资产页面（index/reader/home 等），且路径不能穿越。
                if ("file".equals(scheme) && raw.startsWith("file:///android_asset/www/") && !raw.contains("..")) return false;
                if ("about".equals(scheme) && raw.startsWith("about:blank")) return false;
                try {
                    URL u = new URL(raw);
                    if ("n.novelia.cc".equals(u.getHost()) || "books.fishhawk.top".equals(u.getHost())) {
                        return true;
                    }
                } catch (Exception ignored) {}
                try {
                    android.content.Intent i = new android.content.Intent(
                            android.content.Intent.ACTION_VIEW, request.getUrl());
                    i.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                boolean ok = url != null && url.startsWith("file:///android_asset/www/") && !url.contains("..");
                if (bridge != null) bridge.setTrustedPage(ok);
                if (ok || (url != null && url.startsWith("about:blank"))) return;
                try { view.stopLoading(); } catch (Exception ignored) {}
                try { if (url == null || !url.equals(START_URL)) view.loadUrl(START_URL); } catch (Exception ignored) {}
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                boolean ok = url != null && url.startsWith("file:///android_asset/www/") && !url.contains("..");
                if (bridge != null) bridge.setTrustedPage(ok);
                readerMode = url != null && url.contains("/reader.html");
                injectInsets();
                setDark(dark);
            }
        });
        w.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                if (cm != null) Log.d(TAG, cm.message() + " @" + cm.lineNumber());
                return true;
            }
        });
        w.setLongClickable(true);
        w.setOnLongClickListener(v -> false);
    }

    private boolean isReaderPage() {
        try {
            String url = webView == null ? null : webView.getUrl();
            return url != null && url.contains("reader.html");
        } catch (Exception e) {
            return false;
        }
    }

    void setVolumePaging(boolean enabled) {
        volumePaging = enabled;
    }

    private void turnPageByVolume(int code) {
        if (webView == null) return;
        try {
            webView.requestFocus();
            int dir = code == KeyEvent.KEYCODE_VOLUME_UP ? -1 : 1;
            webView.evaluateJavascript("window.ReaderApp&&ReaderApp.turnPage(" + dir + ");", null);
        } catch (Exception ignored) {}
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        if (volumePaging && isReaderPage() && (code == KeyEvent.KEYCODE_VOLUME_UP || code == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) turnPageByVolume(code);
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (volumePaging && isReaderPage() && (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            if (event.getRepeatCount() == 0) turnPageByVolume(keyCode);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public boolean onKeyUp(int keyCode, KeyEvent event) {
        if (volumePaging && isReaderPage() && (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN)) {
            return true;
        }
        return super.onKeyUp(keyCode, event);
    }

    public void setDark(boolean value) {
        dark = value;
        int bg = value ? 0xFF111312 : 0xFFF5F5F5;
        runOnUiThread(() -> {
            try {
                getWindow().setStatusBarColor(bg);
                getWindow().setNavigationBarColor(bg);
                int flags = getWindow().getDecorView().getSystemUiVisibility();
                if (value) {
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                } else {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                }
                getWindow().getDecorView().setSystemUiVisibility(flags);
                if (Build.VERSION.SDK_INT >= 30) {
                    WindowInsetsController c = getWindow().getInsetsController();
                    if (c != null) {
                        c.setSystemBarsAppearance(value ? 0 : WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS,
                                WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS);
                    }
                }
                if (webView != null) webView.setBackgroundColor(bg);
                getWindow().getDecorView().setBackgroundColor(bg);
            } catch (Exception ignored) {}
        });
    }

    void startExportBackup(String id, String json, String filename) {
        if (json == null) { if (bridge != null) bridge.deliver(id, 0, "备份内容为空"); return; }
        pendingExportId = id;
        pendingExportData = json;
        try {
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("application/json");
            i.putExtra(Intent.EXTRA_TITLE, filename == null || filename.trim().isEmpty()
                    ? "Novelia-Backup.json" : filename.trim());
            startActivityForResult(i, REQ_EXPORT_BACKUP);
        } catch (Exception e) {
            pendingExportId = null;
            pendingExportData = null;
            if (bridge != null) bridge.deliver(id, 0, "无法打开文件选择器");
        }
    }

    void startTurnstile(String id, String app) {
        pendingTurnstileId = id;
        try {
            Intent intent = new Intent(this, TurnstileActivity.class);
            intent.putExtra("app", app == null || app.isEmpty() ? "f" : app);
            startActivityForResult(intent, REQ_TURNSTILE);
        } catch (Exception e) {
            pendingTurnstileId = null;
            if (bridge != null) bridge.deliver(id, 0, "无法打开人机验证");
        }
    }

    void startImportLocalBook(String id) {
        pendingLocalImportId = id;
        try {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                    "application/epub+zip", "text/plain", "application/x-subrip", "text/srt", "application/octet-stream"
            });
            startActivityForResult(i, REQ_IMPORT_LOCAL);
        } catch (Exception e) {
            pendingLocalImportId = null;
            if (bridge != null) bridge.deliver(id, 0, "无法打开文件选择器");
        }
    }

    void startExportFolder(String id, java.util.ArrayList<File> files) {
        startExportFolder(id, files, 0);
    }

    void startExportFolder(String id, java.util.ArrayList<File> files, int preFailed) {
        if (files == null || files.isEmpty()) {
            if (bridge != null) bridge.deliver(id, 0, "没有可导出的文件");
            return;
        }
        pendingFolderId = id;
        pendingFolderFiles = files;
        pendingFolderPreFailed = Math.max(0, preFailed);
        try {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            startActivityForResult(i, REQ_EXPORT_FOLDER);
        } catch (Exception e) {
            pendingFolderId = null;
            pendingFolderFiles = null;
            pendingFolderPreFailed = 0;
            if (bridge != null) bridge.deliver(id, 0, "无法打开文件夹选择器");
        }
    }

    /** Write base64-encoded bytes to cache then launch the system save dialog (for hot-updated exporters). */
    void startExportBase64(String id, String base64, String filename, String mime) {
        try {
            byte[] data = android.util.Base64.decode(base64 == null ? "" : base64, android.util.Base64.DEFAULT);
            File dir = new File(getCacheDir(), "exports");
            if (!dir.exists()) dir.mkdirs();
            String safe = filename == null ? "Novelia.txt" : filename.replaceAll("[\\/:*?\"<>|\r\n]+", "_").trim();
            if (safe.isEmpty()) safe = "Novelia.txt";
            File f = new File(dir, safe);
            try (java.io.FileOutputStream fos = new java.io.FileOutputStream(f)) { fos.write(data); }
            String m = mime == null || mime.trim().isEmpty() ? "application/octet-stream" : mime;
            startExportFile(id, f, safe, m);
        } catch (Exception e) {
            if (bridge != null) bridge.deliver(id, 0, e.getMessage() == null ? "导出失败" : e.getMessage());
        }
    }

    void startExportFile(String id, File file, String filename, String mime) {
        if (file == null || !file.isFile()) {
            if (bridge != null) bridge.deliver(id, 0, "导出文件不存在");
            return;
        }
        pendingBookId = id;
        pendingBookFile = file;
        pendingBookMime = mime == null || mime.isEmpty() ? "application/octet-stream" : mime;
        try {
            Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType(pendingBookMime);
            i.putExtra(Intent.EXTRA_TITLE, filename == null ? file.getName() : filename);
            startActivityForResult(i, REQ_EXPORT_BOOK);
        } catch (Exception e) {
            pendingBookId = null;
            pendingBookFile = null;
            if (bridge != null) bridge.deliver(id, 0, "无法打开文件选择器");
        }
    }

    void startImportBackup(String id) {
        pendingImportId = id;
        try {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
            startActivityForResult(i, REQ_IMPORT_BACKUP);
        } catch (Exception e) {
            pendingImportId = null;
            if (bridge != null) bridge.deliver(id, 0, "无法打开文件选择器");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_EXPORT_BACKUP) {
            String id = pendingExportId;
            String json = pendingExportData;
            pendingExportId = null;
            pendingExportData = null;
            if (id == null || bridge == null) return;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                bridge.deliver(id, 0, "已取消");
                return;
            }
            try {
                Uri uri = data.getData();
                OutputStream out = getContentResolver().openOutputStream(uri, "wt");
                if (out == null) throw new Exception("无法写入文件");
                out.write(json.getBytes(StandardCharsets.UTF_8));
                out.flush();
                out.close();
                bridge.deliver(id, 200, "saved");
            } catch (Exception e) {
                bridge.deliver(id, 0, e.getMessage() == null ? "导出失败" : e.getMessage());
            }
        } else if (requestCode == REQ_TURNSTILE) {
            String id = pendingTurnstileId;
            pendingTurnstileId = null;
            if (id == null || bridge == null) return;
            if (resultCode == RESULT_OK && data != null) {
                String token = data.getStringExtra("token");
                bridge.deliver(id, 200, token == null ? "" : token);
            } else bridge.deliver(id, 0, "已取消人机验证");
        } else if (requestCode == REQ_IMPORT_LOCAL) {
            String id = pendingLocalImportId;
            pendingLocalImportId = null;
            if (id == null || bridge == null) return;
            if (resultCode != RESULT_OK || data == null) {
                bridge.deliver(id, 0, "已取消");
                return;
            }
            java.util.ArrayList<Uri> uris = new java.util.ArrayList<>();
            if (data.getClipData() != null) {
                ClipData clip = data.getClipData();
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri u = clip.getItemAt(i).getUri();
                    if (u != null) uris.add(u);
                }
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
            if (uris.isEmpty()) { bridge.deliver(id, 0, "没有选择文件"); return; }
            new Thread(() -> {
                try {
                    org.json.JSONArray arr = BookImporter.importFiles(this, uris);
                    bridge.deliver(id, 200, arr.toString());
                } catch (Exception e) {
                    bridge.deliver(id, 0, e.getMessage() == null ? "导入失败" : e.getMessage());
                }
            }).start();
        } else if (requestCode == REQ_EXPORT_FOLDER) {
            String id = pendingFolderId;
            java.util.ArrayList<File> files = pendingFolderFiles;
            pendingFolderId = null;
            pendingFolderFiles = null;
            if (id == null || bridge == null) return;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                bridge.deliver(id, 0, "已取消");
                return;
            }
            int ok = 0, fail = pendingFolderPreFailed;
            pendingFolderPreFailed = 0;
            try {
                Uri tree = data.getData();
                Uri parent = tree;
                try { parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree)); } catch (Exception ignored) {}
                HashMap<String, Integer> usedNames = new HashMap<>();
                for (File file : files) {
                    InputStream in = null;
                    OutputStream out = null;
                    try {
                        String mime = file.getName().endsWith(".epub") ? "application/epub+zip" : "text/plain";
                        String display = file.getName();
                        int dot = display.lastIndexOf('.');
                        String base = dot > 0 ? display.substring(0, dot) : display;
                        String ext = dot > 0 ? display.substring(dot) : "";
                        Integer seen = usedNames.get(display);
                        if (seen == null) usedNames.put(display, 1);
                        else { usedNames.put(display, seen + 1); display = base + " (" + (seen + 1) + ")" + ext; }
                        Uri doc;
                        try { doc = DocumentsContract.createDocument(getContentResolver(), parent, mime, display); }
                        catch (Exception e) { doc = DocumentsContract.createDocument(getContentResolver(), tree, mime, display); }
                        if (doc == null) { fail++; continue; }
                        in = new FileInputStream(file);
                        out = getContentResolver().openOutputStream(doc, "wt");
                        if (out == null) { fail++; continue; }
                        byte[] buf = new byte[8192]; int n;
                        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                        out.flush();
                        ok++;
                    } catch (Exception e) { fail++; }
                    finally {
                        try { if (in != null) in.close(); } catch (Exception ignored) {}
                        try { if (out != null) out.close(); } catch (Exception ignored) {}
                    }
                }
                bridge.deliver(id, 200, "saved:" + ok + (fail > 0 ? ",failed:" + fail : ""));
            } catch (Exception e) {
                bridge.deliver(id, 0, e.getMessage() == null ? "导出失败" : e.getMessage());
            }
        } else if (requestCode == REQ_EXPORT_BOOK) {
            String id = pendingBookId;
            File file = pendingBookFile;
            pendingBookId = null;
            pendingBookFile = null;
            pendingBookMime = null;
            if (id == null || bridge == null) return;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                bridge.deliver(id, 0, "已取消");
                return;
            }
            try {
                Uri uri = data.getData();
                InputStream in = new FileInputStream(file);
                OutputStream out = getContentResolver().openOutputStream(uri, "wt");
                if (out == null) throw new Exception("无法写入文件");
                byte[] buf = new byte[8192]; int n;
                while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
                in.close(); out.flush(); out.close();
                bridge.deliver(id, 200, "saved");
            } catch (Exception e) {
                bridge.deliver(id, 0, e.getMessage() == null ? "导出失败" : e.getMessage());
            }
        } else if (requestCode == REQ_IMPORT_BACKUP) {
            String id = pendingImportId;
            pendingImportId = null;
            if (id == null || bridge == null) return;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                bridge.deliver(id, 0, "已取消");
                return;
            }
            try {
                Uri uri = data.getData();
                InputStream in = getContentResolver().openInputStream(uri);
                if (in == null) throw new Exception("无法读取文件");
                java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                int total = 0;
                while ((n = in.read(buf)) != -1) {
                    total += n;
                    if (total > 8 * 1024 * 1024) throw new Exception("备份文件过大");
                    bos.write(buf, 0, n);
                }
                in.close();
                bridge.deliver(id, 200, new String(bos.toByteArray(), StandardCharsets.UTF_8));
            } catch (Exception e) {
                bridge.deliver(id, 0, e.getMessage() == null ? "读取失败" : e.getMessage());
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (webView == null) {
            super.onBackPressed();
            return;
        }
        String js = "(function(){try{"
                + "if(window.App&&window.App.handleBack&&window.App.handleBack())return true;"
                + "if(window.ReaderApp&&window.ReaderApp.handleBack&&window.ReaderApp.handleBack())return true;"
                + "return false;}catch(e){return false;}})()";
        webView.evaluateJavascript(js, value -> {
            if ("true".equals(value)) return;
            runOnUiThread(() -> {
                if (webView != null && webView.canGoBack()) {
                    String u = webView.getUrl();
                    if (u != null && u.startsWith("file:///android_asset/www/index.html")) {
                        finish();
                    } else {
                        webView.goBack();
                    }
                } else {
                    finish();
                }
            });
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        applyPrivacyFlags();
        applyHighRefreshRate();
        if (webView != null) {
            webView.onResume();
            webView.evaluateJavascript("window.App&&window.App.onResume&&window.App.onResume();", null);
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        try { if (tts != null) { tts.stop(); tts.shutdown(); tts = null; } } catch (Exception ignored) {}
        try {
            if (webView != null) {
                webView.removeJavascriptInterface("Native");
                webView.destroy();
            }
        } catch (Exception ignored) {}
        super.onDestroy();
    }
}

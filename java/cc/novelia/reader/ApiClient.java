package cc.novelia.reader;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPInputStream;

/** Tiny HTTP client for the public Novelia API. All traffic goes through one place so the
 *  optional user proxy (HTTP CONNECT or SOCKS5) also covers reading and downloading. */
final class ApiClient {
    static final String HOST = "books.fishhawk.top";
    static final String API_BASE = "https://" + HOST + "/api/";
    static final String SITE_BASE = "https://" + HOST + "/";
    static final String FALLBACK_HOST = "n.novelia.cc";
    static final String FALLBACK_API_BASE = "https://" + FALLBACK_HOST + "/api/";
    static final String RELAY_HOST = "noveliarelay.dpdns.org";
    static final String LEGACY_RELAY_HOST = "novelia-api.gainful-mantis.workers.dev";
    static final String RELAY_PREFIX = "https://" + RELAY_HOST + "/v1/relay?u=";

    static boolean relayTargetAllowed(URL u) {
        try {
            if (u == null || !"https".equalsIgnoreCase(u.getProtocol()) || u.getUserInfo() != null) return false;
            String host = u.getHost();
            String path = u.getPath();
            if (path == null) return false;
            if ("books.fishhawk.top".equals(host) || "n.novelia.cc".equals(host)) return path.startsWith("/api/") || path.startsWith("/files-wenku/");
            if ("forum.novelia.cc".equals(host)) return path.startsWith("/api/v1/");
            if ("auth.novelia.cc".equals(host)) return path.startsWith("/api/v1/auth/");
            return false;
        } catch (Exception e) { return false; }
    }

    static String workerRelayUrl(String urlText) {
        try {
            URL u = new URL(urlText);
            if (!relayTargetAllowed(u)) return null;
            return RELAY_PREFIX + URLEncoder.encode(urlText, "UTF-8");
        } catch (Exception e) { return null; }
    }

    static boolean isWorkerRelayUrl(String urlText) {
        try {
            URL u = new URL(urlText);
            return RELAY_HOST.equals(u.getHost()) && "/v1/relay".equals(u.getPath());
        } catch (Exception e) { return false; }
    }

    static String tokenFor(Context ctx, String urlText) {
        try {
            URL u = new URL(urlText);
            String host = u.getHost();
            if ("books.fishhawk.top".equals(host) || "n.novelia.cc".equals(host) || "forum.novelia.cc".equals(host)) return authToken(ctx);
            if ((RELAY_HOST.equals(host) || LEGACY_RELAY_HOST.equals(host)) && "/v1/relay".equals(u.getPath())) return authToken(ctx);
        } catch (Exception ignored) {}
        return "";
    }

    static String[] relayCandidates(Context ctx, String urlText) {
        String mode = relayMode(ctx);
        String w = workerRelayUrl(urlText);
        if (w == null || "off".equals(mode)) return new String[]{urlText};
        if ("on".equals(mode)) return new String[]{w, urlText};
        if ("auto".equals(mode) && relayOnly) return new String[]{w, urlText};
        return new String[]{urlText, w};
    }
    private static final String UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 "
                    + "(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 NoveliaReader/1.0";
    private static final int CONNECT_TIMEOUT = 15000;
    private static final int READ_TIMEOUT = 35000;
    private static final int MAX_BODY = 12 * 1024 * 1024;
    private static final String AUTH_PREFS = "auth";
    private static final String AUTH_BASE = "https://auth.novelia.cc";
    private static final String AUTH_COOKIES = "cookies";
    private static final String LAST_REFRESH = "lastRefresh";
    private static volatile boolean relayOnly = false;
    private static volatile String activeBase = API_BASE;

    private ApiClient() {}

    static boolean relayActive() { return relayOnly; }

    static void resetRoute() { relayOnly = false; }

    static String relayMode(Context ctx) {
        return ctx.getSharedPreferences("network", Context.MODE_PRIVATE)
                .getString("relay_mode", "auto");
    }

    static void setRelayMode(Context ctx, String mode) {
        ctx.getSharedPreferences("network", Context.MODE_PRIVATE).edit()
                .putString("relay_mode", mode == null ? "auto" : mode).apply();
        resetRoute();
    }

    static boolean looksJson(String s) {
        if (s == null) return false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == ' ' || c == '\n' || c == '\r' || c == '\t') continue;
            return c == '{' || c == '[';
        }
        return false;
    }

    static class ApiException extends IOException {
        final int status;
        ApiException(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    static Proxy proxy(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences("network", Context.MODE_PRIVATE);
        String mode = sp.getString("proxy_mode", "none");
        if (mode == null || mode.equals("none")) return Proxy.NO_PROXY;
        String host = sp.getString("proxy_host", "").trim();
        int port;
        try {
            port = Integer.parseInt(sp.getString("proxy_port", "0").trim());
        } catch (Exception e) {
            port = 0;
        }
        if (host.isEmpty() || port <= 0 || port > 65535) return Proxy.NO_PROXY;
        Proxy.Type type = mode.equals("socks") ? Proxy.Type.SOCKS : Proxy.Type.HTTP;
        return new Proxy(type, InetSocketAddress.createUnresolved(host, port));
    }

    static synchronized String authToken(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
        String token = sp.getString("token", "");
        if (token == null) token = "";
        boolean needRefresh = token.isEmpty();
        if (!needRefresh) {
            try {
                long exp = jwtPayload(token).optLong("exp", 0);
                if (exp > 0 && exp * 1000L <= System.currentTimeMillis() + 60000L) needRefresh = true;
            } catch (Exception e) {
                // 损坏的 JWT 不能继续沿用：立刻清掉本地 token，再尝试 Cookie 续期
                sp.edit().remove("token").remove("user").apply();
                token = "";
                needRefresh = true;
            }
        }
        if (needRefresh) {
            token = refreshSession(ctx);
            if (token == null || token.isEmpty()) {
                sp.edit().remove("token").remove("user").remove(AUTH_COOKIES).apply();
                return "";
            }
        }
        return token;
    }

    // 原站登录返回的 JWT 很短命，真正的长效凭证是 auth.novelia.cc 的 SSO Cookie。
    // 登录时保存 Set-Cookie，过期时用 Cookie 调 refresh 换新 token，避免反复输密码。
    private static synchronized String refreshSession(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
        String cookies = sp.getString(AUTH_COOKIES, "");
        if (cookies == null || cookies.isEmpty()) return "";
        long now = System.currentTimeMillis();
        if (now - sp.getLong(LAST_REFRESH, 0) < 60000L) return "";
        sp.edit().putLong(LAST_REFRESH, now).apply();
        String url = AUTH_BASE + "/api/v1/auth/refresh?app=n";
        for (String target : relayCandidates(ctx, url)) {
            try {
                String body = httpText(ctx, target, "POST", "", null, "https://books.fishhawk.top", cookies, "application/json,text/plain,*/*", true, READ_TIMEOUT);
                String token = body == null ? "" : body.trim();
                if (token.startsWith("\"") && token.endsWith("\"") && token.length() > 2)
                    token = token.substring(1, token.length() - 1);
                if (token.isEmpty()) return "";
                JSONObject info;
                try { info = jwtPayload(token); } catch (Exception e) { sp.edit().remove("token").remove("user").apply(); return ""; }
                String user = info.optString("sub", sp.getString("user", ""));
                sp.edit().putString("token", token).putString("user", user)
                        .putLong("savedAt", System.currentTimeMillis()).apply();
                if (isWorkerRelayUrl(target)) relayOnly = true;
                return token;
            } catch (Exception ignored) {}
        }
        return "";
    }

    private static void saveCookies(Context ctx, HttpURLConnection conn) {
        try {
            Map<String, List<String>> fields = conn.getHeaderFields();
            if (fields == null) return;
            StringBuilder out = new StringBuilder();
            for (Map.Entry<String, List<String>> e : fields.entrySet()) {
                if (e.getKey() == null || !e.getKey().equalsIgnoreCase("Set-Cookie")) continue;
                for (String h : e.getValue()) {
                    if (h == null) continue;
                    int semi = h.indexOf(';');
                    String pair = (semi >= 0 ? h.substring(0, semi) : h).trim();
                    if (pair.isEmpty()) continue;
                    if (out.length() > 0) out.append("; ");
                    out.append(pair);
                }
            }
            if (out.length() > 0) {
                ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).edit()
                        .putString(AUTH_COOKIES, out.toString()).apply();
            }
        } catch (Exception ignored) {}
    }

    static JSONObject jwtPayload(String token) throws Exception {
        String[] parts = token.split("\\.");
        if (parts.length < 2) throw new Exception("无效令牌");
        byte[] raw = Base64.decode(parts[1], Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        return new JSONObject(new String(raw, StandardCharsets.UTF_8));
    }

    static JSONObject authInfo(Context ctx) {
        JSONObject o = new JSONObject();
        try {
            String token = authToken(ctx);
            o.put("loggedIn", !token.isEmpty());
            if (token.isEmpty()) {
                o.put("user", "");
                o.put("canR18", false);
                o.put("ageDays", 0);
                return o;
            }
            JSONObject p = jwtPayload(token);
            long exp = p.optLong("exp", 0);
            long crat = p.optLong("crat", 0);
            long days = crat > 0 ? Math.max(0, (System.currentTimeMillis() / 1000L - crat) / 86400L) : 0;
            o.put("loggedIn", exp == 0 || exp * 1000L > System.currentTimeMillis());
            o.put("user", p.optString("sub", ""));
            o.put("role", p.optString("role", ""));
            o.put("exp", exp);
            o.put("createdAt", crat);
            o.put("ageDays", days);
            o.put("canR18", days >= 30);
        } catch (Exception e) {
            try {
                ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).edit()
                        .remove("token").remove("user").remove(AUTH_COOKIES).apply();
                o.put("loggedIn", false);
                o.put("user", "");
                o.put("canR18", false);
                o.put("ageDays", 0);
                o.put("message", e.getMessage() == null ? "登录状态无效" : e.getMessage());
            } catch (Exception ignored) {}
        }
        return o;
    }

    static void logout(Context ctx) {
        ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).edit().clear().apply();
    }

    private static String httpText(Context ctx, String urlText, String method, String body, String token,
                                   String origin, String cookie, String accept, boolean saveCookies, int readTimeout) throws IOException {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlText);
            conn = (HttpURLConnection) url.openConnection(proxy(ctx));
            conn.setConnectTimeout(CONNECT_TIMEOUT);
            conn.setReadTimeout(readTimeout);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestMethod(method);
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Accept", accept == null ? "application/json,text/plain,*/*" : accept);
            conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,ja;q=0.7");
            conn.setRequestProperty("Accept-Encoding", "gzip");
            conn.setRequestProperty("Connection", "keep-alive");
            if (token != null && !token.isEmpty()) conn.setRequestProperty("Authorization", "Bearer " + token);
            if (origin != null && !origin.isEmpty()) {
                conn.setRequestProperty("Origin", origin);
                conn.setRequestProperty("Referer", origin + "/");
            }
            if (cookie != null && !cookie.isEmpty()) conn.setRequestProperty("Cookie", cookie);
            if ("POST".equals(method) || "PUT".equals(method)) {
                byte[] bytes = (body == null ? "" : body).getBytes(StandardCharsets.UTF_8);
                conn.setDoOutput(true);
                conn.setFixedLengthStreamingMode(bytes.length);
                if (bytes.length > 0) conn.setRequestProperty("Content-Type", "application/json");
                OutputStream out = conn.getOutputStream();
                out.write(bytes);
                out.flush();
                out.close();
            }
            int code = conn.getResponseCode();
            if (saveCookies) saveCookies(ctx, conn);
            InputStream raw = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String text = readAll(raw, conn.getContentEncoding());
            if (code < 200 || code >= 300) {
                String msg = text == null ? "" : text.trim();
                if (msg.length() > 300) msg = msg.substring(0, 300);
                if (msg.isEmpty()) msg = "请求失败（" + code + "）";
                throw new ApiException(code, msg);
            }
            return text == null ? "" : text;
        } catch (ApiException e) {
            throw e;
        } catch (java.net.SocketTimeoutException e) {
            throw new IOException("连接超时，请检查网络", e);
        } catch (javax.net.ssl.SSLException e) {
            throw new IOException("TLS 握手失败，请检查网络", e);
        } catch (java.net.UnknownHostException e) {
            throw new IOException("无法解析域名", e);
        } catch (java.net.ConnectException e) {
            throw new IOException("无法连接服务器，可能被网络屏蔽", e);
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException(e.getMessage() == null ? "请求失败" : e.getMessage(), e);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    static JSONObject login(Context ctx, String username, String password) throws IOException {
        if (username == null || username.trim().isEmpty() || password == null || password.isEmpty()) {
            throw new IOException("请填写用户名和密码");
        }
        JSONObject payload = new JSONObject();
        try {
            payload.put("app", "n");
            payload.put("username", username.trim());
            payload.put("password", password);
        } catch (Exception e) { throw new IOException("登录参数错误"); }
        String url = "https://auth.novelia.cc/api/v1/auth/login";
        IOException last = null;
        for (String target : relayCandidates(ctx, url)) {
            try {
                String body = httpText(ctx, target, "POST", payload.toString(), null, "https://books.fishhawk.top", null, "application/json,text/plain,*/*", true, READ_TIMEOUT);
                String token = body == null ? "" : body.trim();
                if (token.startsWith("\"") && token.endsWith("\"") && token.length() > 2) token = token.substring(1, token.length() - 1);
                if (token.isEmpty()) throw new IOException("登录服务没有返回令牌");
                JSONObject info = jwtPayload(token);
                String user = info.optString("sub", username.trim());
                ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).edit()
                        .putString("token", token).putString("user", user)
                        .putLong("savedAt", System.currentTimeMillis()).apply();
                if (isWorkerRelayUrl(target)) relayOnly = true;
                JSONObject result = authInfo(ctx);
                if (!result.optBoolean("loggedIn", false)) {
                    ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).edit()
                            .remove("token").remove("user").remove(AUTH_COOKIES).apply();
                    throw new IOException("登录令牌无效或已过期");
                }
                result.put("ok", true);
                return result;
            } catch (IOException e) { last = e; } catch (Exception e) { last = new IOException("登录令牌格式异常"); }
        }
        throw last == null ? new IOException("登录失败") : last;
    }

    static String requestOtp(Context ctx, String email, String turnstile) throws Exception {
        if (email == null || !email.contains("@")) throw new IOException("请填写有效邮箱");
        if (turnstile == null || turnstile.isEmpty() || turnstile.length() > 2048) throw new IOException("请先完成人机验证");
        JSONObject payload = new JSONObject();
        payload.put("app", "n");
        payload.put("email", email.trim());
        payload.put("type", "verify");
        payload.put("turnstileToken", turnstile);
        return postAuth(ctx, "https://auth.novelia.cc/api/v1/auth/otp/request", payload);
    }

    static JSONObject register(Context ctx, String username, String password, String email, String otp) throws Exception {
        if (username == null || username.trim().length() < 2 || username.trim().length() > 16) throw new IOException("用户名应为 2–16 个字符");
        if (password == null || password.length() < 8) throw new IOException("密码至少 8 个字符");
        if (email == null || !email.contains("@")) throw new IOException("请填写有效邮箱");
        if (otp == null || !otp.trim().matches("[0-9]{6}")) throw new IOException("验证码应为 6 位数字");
        JSONObject payload = new JSONObject();
        payload.put("app", "n");
        payload.put("username", username.trim());
        payload.put("password", password);
        payload.put("email", email.trim());
        payload.put("otp", otp.trim());
        String body = postAuth(ctx, "https://auth.novelia.cc/api/v1/auth/register", payload);
        String token = body == null ? "" : body.trim();
        if (token.startsWith("\"") && token.endsWith("\"") && token.length() > 2) token = token.substring(1, token.length() - 1);
        if (token.isEmpty()) throw new IOException("注册成功但没有返回登录令牌");
        JSONObject info;
        try { info = jwtPayload(token); } catch (Exception e) { throw new IOException("登录令牌格式异常"); }
        String user = info.optString("sub", username.trim());
        ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).edit()
                .putString("token", token).putString("user", user)
                .putLong("savedAt", System.currentTimeMillis()).apply();
        JSONObject result = authInfo(ctx);
        if (!result.optBoolean("loggedIn", false)) {
            ctx.getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE).edit()
                    .remove("token").remove("user").remove(AUTH_COOKIES).apply();
            throw new IOException("注册返回的令牌无效或已过期");
        }
        result.put("ok", true);
        return result;
    }

    private static String postAuth(Context ctx, String urlText, JSONObject payload) throws IOException {
        IOException last = null;
        for (String target : relayCandidates(ctx, urlText)) {
            try {
                String body = httpText(ctx, target, "POST", payload == null ? "" : payload.toString(), null, "https://books.fishhawk.top", null, "application/json,text/plain,*/*", true, READ_TIMEOUT);
                if (isWorkerRelayUrl(target)) relayOnly = true;
                return body;
            } catch (IOException e) { last = e; }
        }
        throw last == null ? new IOException("请求失败") : last;
    }

    static byte[] getBytes(Context ctx, String path) throws IOException {
        String urlText = path.startsWith("http://") || path.startsWith("https://")
                ? path : activeBase + (path.startsWith("/") ? path.substring(1) : path);
        IOException firstErr = null;
        try {
            return fetchBytes(ctx, urlText);
        } catch (IOException first) {
            firstErr = first;
            if (urlText.startsWith(API_BASE)) {
                String alt = FALLBACK_API_BASE + urlText.substring(API_BASE.length());
                try {
                    byte[] body = fetchBytes(ctx, alt);
                    activeBase = FALLBACK_API_BASE;
                    return body;
                } catch (IOException ignored) {}
            }
            String mode = relayMode(ctx);
            if (!"off".equals(mode)) {
                String finalUrl = urlText.startsWith(API_BASE) ? activeBase + urlText.substring(API_BASE.length()) : urlText;
                String w = workerRelayUrl(finalUrl);
                if (w != null) {
                    try {
                        byte[] body = fetchBytes(ctx, w);
                        if ("auto".equals(mode)) relayOnly = true;
                        return body;
                    } catch (IOException relayErr) {
                        throw new IOException("直连失败：" + first.getMessage() + "；中转也失败：" + relayErr.getMessage(), first);
                    }
                }
            }
        }
        throw firstErr == null ? new IOException("下载失败") : firstErr;
    }

    private static byte[] fetchBytes(Context ctx, String urlText) throws IOException {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlText);
            conn = (HttpURLConnection) url.openConnection(proxy(ctx));
            conn.setConnectTimeout(CONNECT_TIMEOUT);
            conn.setReadTimeout(120000);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Accept", "application/epub+zip,application/octet-stream,text/plain,*/*");
            conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,ja;q=0.7");
            String token = tokenFor(ctx, urlText);
            if (!token.isEmpty()) conn.setRequestProperty("Authorization", "Bearer " + token);
            int code = conn.getResponseCode();
            InputStream raw = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            if (code < 200 || code >= 300) {
                String body = readAll(raw, conn.getContentEncoding());
                String msg = body == null ? "" : body.trim();
                if (msg.length() > 300) msg = msg.substring(0, 300);
                if (msg.isEmpty()) msg = "下载失败（" + code + "）";
                throw new ApiException(code, msg);
            }
            if (raw == null) throw new IOException("下载内容为空");
            InputStream is = raw;
            if (conn.getContentEncoding() != null && conn.getContentEncoding().toLowerCase().contains("gzip")) {
                is = new GZIPInputStream(raw);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream(65536);
            byte[] buf = new byte[8192];
            int n;
            int total = 0;
            while ((n = is.read(buf)) != -1) {
                total += n;
                if (total > 64 * 1024 * 1024) throw new IOException("文件过大");
                out.write(buf, 0, n);
            }
            is.close();
            return out.toByteArray();
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException(e.getMessage() == null ? "下载失败" : e.getMessage(), e);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    static String postJson(Context ctx, String urlText, String jsonBody) throws IOException {
        IOException last = null;
        for (String target : relayCandidates(ctx, urlText)) {
            try {
                String body = httpText(ctx, target, "POST", jsonBody, tokenFor(ctx, target), "https://books.fishhawk.top", null, "application/json,text/plain,*/*", false, READ_TIMEOUT);
                if (isWorkerRelayUrl(target)) relayOnly = true;
                return body == null ? "" : body;
            } catch (IOException e) { last = e; }
        }
        throw last == null ? new IOException("评论请求失败") : last;
    }

    static JSONObject proxyInfo(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences("network", Context.MODE_PRIVATE);
        JSONObject o = new JSONObject();
        try {
            o.put("mode", sp.getString("proxy_mode", "none"));
            o.put("host", sp.getString("proxy_host", ""));
            o.put("port", sp.getString("proxy_port", ""));
        } catch (Exception ignored) {}
        return o;
    }

    static void setProxy(Context ctx, String mode, String host, String port) {
        SharedPreferences.Editor e = ctx.getSharedPreferences("network", Context.MODE_PRIVATE).edit();
        e.putString("proxy_mode", mode == null ? "none" : mode);
        e.putString("proxy_host", host == null ? "" : host.trim());
        e.putString("proxy_port", port == null ? "" : port.trim());
        e.apply();
        resetRoute();
    }

    static String enc(String s) {
        try {
            return URLEncoder.encode(s == null ? "" : s, "UTF-8").replace("+", "%20");
        } catch (Exception e) {
            return "";
        }
    }

    private static String requestDirect(Context ctx, String url) throws IOException {
        try {
            return request(ctx, url);
        } catch (IOException first) {
            if (url.startsWith(API_BASE)) {
                String alt = FALLBACK_API_BASE + url.substring(API_BASE.length());
                try {
                    String body = request(ctx, alt);
                    activeBase = FALLBACK_API_BASE;
                    return body;
                } catch (IOException ignored) {}
            }
            throw first;
        }
    }

    static String get(Context ctx, String path) throws IOException {
        String url = path.startsWith("http://") || path.startsWith("https://")
                ? path : activeBase + (path.startsWith("/") ? path.substring(1) : path);
        String mode = relayMode(ctx);
        if ("on".equals(mode)) {
            relayOnly = true;
            return requestRelay(ctx, url);
        }
        if ("auto".equals(mode) && relayOnly) {
            try {
                return requestRelay(ctx, url);
            } catch (IOException relayError) {
                relayOnly = false;
                return request(ctx, url);
            }
        }
        try {
            String body = requestDirect(ctx, url);
            if ("auto".equals(mode) && url.contains("/api/") && !looksJson(body)) {
                try {
                    String relayed = requestRelay(ctx, url);
                    if (looksJson(relayed)) { relayOnly = true; return relayed; }
                } catch (IOException ignored) {}
            }
            return body;
        } catch (IOException directError) {
            if (!"auto".equals(mode)) throw directError;
            if (directError instanceof ApiException) {
                int code = ((ApiException) directError).status;
                if (code == 404) throw directError;
            }
            try {
                String relayed = requestRelay(ctx, url);
                relayOnly = true;
                return relayed;
            } catch (IOException relayError) {
                throw new IOException("直连失败：" + directError.getMessage()
                        + "；只读加速也失败：" + relayError.getMessage(), directError);
            }
        }
    }

    /** Prefer our own Worker relay; keep r.jina.ai as a last-resort read-only fallback. */
    private static String requestRelay(Context ctx, String target) throws IOException {
        IOException workerErr = null;
        String w = workerRelayUrl(target);
        if (w != null) {
            try {
                String raw = request(ctx, w);
                if (!looksJson(raw)) throw new IOException("中转返回了非 JSON 内容");
                return raw;
            } catch (IOException e) { workerErr = e; }
        }
        try {
            String legacy = "https://" + LEGACY_RELAY_HOST + "/v1/relay?u=" + URLEncoder.encode(target, "UTF-8");
            String raw = request(ctx, legacy);
            if (looksJson(raw)) return raw;
        } catch (Exception ignored) {}
        try {
            String raw = request(ctx, "https://r.jina.ai/" + target);
            int idx = raw.lastIndexOf("Markdown Content:");
            if (idx >= 0) raw = raw.substring(idx + "Markdown Content:".length());
            raw = raw.trim();
            if (!looksJson(raw)) throw new IOException("只读加速返回了非 JSON 内容");
            return raw;
        } catch (IOException jinaErr) {
            if (workerErr != null) throw new IOException("中转失败：" + workerErr.getMessage() + "；只读加速也失败：" + jinaErr.getMessage(), workerErr);
            throw jinaErr;
        }
    }

    static String getSite(Context ctx, String url) throws IOException {
        return request(ctx, url);
    }

    private static String request(Context ctx, String urlText) throws IOException {
        return httpText(ctx, urlText, "GET", null, tokenFor(ctx, urlText), null, null, "application/json,text/plain,*/*", false, READ_TIMEOUT);
    }

    private static String readAll(InputStream in, String encoding) throws IOException {
        if (in == null) return "";
        InputStream is = in;
        if (encoding != null && encoding.toLowerCase().contains("gzip")) {
            is = new GZIPInputStream(in);
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream(8192);
        byte[] buf = new byte[8192];
        int n;
        int total = 0;
        try {
            while ((n = is.read(buf)) != -1) {
                total += n;
                if (total > MAX_BODY) throw new IOException("响应过大");
                out.write(buf, 0, n);
            }
        } finally {
            try { is.close(); } catch (Exception ignored) {}
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    static JSONObject test(Context ctx) {
        JSONObject o = new JSONObject();
        long t0 = System.currentTimeMillis();
        try {
            String body = get(ctx, "novel?page=0&pageSize=1&level=1&provider=syosetu&sort=0");
            long ms = System.currentTimeMillis() - t0;
            o.put("ok", true);
            o.put("ms", ms);
            o.put("route", relayOnly ? "中转加速" : "直连");
            o.put("message", "连接正常 · " + ms + " ms · " + (relayOnly ? "中转加速" : "直连"));
            o.put("sample", body.length());
        } catch (Exception e) {
            try {
                o.put("ok", false);
                o.put("ms", System.currentTimeMillis() - t0);
                o.put("message", e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage());
            } catch (Exception ignored) {}
        }
        return o;
    }
}

package com.ttsx.quiz;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.GZIPInputStream;

import javax.net.ssl.SSLSocketFactory;

/**
 * 天天师兄题库 —— 离线 WebView 壳
 * assets/index.html 由项目根目录的「刷题.html」构建时自动同步。
 *
 * 注：内部类一律用 static 嵌套类，避免 this$0 合成字段导致老版本 d8 打包异常。
 */
public class MainActivity extends Activity {

    private WebView web;
    private ValueCallback<Uri[]> pendingFiles;
    private static final int REQ_PICK = 0x51;
    private static final int REQ_INSTALL_PERM = 0x52;
    final ConcurrentHashMap<String, String> httpResults = new ConcurrentHashMap<String, String>();
    final ExecutorService httpPool = Executors.newFixedThreadPool(2);
    final ExecutorService updatePool = Executors.newSingleThreadExecutor();
    volatile String activeDownloadId = null;
    volatile boolean cancelDownloadFlag = false;
    private volatile String pendingInstallApkPath = null;

    /** 规范化主题模式字符串 */
    private static String normalizeThemeMode(String mode) {
        if ("dark".equals(mode) || "sepia".equals(mode)) return mode;
        return "light";
    }

    /** 读取用户上次选的主题模式（兼容旧版 boolean "dark"） */
    private String savedThemeMode() {
        SharedPreferences sp = getSharedPreferences("prefs", MODE_PRIVATE);
        String mode = sp.getString("themeMode", null);
        if (mode != null) return normalizeThemeMode(mode);
        return sp.getBoolean("dark", false) ? "dark" : "light";
    }

    private static int themeRes(String mode) {
        if ("dark".equals(mode)) return R.style.AppTheme_Dark;
        if ("sepia".equals(mode)) return R.style.AppTheme_Sepia;
        return R.style.AppTheme;
    }

    private static int themeBgColor(String mode) {
        if ("dark".equals(mode)) return 0xFF0D0F12;
        if ("sepia".equals(mode)) return 0xFFF6F1E7;
        return 0xFFF2F4F8;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        String mode = savedThemeMode();
        setTheme(themeRes(mode));
        super.onCreate(savedInstanceState);

        // 允许 chrome://inspect 调试（正式发布可关闭）
        if (Build.VERSION.SDK_INT >= 19) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        web = new WebView(this);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        // AI 解析要由 file:// 页面直接请求 DeepSeek API
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);

        web.setBackgroundColor(themeBgColor(mode));
        web.addJavascriptInterface(new Bridge(this), "AndroidBridge");
        web.setWebViewClient(new QuizClient());
        web.setWebChromeClient(new QuizChrome(this));

        // 状态栏透明、内容延伸上去。留白交给网页自己处理（--sat），
        // 这样状态栏那一条显示的是网页背景，不会被系统的暖色滤镜拉出色差。
        setContentView(web);
        applyWindowFlags(!"dark".equals(mode));
        web.loadUrl("file:///android_asset/index.html");
        updatePool.execute(new CleanupUpdatesTask(this));
    }

    /**
     * 切换主题模式（light / sepia / dark）。Android 15+ 起 setStatusBarColor() 失效，
     * 状态栏颜色只能由主题属性决定，所以改主题后需要重建 Activity。
     */
    void applyThemeMode(String rawMode) {
        String mode = normalizeThemeMode(rawMode);
        String cur = savedThemeMode();
        if (web != null) web.setBackgroundColor(themeBgColor(mode));
        if (cur.equals(mode)) return;               // 主题没变，无需折腾

        getSharedPreferences("prefs", MODE_PRIVATE)
                .edit()
                .putString("themeMode", mode)
                .putBoolean("dark", "dark".equals(mode))
                .apply();
        recreate();
    }

    /** 窗口装饰：内容延伸到状态栏，图标明暗随主题 */
    void applyWindowFlags(boolean lightIcons) {
        View dv = getWindow().getDecorView();
        int flags = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN;
        if (lightIcons) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        if (Build.VERSION.SDK_INT >= 26 && lightIcons) {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        dv.setSystemUiVisibility(flags);
    }

    /* ---------- 静态嵌套类 ---------- */

    /** 暴露给网页的原生能力 */
    public static class Bridge {
        private final MainActivity act;

        Bridge(MainActivity a) {
            this.act = a;
        }

        @JavascriptInterface
        public String saveBackup(String json) {
            String stamp = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
            String name = "天天师兄刷题记录_" + stamp + ".json";
            try {
                byte[] bytes = json.getBytes("UTF-8");
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues cv = new ContentValues();
                    cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    cv.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
                    cv.put(MediaStore.MediaColumns.RELATIVE_PATH,
                            Environment.DIRECTORY_DOWNLOADS + "/天天师兄题库");
                    Uri uri = act.getContentResolver()
                            .insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                    if (uri != null) {
                        OutputStream os = act.getContentResolver().openOutputStream(uri);
                        if (os != null) {
                            os.write(bytes);
                            os.close();
                            return "Download/天天师兄题库/" + name;
                        }
                    }
                }
                File dir = new File(act.getExternalFilesDir(null), "backup");
                if (!dir.exists() && !dir.mkdirs()) return "";
                File f = new File(dir, name);
                FileOutputStream fo = new FileOutputStream(f);
                fo.write(bytes);
                fo.close();
                return f.getAbsolutePath();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void toast(String msg) {
            act.runOnUiThread(new UiTask(act, UiTask.OP_TOAST, msg));
        }

        /** 状态栏高度（物理像素），网页按 devicePixelRatio 换算成 CSS px */
        @JavascriptInterface
        public int statusBarHeight() {
            int rid = act.getResources().getIdentifier("status_bar_height", "dimen", "android");
            return rid > 0 ? act.getResources().getDimensionPixelSize(rid) : 0;
        }

        /** 网页切换主题模式（light / sepia / dark）时同步状态栏 */
        @JavascriptInterface
        public void setThemeMode(String mode) {
            act.runOnUiThread(new ThemeSetter(act, mode));
        }

        /** 网页切换深浅色时同步状态栏（主题属性只能在窗口创建时生效，故需重建） */
        @JavascriptInterface
        public void setDark(boolean dark) {
            act.runOnUiThread(new ThemeSetter(act, dark ? "dark" : "light"));
        }

        /** 返回键决策：网页判断后回调，exit 则切回主线程退出应用 */
        @JavascriptInterface
        public void onBackAction(String action) {
            if ("exit".equals(action)) {
                act.runOnUiThread(new UiTask(act, UiTask.OP_FINISH, null));
            }
        }

        /** 发起原生 HTTP/WebDAV 请求（异步结果通过 __onAndroidHttp + takeHttpResult 获取） */
        @JavascriptInterface
        public void httpRequest(String reqId, String method, String url, String headersJson, String body) {
            if (reqId == null || reqId.length() == 0) return;
            act.httpPool.execute(new HttpTask(act, reqId, method, url, headersJson, body));
        }

        /** 拉取并移除已完成的 HTTP 请求结果 JSON */
        @JavascriptInterface
        public String takeHttpResult(String reqId) {
            if (reqId == null) return "";
            String r = act.httpResults.remove(reqId);
            return r != null ? r : "";
        }

        /** 复制纯文本到系统剪贴板 */
        @JavascriptInterface
        public boolean copyText(String text) {
            try {
                ClipboardManager cm = (ClipboardManager) act.getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm == null) return false;
                cm.setPrimaryClip(ClipData.newPlainText("ttsx-sync", text != null ? text : ""));
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        /** 读取系统剪贴板纯文本 */
        @JavascriptInterface
        public String readClipboard() {
            try {
                ClipboardManager cm = (ClipboardManager) act.getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm == null || !cm.hasPrimaryClip()) return "";
                ClipData clip = cm.getPrimaryClip();
                if (clip == null || clip.getItemCount() == 0) return "";
                CharSequence cs = clip.getItemAt(0).coerceToText(act);
                return cs != null ? cs.toString() : "";
            } catch (Exception e) {
                return "";
            }
        }

        /** 读取当前应用版本信息 */
        @JavascriptInterface
        public String getAppInfo() {
            try {
                PackageInfo pi = act.getPackageManager().getPackageInfo(act.getPackageName(), 0);
                long code = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
                JSONObject obj = new JSONObject();
                obj.put("versionName", pi.versionName != null ? pi.versionName : "0.0.0");
                obj.put("versionCode", code);
                obj.put("packageName", act.getPackageName());
                obj.put("sdkInt", Build.VERSION.SDK_INT);
                return obj.toString();
            } catch (Exception e) {
                return "{\"versionName\":\"0.0.0\",\"versionCode\":0,\"packageName\":\"com.ttsx.quiz\",\"sdkInt\":" + Build.VERSION.SDK_INT + "}";
            }
        }

        /** 启动原生 APK 后台下载与校验（支持多候选线路顺序回退） */
        @JavascriptInterface
        public void downloadApk(String taskId, String candidatesJson, String expectedSha256, String fileName) {
            if (taskId == null || taskId.length() == 0) return;
            act.activeDownloadId = taskId;
            act.cancelDownloadFlag = false;
            act.updatePool.execute(new ApkDownloadTask(act, taskId, candidatesJson, expectedSha256, fileName));
        }

        /** 取消当前 APK 下载 */
        @JavascriptInterface
        public void cancelApkDownload(String taskId) {
            if (taskId == null || taskId.length() == 0 || taskId.equals(act.activeDownloadId)) {
                act.cancelDownloadFlag = true;
            }
        }

        /** 调起系统安装器覆盖安装已下载的 APK */
        @JavascriptInterface
        public String installApk(String apkPath) {
            return act.requestInstallApk(apkPath);
        }

        /** 使用系统浏览器打开外部 HTTP(S) 链接 */
        @JavascriptInterface
        public void openExternalUrl(String url) {
            if (url == null) return;
            String trimmed = url.trim();
            String lower = trimmed.toLowerCase(Locale.US);
            if (!lower.startsWith("https://") && !lower.startsWith("http://")) return;
            act.runOnUiThread(new OpenUrlTask(act, trimmed));
        }
    }

    static File getUpdatesDir(Context ctx, boolean preferExternalForLegacy) {
        File root = ctx.getCacheDir();
        if (preferExternalForLegacy && Build.VERSION.SDK_INT < 24) {
            File ext = ctx.getExternalCacheDir();
            if (ext != null) root = ext;
        }
        return new File(root, "updates");
    }

    static boolean isPathInUpdatesDir(Context ctx, File target) {
        try {
            File canonicalTarget = target.getCanonicalFile();
            String targetPath = canonicalTarget.getPath();
            File[] bases = new File[]{
                    new File(ctx.getCacheDir(), "updates"),
                    ctx.getExternalCacheDir() != null ? new File(ctx.getExternalCacheDir(), "updates") : null
            };
            for (int i = 0; i < bases.length; i++) {
                if (bases[i] == null) continue;
                String basePath = bases[i].getCanonicalFile().getPath();
                if (targetPath.startsWith(basePath + File.separator)) return true;
            }
        } catch (Exception ignore) {}
        return false;
    }

    String requestInstallApk(String apkPath) {
        if (apkPath == null || apkPath.length() == 0) return "error:安装包路径无效";
        File file = new File(apkPath);
        if (!file.isFile() || !isPathInUpdatesDir(this, file)) {
            return "error:安装包不存在或路径无效";
        }
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            pendingInstallApkPath = file.getAbsolutePath();
            runOnUiThread(new InstallPermTask(this));
            return "need_permission";
        }
        runOnUiThread(new LaunchInstallTask(this, file.getAbsolutePath()));
        return "started";
    }

    void launchApkInstaller(String apkPath) {
        try {
            File file = new File(apkPath);
            if (!file.isFile() || !isPathInUpdatesDir(this, file)) {
                Toast.makeText(this, "安装包不存在，请重新下载", Toast.LENGTH_LONG).show();
                return;
            }
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (Build.VERSION.SDK_INT >= 24) {
                Uri uri = Uri.parse("content://" + ApkFileProvider.AUTHORITY + "/" + file.getName());
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else {
                intent.setDataAndType(Uri.fromFile(file), "application/vnd.android.package-archive");
            }
            startActivity(intent);
        } catch (Exception e) {
            Toast.makeText(this, "无法调起安装界面：" + (e.getMessage() != null ? e.getMessage() : "未知错误"), Toast.LENGTH_LONG).show();
        }
    }

    void notifyUpdateEvent(String payloadJson) {
        runOnUiThread(new JsUpdateCallback(this, payloadJson));
    }

    void notifyHttpDone(String reqId) {
        runOnUiThread(new JsHttpCallback(this, reqId));
    }

    /** 通知前端 JS 更新下载/安装状态事件（static 类避免 d8 打包异常） */
    static class JsUpdateCallback implements Runnable {
        private final MainActivity act;
        private final String json;

        JsUpdateCallback(MainActivity a, String payloadJson) {
            this.act = a;
            this.json = payloadJson;
        }

        @Override
        public void run() {
            if (act.web != null) {
                act.web.evaluateJavascript(
                        "window.__onAndroidUpdate && window.__onAndroidUpdate(" + json + ")",
                        null);
            }
        }
    }

    /** 通知前端 JS 某次原生 HTTP 请求已完成（static 类避免 d8 打包异常） */
    static class JsHttpCallback implements Runnable {
        private final MainActivity act;
        private final String reqId;

        JsHttpCallback(MainActivity a, String id) {
            this.act = a;
            this.reqId = id;
        }

        @Override
        public void run() {
            if (act.web != null) {
                act.web.evaluateJavascript(
                        "window.__onAndroidHttp && window.__onAndroidHttp(" + JSONObject.quote(reqId) + ")",
                        null);
            }
        }
    }

    /** 原生 WebDAV/HTTP 后台任务（支持 MKCOL 原生 Socket 与标准 HttpURLConnection） */
    static class HttpTask implements Runnable {
        private final MainActivity act;
        private final String reqId;
        private final String method;
        private final String urlStr;
        private final String headersJson;
        private final String body;

        HttpTask(MainActivity a, String reqId, String method, String urlStr, String headersJson, String body) {
            this.act = a;
            this.reqId = reqId;
            this.method = method != null ? method.toUpperCase(Locale.US) : "GET";
            this.urlStr = urlStr;
            this.headersJson = headersJson;
            this.body = body;
        }

        private static byte[] readAll(InputStream in) throws Exception {
            if (in == null) return new byte[0];
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            return bos.toByteArray();
        }

        private static String readLineAscii(InputStream in) throws Exception {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            int b;
            while ((b = in.read()) != -1) {
                if (b == '\n') break;
                if (b != '\r') bos.write(b);
            }
            if (b == -1 && bos.size() == 0) return null;
            return new String(bos.toByteArray(), "ISO-8859-1");
        }

        private JSONObject parseHeaders() {
            if (headersJson == null || headersJson.length() == 0) return new JSONObject();
            try {
                return new JSONObject(headersJson);
            } catch (Exception e) {
                return new JSONObject();
            }
        }

        private String doMkcol(URL url, JSONObject reqHeaders) throws Exception {
            String proto = url.getProtocol().toLowerCase(Locale.US);
            boolean isHttps = "https".equals(proto);
            String host = url.getHost();
            int port = url.getPort();
            if (port <= 0) port = isHttps ? 443 : 80;

            String path = url.getPath();
            if (path == null || path.length() == 0) path = "/";
            String query = url.getQuery();
            if (query != null && query.length() > 0) path = path + "?" + query;

            Socket sock = null;
            try {
                if (isHttps) {
                    sock = SSLSocketFactory.getDefault().createSocket(host, port);
                } else {
                    sock = new Socket();
                    sock.connect(new InetSocketAddress(host, port), 15000);
                }
                sock.setSoTimeout(15000);

                StringBuilder sb = new StringBuilder();
                sb.append("MKCOL ").append(path).append(" HTTP/1.1\r\n");
                String hostHeader = (port == (isHttps ? 443 : 80)) ? host : (host + ":" + port);
                sb.append("Host: ").append(hostHeader).append("\r\n");

                Iterator<String> keys = reqHeaders.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String lk = k.toLowerCase(Locale.US);
                    if ("host".equals(lk) || "content-length".equals(lk) || "connection".equals(lk)) continue;
                    String v = reqHeaders.optString(k, "");
                    sb.append(k).append(": ").append(v).append("\r\n");
                }
                sb.append("Content-Length: 0\r\n");
                sb.append("Connection: close\r\n\r\n");

                OutputStream os = sock.getOutputStream();
                os.write(sb.toString().getBytes("UTF-8"));
                os.flush();

                BufferedInputStream bis = new BufferedInputStream(sock.getInputStream());
                String statusLine = readLineAscii(bis);
                int status = 0;
                if (statusLine != null) {
                    String[] parts = statusLine.split(" ");
                    if (parts.length >= 2) {
                        try { status = Integer.parseInt(parts[1].trim()); } catch (Exception ignore) {}
                    }
                }

                JSONObject respHeaders = new JSONObject();
                String line;
                while ((line = readLineAscii(bis)) != null && line.length() > 0) {
                    int idx = line.indexOf(':');
                    if (idx > 0) {
                        String hk = line.substring(0, idx).trim().toLowerCase(Locale.US);
                        String hv = line.substring(idx + 1).trim();
                        respHeaders.put(hk, hv);
                    }
                }

                byte[] bodyBytes = readAll(bis);
                String bodyStr = new String(bodyBytes, "UTF-8");

                JSONObject out = new JSONObject();
                out.put("ok", status >= 200 && status < 300);
                out.put("status", status);
                out.put("body", bodyStr);
                out.put("headers", respHeaders);
                out.put("error", "");
                return out.toString();
            } finally {
                if (sock != null) {
                    try { sock.close(); } catch (Exception ignore) {}
                }
            }
        }

        private String doStandard(URL initialUrl, JSONObject reqHeaders) throws Exception {
            URL curUrl = initialUrl;
            String curMethod = method;
            String curBody = body;
            boolean stripAuth = false;
            HttpURLConnection conn = null;
            int status = 0;

            for (int hop = 0; hop <= 6; hop++) {
                conn = (HttpURLConnection) curUrl.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setRequestMethod(curMethod);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setUseCaches(false);
                conn.setRequestProperty("Accept-Encoding", "gzip");

                Iterator<String> keys = reqHeaders.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    if (stripAuth && "authorization".equalsIgnoreCase(k)) continue;
                    conn.setRequestProperty(k, reqHeaders.optString(k, ""));
                }

                if ("PUT".equals(curMethod) || "POST".equals(curMethod)) {
                    byte[] bytes = (curBody != null ? curBody : "").getBytes("UTF-8");
                    conn.setDoOutput(true);
                    conn.setFixedLengthStreamingMode(bytes.length);
                    OutputStream os = conn.getOutputStream();
                    try {
                        os.write(bytes);
                        os.flush();
                    } finally {
                        os.close();
                    }
                }

                status = conn.getResponseCode();
                if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.length() == 0 || hop == 6) {
                        throw new Exception("重定向次数过多或缺少 Location");
                    }
                    URL nextUrl = new URL(curUrl, loc);
                    String curProto = curUrl.getProtocol().toLowerCase(Locale.US);
                    String nextProto = nextUrl.getProtocol().toLowerCase(Locale.US);
                    if (!"https".equals(nextProto) && !("http".equals(nextProto) && "http".equals(curProto))) {
                        throw new Exception("不支持的重定向协议: " + nextProto);
                    }
                    if (!curUrl.getHost().equalsIgnoreCase(nextUrl.getHost())
                            || curUrl.getPort() != nextUrl.getPort()
                            || !curProto.equals(nextProto)) {
                        stripAuth = true;
                    }
                    if ((status == 301 || status == 302 || status == 303)
                            && !"GET".equals(curMethod) && !"HEAD".equals(curMethod)) {
                        curMethod = "GET";
                        curBody = null;
                    }
                    curUrl = nextUrl;
                    continue;
                }
                break;
            }

            InputStream rawStream = (status >= 200 && status < 400)
                    ? conn.getInputStream()
                    : conn.getErrorStream();

            String bodyStr = "";
            if (rawStream != null && !"HEAD".equals(curMethod)) {
                InputStream in = "gzip".equalsIgnoreCase(conn.getContentEncoding())
                        ? new GZIPInputStream(rawStream)
                        : rawStream;
                try {
                    bodyStr = new String(readAll(in), "UTF-8");
                } finally {
                    in.close();
                }
            } else if (rawStream != null) {
                rawStream.close();
            }

            JSONObject respHeaders = new JSONObject();
            Map<String, List<String>> hdrMap = conn.getHeaderFields();
            if (hdrMap != null) {
                for (Map.Entry<String, List<String>> entry : hdrMap.entrySet()) {
                    String k = entry.getKey();
                    if (k == null) continue;
                    List<String> vals = entry.getValue();
                    if (vals != null && !vals.isEmpty()) {
                        respHeaders.put(k.toLowerCase(Locale.US), vals.get(0));
                    }
                }
            }
            conn.disconnect();

            JSONObject out = new JSONObject();
            out.put("ok", status >= 200 && status < 300);
            out.put("status", status);
            out.put("body", bodyStr);
            out.put("headers", respHeaders);
            out.put("error", "");
            return out.toString();
        }

        @Override
        public void run() {
            String resultJson;
            try {
                URL url = new URL(urlStr);
                JSONObject reqHeaders = parseHeaders();
                if ("MKCOL".equals(method)) {
                    resultJson = doMkcol(url, reqHeaders);
                } else {
                    resultJson = doStandard(url, reqHeaders);
                }
            } catch (Exception e) {
                try {
                    JSONObject err = new JSONObject();
                    err.put("ok", false);
                    err.put("status", 0);
                    err.put("body", "");
                    err.put("headers", new JSONObject());
                    err.put("error", e.getClass().getSimpleName() + ": " + (e.getMessage() != null ? e.getMessage() : "network error"));
                    resultJson = err.toString();
                } catch (Exception ignored) {
                    resultJson = "{\"ok\":false,\"status\":0,\"body\":\"\",\"headers\":{},\"error\":\"request failed\"}";
                }
            }
            act.httpResults.put(reqId, resultJson);
            act.notifyHttpDone(reqId);
        }
    }

    /** 启动清理残留更新 APK 与临时分片 */
    static class CleanupUpdatesTask implements Runnable {
        private final MainActivity act;

        CleanupUpdatesTask(MainActivity a) {
            this.act = a;
        }

        private static void cleanDir(File dir) {
            if (dir == null || !dir.isDirectory()) return;
            File[] files = dir.listFiles();
            if (files == null) return;
            for (int i = 0; i < files.length; i++) {
                File f = files[i];
                if (!f.isFile()) continue;
                String name = f.getName();
                if (name.endsWith(".apk") || name.endsWith(".part")) {
                    f.delete();
                }
            }
        }

        @Override
        public void run() {
            cleanDir(new File(act.getCacheDir(), "updates"));
            File ext = act.getExternalCacheDir();
            if (ext != null) cleanDir(new File(ext, "updates"));
        }
    }

    /** 使用系统浏览器打开外部链接 */
    static class OpenUrlTask implements Runnable {
        private final MainActivity act;
        private final String url;

        OpenUrlTask(MainActivity a, String u) {
            this.act = a;
            this.url = u;
        }

        @Override
        public void run() {
            try {
                Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                act.startActivity(intent);
            } catch (Exception e) {
                Toast.makeText(act, "无法打开浏览器：" + (e.getMessage() != null ? e.getMessage() : "未知错误"), Toast.LENGTH_LONG).show();
            }
        }
    }

    /** 跳转系统「安装未知应用」权限页 */
    static class InstallPermTask implements Runnable {
        private final MainActivity act;

        InstallPermTask(MainActivity a) {
            this.act = a;
        }

        @Override
        public void run() {
            try {
                if (Build.VERSION.SDK_INT >= 26) {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + act.getPackageName()));
                    act.startActivityForResult(intent, REQ_INSTALL_PERM);
                }
            } catch (Exception e) {
                Toast.makeText(act, "请在系统设置中允许本应用安装未知来源应用", Toast.LENGTH_LONG).show();
            }
        }
    }

    /** 主线程调起系统 APK 安装器 */
    static class LaunchInstallTask implements Runnable {
        private final MainActivity act;
        private final String apkPath;

        LaunchInstallTask(MainActivity a, String path) {
            this.act = a;
            this.apkPath = path;
        }

        @Override
        public void run() {
            act.launchApkInstaller(apkPath);
        }
    }

    /** 后台顺序尝试直连与镜像线路下载 APK、校验魔数/SHA-256/包名 */
    static class ApkDownloadTask implements Runnable {
        private final MainActivity act;
        private final String taskId;
        private final String candidatesJson;
        private final String expectedSha256;
        private final String fileName;

        ApkDownloadTask(MainActivity a, String id, String candidatesJson, String sha256, String fileName) {
            this.act = a;
            this.taskId = id;
            this.candidatesJson = candidatesJson;
            this.expectedSha256 = sha256;
            this.fileName = fileName;
        }

        private static String sanitizeApkName(String raw) {
            String base = raw != null ? raw.trim() : "";
            int slash = Math.max(base.lastIndexOf('/'), base.lastIndexOf('\\'));
            if (slash >= 0) base = base.substring(slash + 1);
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < base.length(); i++) {
                char c = base.charAt(i);
                if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')
                        || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-') {
                    sb.append(c);
                }
            }
            String out = sb.toString();
            if (out.length() == 0 || ".".equals(out) || "..".equals(out)) {
                out = "ttsx-update.apk";
            }
            if (!out.toLowerCase(Locale.US).endsWith(".apk")) {
                out += ".apk";
            }
            return out;
        }

        private static String normalizeSha256(String raw) {
            if (raw == null) return "";
            String s = raw.trim().toLowerCase(Locale.US);
            if (s.startsWith("sha256:")) s = s.substring(7).trim();
            if (s.length() != 64) return "";
            for (int i = 0; i < 64; i++) {
                char c = s.charAt(i);
                if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return "";
            }
            return s;
        }

        private static String toHex(byte[] bytes) {
            char[] hex = "0123456789abcdef".toCharArray();
            char[] out = new char[bytes.length * 2];
            for (int i = 0; i < bytes.length; i++) {
                int v = bytes[i] & 0xFF;
                out[i * 2] = hex[v >>> 4];
                out[i * 2 + 1] = hex[v & 0x0F];
            }
            return new String(out);
        }

        private static boolean isRejectedContentType(String rawCt) {
            if (rawCt == null || rawCt.length() == 0) return false;
            String ct = rawCt.toLowerCase(Locale.US);
            int semi = ct.indexOf(';');
            if (semi >= 0) ct = ct.substring(0, semi).trim();
            return ct.startsWith("text/") || "application/json".equals(ct)
                    || "application/xml".equals(ct) || "application/xhtml+xml".equals(ct);
        }

        private void emitProgress(long received, long total, long speedBps, String sourceLabel) {
            try {
                JSONObject o = new JSONObject();
                o.put("taskId", taskId);
                o.put("event", "progress");
                o.put("received", received);
                o.put("total", total);
                o.put("percent", total > 0 ? (int) Math.min(100L, (received * 100L) / total) : -1);
                o.put("speedBps", speedBps);
                o.put("sourceLabel", sourceLabel);
                act.notifyUpdateEvent(o.toString());
            } catch (Exception ignore) {}
        }

        private void emitSimple(String event, String msg, String details) {
            try {
                JSONObject o = new JSONObject();
                o.put("taskId", taskId);
                o.put("event", event);
                if (msg != null) o.put("message", msg);
                if (details != null) o.put("details", details);
                act.notifyUpdateEvent(o.toString());
            } catch (Exception ignore) {}
        }

        private boolean isCancelled() {
            return act.cancelDownloadFlag || !taskId.equals(act.activeDownloadId);
        }

        private String tryCandidate(String label, String urlStr, File partApk, File finalApk, String expectedHex) throws Exception {
            URL curUrl = new URL(urlStr);
            HttpURLConnection conn = null;
            InputStream in = null;
            FileOutputStream fos = null;
            try {
                for (int hop = 0; hop <= 8; hop++) {
                    conn = (HttpURLConnection) curUrl.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setRequestMethod("GET");
                    conn.setConnectTimeout(10000);
                    conn.setReadTimeout(20000);
                    conn.setUseCaches(false);
                    conn.setRequestProperty("User-Agent", "TTsxQuizApp");

                    int code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || loc.length() == 0 || hop == 8) {
                            throw new Exception("重定向次数过多或地址为空");
                        }
                        URL nextUrl = new URL(curUrl, loc);
                        String nextProto = nextUrl.getProtocol().toLowerCase(Locale.US);
                        if (!"https".equals(nextProto)) {
                            throw new Exception("拒绝非 HTTPS 重定向: " + nextProto);
                        }
                        curUrl = nextUrl;
                        continue;
                    }
                    if (code != 200) {
                        conn.disconnect();
                        throw new Exception("HTTP " + code);
                    }
                    break;
                }

                String ct = conn.getContentType();
                if (isRejectedContentType(ct)) {
                    throw new Exception("返回类型非安装包 (" + ct + ")");
                }

                long total = -1;
                String lenHdr = conn.getHeaderField("Content-Length");
                if (lenHdr != null) {
                    try { total = Long.parseLong(lenHdr.trim()); } catch (Exception ignore) {}
                }

                if (partApk.exists()) partApk.delete();
                in = new BufferedInputStream(conn.getInputStream(), 16384);
                fos = new FileOutputStream(partApk);
                MessageDigest md = MessageDigest.getInstance("SHA-256");

                byte[] buf = new byte[16384];
                long received = 0;
                long startMs = System.currentTimeMillis();
                long lastEmitMs = startMs;
                int lastPercent = -2;
                int n;

                while ((n = in.read(buf)) != -1) {
                    if (isCancelled()) {
                        return "CANCELLED";
                    }
                    if (n == 0) continue;
                    if (received == 0) {
                        if (n < 2 || buf[0] != 0x50 || buf[1] != 0x4B) {
                            throw new Exception("下载内容不是有效的 APK 安装包");
                        }
                    }
                    fos.write(buf, 0, n);
                    md.update(buf, 0, n);
                    received += n;

                    long now = System.currentTimeMillis();
                    int pct = total > 0 ? (int) Math.min(100L, (received * 100L) / total) : -1;
                    if (now - lastEmitMs >= 150 || (pct >= 0 && pct - lastPercent >= 2)) {
                        long elapsed = Math.max(1L, now - startMs);
                        long speedBps = (received * 1000L) / elapsed;
                        emitProgress(received, total, speedBps, label);
                        lastEmitMs = now;
                        lastPercent = pct;
                    }
                }
                fos.flush();
                fos.close();
                fos = null;
                in.close();
                in = null;
                conn.disconnect();
                conn = null;

                if (isCancelled()) return "CANCELLED";
                if (received < 1024) {
                    throw new Exception("安装包体积异常偏小");
                }

                emitProgress(received, total > 0 ? total : received, 0, label);
                String actualHex = toHex(md.digest());
                if (expectedHex.length() > 0 && !expectedHex.equals(actualHex)) {
                    throw new Exception("SHA-256 校验不匹配");
                }

                if (finalApk.exists()) finalApk.delete();
                if (!partApk.renameTo(finalApk)) {
                    throw new Exception("无法保存最终安装包");
                }
                if (Build.VERSION.SDK_INT < 24) {
                    finalApk.setReadable(true, false);
                }

                PackageInfo pi = act.getPackageManager().getPackageArchiveInfo(finalApk.getAbsolutePath(), 0);
                if (pi == null || !act.getPackageName().equals(pi.packageName)) {
                    finalApk.delete();
                    throw new Exception("APK 包名校验失败或文件已损坏");
                }

                long pkgCode = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
                JSONObject ready = new JSONObject();
                ready.put("taskId", taskId);
                ready.put("event", "ready");
                ready.put("path", finalApk.getAbsolutePath());
                ready.put("sha256", actualHex);
                ready.put("versionName", pi.versionName != null ? pi.versionName : "");
                ready.put("versionCode", pkgCode);
                ready.put("sourceLabel", label);
                act.notifyUpdateEvent(ready.toString());
                return "OK";
            } finally {
                if (fos != null) {
                    try { fos.close(); } catch (Exception ignore) {}
                }
                if (in != null) {
                    try { in.close(); } catch (Exception ignore) {}
                }
                if (conn != null) {
                    try { conn.disconnect(); } catch (Exception ignore) {}
                }
            }
        }

        @Override
        public void run() {
            File dir = getUpdatesDir(act, true);
            if (!dir.exists() && !dir.mkdirs()) {
                emitSimple("error", "无法创建更新缓存目录", "");
                return;
            }
            String safeName = sanitizeApkName(fileName);
            File finalApk = new File(dir, safeName);
            File partApk = new File(dir, safeName + ".part");
            String expectedHex = normalizeSha256(expectedSha256);

            JSONArray arr;
            try {
                arr = new JSONArray(candidatesJson);
            } catch (Exception e) {
                emitSimple("error", "下载线路参数无效", e.getMessage());
                return;
            }
            if (arr.length() == 0) {
                emitSimple("error", "没有可用的下载地址", "");
                return;
            }

            StringBuilder details = new StringBuilder();
            for (int i = 0; i < arr.length(); i++) {
                if (isCancelled()) {
                    if (partApk.exists()) partApk.delete();
                    emitSimple("cancelled", "已取消下载", "");
                    return;
                }
                JSONObject item = arr.optJSONObject(i);
                if (item == null) continue;
                String label = item.optString("label", "线路 " + (i + 1));
                String urlStr = item.optString("url", "").trim();
                if (!urlStr.toLowerCase(Locale.US).startsWith("https://")) {
                    details.append(label).append(": 非 HTTPS 地址\n");
                    continue;
                }

                emitProgress(0, -1, 0, label);
                try {
                    String status = tryCandidate(label, urlStr, partApk, finalApk, expectedHex);
                    if ("OK".equals(status)) return;
                    if ("CANCELLED".equals(status)) {
                        if (partApk.exists()) partApk.delete();
                        emitSimple("cancelled", "已取消下载", "");
                        return;
                    }
                } catch (Exception e) {
                    if (partApk.exists()) partApk.delete();
                    String msg = e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName();
                    details.append(label).append(": ").append(msg).append('\n');
                }
            }

            emitSimple("error", "所有下载线路均失败，请稍后重试或前往浏览器下载", details.toString().trim());
        }
    }

    /** 统一把 JavaBridge 后台线程的 UI 操作切回主线程（静态类避免 d8 打包异常） */
    static class UiTask implements Runnable {
        static final int OP_TOAST = 1;
        static final int OP_FINISH = 2;
        private final MainActivity act;
        private final int op;
        private final String msg;

        UiTask(MainActivity a, int o, String m) {
            this.act = a;
            this.op = o;
            this.msg = m;
        }

        @Override
        public void run() {
            if (op == OP_TOAST && msg != null) {
                Toast.makeText(act, msg, Toast.LENGTH_LONG).show();
            } else if (op == OP_FINISH) {
                act.finish();
            }
        }
    }

    /** 把主题切换切回主线程执行（避免匿名内部类，d8 打包会崩） */
    static class ThemeSetter implements Runnable {
        private final MainActivity act;
        private final String mode;

        ThemeSetter(MainActivity a, String m) {
            this.act = a;
            this.mode = m;
        }

        @Override
        public void run() {
            act.applyThemeMode(mode);
        }
    }

    static class QuizClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return true;   // 纯离线应用，不跳出
        }
    }

    static class QuizChrome extends WebChromeClient {
        private final MainActivity act;

        QuizChrome(MainActivity a) {
            this.act = a;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb,
                                         FileChooserParams params) {
            if (act.pendingFiles != null) {
                act.pendingFiles.onReceiveValue(null);
            }
            act.pendingFiles = cb;
            try {
                act.startActivityForResult(params.createIntent(), REQ_PICK);
                return true;
            } catch (Exception e) {
                act.pendingFiles = null;
                return false;
            }
        }
    }

    /* ---------- 生命周期 ---------- */

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_PICK) {
            if (pendingFiles != null) {
                pendingFiles.onReceiveValue(
                        WebChromeClient.FileChooserParams.parseResult(resultCode, data));
                pendingFiles = null;
            }
            return;
        }
        if (requestCode == REQ_INSTALL_PERM) {
            String apkPath = pendingInstallApkPath;
            pendingInstallApkPath = null;
            boolean granted = Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls();
            if (granted && apkPath != null) {
                launchApkInstaller(apkPath);
                try {
                    JSONObject o = new JSONObject();
                    o.put("taskId", activeDownloadId != null ? activeDownloadId : "");
                    o.put("event", "install_launched");
                    notifyUpdateEvent(o.toString());
                } catch (Exception ignore) {}
            } else {
                try {
                    JSONObject o = new JSONObject();
                    o.put("taskId", activeDownloadId != null ? activeDownloadId : "");
                    o.put("event", "install_permission_denied");
                    notifyUpdateEvent(o.toString());
                } catch (Exception ignore) {}
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && web != null) {
            web.evaluateJavascript(
                    "(function(){var r='exit';try{r=window.androidBack?window.androidBack():'exit'}catch(e){}" +
                    "try{window.AndroidBridge&&AndroidBridge.onBackAction(r)}catch(e){}})()",
                    null);
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        httpPool.shutdownNow();
        updatePool.shutdownNow();
        if (web != null) {
            web.loadUrl("about:blank");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}

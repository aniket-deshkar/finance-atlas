package app.financeatlas.mobile;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.JavascriptInterface;
import android.widget.FrameLayout;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

public final class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final Uri ORIGIN = Uri.parse("https://" + HOST);
    private static final int READ = 10, FILE = 11, EXPORT = 12;
    private final ExecutorService reader = Executors.newSingleThreadExecutor();
    private WebView browser;
    private WebMessagePort port;
    private boolean ready;
    private String sharedMessage;
    private int scanId, exportId, remaining;
    private OutputStream output;
    private ValueCallback<Uri[]> fileCallback;
    private String csp;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        receiveShare(getIntent());
        try (InputStream file = getAssets().open("policy.txt")) {
            byte[] text = new byte[16_384];
            int count = file.read(text);
            if (count <= 0 || file.read() != -1) throw new IOException("Invalid policy");
            csp = new String(text, 0, count, StandardCharsets.UTF_8);
        } catch (IOException error) { finish(); return; }
        FrameLayout frame = new FrameLayout(this);
        browser = new WebView(this);
        frame.addView(browser, new FrameLayout.LayoutParams(-1, -1));
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) frame.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });

        WebSettings settings = browser.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        browser.addJavascriptInterface(new Object() {
            @JavascriptInterface public void post(String message) { runOnUiThread(() -> {
                if (browser != null && local(Uri.parse(browser.getUrl()))) receive(message);
            }); }
        }, "AtlasNative");
        browser.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                String path = url.getPath();
                if (!local(url) || !"GET".equals(request.getMethod()) || path == null
                    || !path.matches("/[A-Za-z0-9_./@~-]*") || path.contains("..")) return missing();
                if (path.endsWith("/")) path += "index.html";
                try {
                    Map<String,String> headers = new HashMap<>();
                    headers.put("Content-Security-Policy", csp);
                    headers.put("X-Content-Type-Options", "nosniff");
                    headers.put("Referrer-Policy", "no-referrer");
                    String mime = mime(path);
                    return new WebResourceResponse(mime, mime.startsWith("text/") ? "UTF-8" : null,
                        200, "OK", headers, getAssets().open("web" + path));
                } catch (IOException error) { return missing(); }
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (local(url)) return false;
                if (request.isForMainFrame() && request.hasGesture() && "https".equals(url.getScheme())) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, url)); }
                    catch (android.content.ActivityNotFoundException ignored) { }
                }
                return true;
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (local(Uri.parse(url)) && !ready) connect(0);
            }
        });
        browser.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams chooser) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try { startActivityForResult(chooser.createIntent(), FILE); }
                catch (android.content.ActivityNotFoundException error) { callback.onReceiveValue(null);fileCallback = null; }
                return true;
            }
        });
        browser.loadUrl(ORIGIN + "/");
    }

    private static boolean local(Uri url) { return "https".equals(url.getScheme()) && HOST.equals(url.getHost()) && url.getPort() == -1; }
    private static WebResourceResponse missing() {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", new HashMap<>(), new ByteArrayInputStream(new byte[0]));
    }
    private static String mime(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js") || path.endsWith(".mjs")) return "application/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".json")) return "application/json";
        if (path.endsWith(".svg")) return "image/svg+xml";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".ico")) return "image/x-icon";
        if (path.endsWith(".woff2")) return "font/woff2";
        return "application/octet-stream";
    }

    private void connect(int attempt) {
        if (ready || attempt == 120 || isFinishing() || isDestroyed()) return;
        if (port != null) port.close();
        WebMessagePort[] channel = browser.createWebMessageChannel();
        port = channel[0];
        port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort recipient, WebMessage message) {
                if (recipient == port && local(Uri.parse(browser.getUrl()))) receive(message.getData());
            }
        });
        browser.postWebMessage(new WebMessage("atlas-android-v1", new WebMessagePort[]{channel[1]}), ORIGIN);
        browser.postDelayed(() -> connect(attempt + 1), 500);
    }

    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent);receiveShare(intent); }
    private void receiveShare(Intent intent) {
        if (!Intent.ACTION_SEND.equals(intent.getAction()) || !"text/plain".equals(intent.getType())) return;
        CharSequence value = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        intent.removeExtra(Intent.EXTRA_TEXT);
        if (value != null && value.length() <= 8000) {
            sharedMessage = value.toString();
            Toast.makeText(this, "Open Add, then Messages, to review the shared SMS.", Toast.LENGTH_LONG).show();
        }
    }

    private boolean inboxEnabled() { return getPackageName().endsWith(".inbox"); }
    private void receive(String data) {
        int id = 0;
        try {
            if (data == null || data.length() > 33_000) return;
            JSONObject request = new JSONObject(data);
            String action = request.getString("action");
            if (action.equals("ready")) { ready = true;return; }
            id = request.getInt("id");
            switch (action) {
                case "messageInfo": messages(id, new JSONArray(), ""); break;
                case "sharedMessage":
                    if (sharedMessage == null) messages(id, new JSONArray(), "Share a transaction message first, or paste it below.");
                    else {
                        JSONArray selected = new JSONArray().put(new JSONObject().put("body", sharedMessage));
                        sharedMessage = null;
                        messages(id, selected, "");
                    }
                    break;
                case "scanInbox": requestScan(id); break;
                case "startExport": startExport(id, request.getString("name"), request.getInt("size")); break;
                case "exportChunk": exportChunk(id, request.getString("data")); break;
                case "finishExport":
                    if (output == null || remaining != 0) throw new IOException("Incomplete export");
                    output.close();output = null;respond(id, true, null);break;
                case "abortExport": closeExport();respond(id, true, null);break;
                default: respond(id, null, "Unsupported Android request.");
            }
        } catch (JSONException | IOException | RuntimeException error) {
            if (id != 0) respond(id, null, "Android could not complete this request.");
        }
    }

    private void requestScan(int id) {
        if (!inboxEnabled()) { messages(id, new JSONArray(), "Use Share or paste to import a message in this edition.");return; }
        if (scanId != 0) { respond(id, null, "A scan is already in progress.");return; }
        scanId = id;
        new AlertDialog.Builder(this).setTitle("Scan recent bank SMS?")
            .setMessage("Finance Atlas checks the last 30 days for recognized Indian bank senders. It processes matches on this phone and waits for you to review before recording any transaction.")
            .setNegativeButton("Cancel", (dialog, which) -> finishScan(new JSONArray(), "Scan cancelled."))
            .setOnCancelListener(dialog -> finishScan(new JSONArray(), "Scan cancelled."))
            .setPositiveButton("Scan", (dialog, which) -> {
                if (checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED) scan();
                else requestPermissions(new String[]{Manifest.permission.READ_SMS}, READ);
            }).show();
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(code, permissions, grants);
        if (code != READ || scanId == 0) return;
        if (grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED) scan();
        else finishScan(new JSONArray(), "Android did not grant inbox access. Share or paste a transaction message instead.");
    }

    private void scan() {
        reader.execute(() -> {
            try {
                JSONArray matches = InboxScanner.scan(getContentResolver());
                runOnUiThread(() -> finishScan(matches, ""));
            } catch (RuntimeException | JSONException error) {
                runOnUiThread(() -> finishScan(new JSONArray(), "Could not read the inbox. Share or paste a transaction message instead."));
            }
        });
    }

    private void finishScan(JSONArray matches, String status) {
        int id = scanId;
        scanId = 0;
        if (!isDestroyed()) messages(id, matches, status);
    }

    private void messages(int id, JSONArray records, String status) {
        try { respond(id, new JSONObject().put("inbox", inboxEnabled()).put("messages", records).put("status", status), null); }
        catch (JSONException ignored) { respond(id, null, "Could not prepare the message list."); }
    }

    private void startExport(int id, String name, int size) {
        if (exportId != 0 || output != null || size < 0 || size > 42_000_000 || name.length() > 150 || name.contains("/") || name.contains("\\")) {
            respond(id, null, "Finish the current export or choose a smaller file.");return;
        }
        Intent chooser = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/octet-stream").putExtra(Intent.EXTRA_TITLE, name);
        try { startActivityForResult(chooser, EXPORT); exportId = id;remaining = size; }
        catch (android.content.ActivityNotFoundException error) { respond(id, null, "The Android save picker is unavailable."); }
    }

    private void exportChunk(int id, String text) throws IOException {
        byte[] bytes = Base64.decode(text, Base64.DEFAULT);
        if (output == null || bytes.length > 24_576 || bytes.length > remaining) throw new IOException("Invalid export chunk");
        output.write(bytes);remaining -= bytes.length;
        respond(id, true, null);
    }

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == FILE && fileCallback != null) {
            Uri[] files = WebChromeClient.FileChooserParams.parseResult(result, data);
            if (files != null) for (Uri file : files) if (!"content".equals(file.getScheme())) { files = null;break; }
            fileCallback.onReceiveValue(files);fileCallback = null;
        }
        if (code != EXPORT || exportId == 0) return;
        int id = exportId;
        exportId = 0;
        if (result != RESULT_OK || data == null || data.getData() == null || !"content".equals(data.getData().getScheme())) {
            respond(id, null, "Export cancelled.");return;
        }
        try {
            output = getContentResolver().openOutputStream(data.getData(), "w");
            if (output == null) throw new IOException("No output");
            respond(id, true, null);
        } catch (IOException | SecurityException error) { respond(id, null, "Android could not open that file."); }
    }

    private void respond(int id, Object value, String error) {
        if (browser == null || !local(Uri.parse(browser.getUrl()))) return;
        try {
            JSONObject response = new JSONObject().put("id", id);
            if (error == null) response.put("value", value);else response.put("error", error);
            browser.evaluateJavascript("window.dispatchEvent(new CustomEvent('atlas-native-response',{detail:JSON.parse(" + JSONObject.quote(response.toString()) + ")}))", null);
        } catch (JSONException | IllegalStateException ignored) { }
    }

    private void closeExport() {
        if (output != null) try { output.close(); } catch (IOException ignored) { }
        output = null;
    }

    @Override protected void onDestroy() {
        sharedMessage = null;
        closeExport();reader.shutdownNow();
        if (port != null) port.close();
        if (browser != null) browser.destroy();
        super.onDestroy();
    }
}

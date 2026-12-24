package kz.openroad.game;

import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import android.webkit.ConsoleMessage;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.widget.FrameLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.IOException;

/** The game is the web game itself, served from inside the package as https://app.local/. */
public class MainActivity extends Activity {
    private static final String HOME = "https://app.local/index.html";
    private WebView web;
    private static Rooms rooms;
    // Errors are drawn by Android itself, so they show even when nothing of the game could load.
    private ScrollView panel;
    private TextView lines;
    private final StringBuilder journal = new StringBuilder();
    private int logged;

    private void report(String text) {
        Log.e("OpenRoad", text);
        if (++logged > 60) return;
        journal.append("\n\n").append(text);
        lines.setText("ОШИБКИ (нажмите, чтобы скрыть; сфотографируйте и пришлите)\nAndroid " + Build.VERSION.RELEASE
            + ", " + Build.MANUFACTURER + " " + Build.MODEL + "\n" + web.getSettings().getUserAgentString() + journal);
        panel.setVisibility(View.VISIBLE);
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        // the game is https://app.local, rooms are plain http on this phone and others of the network
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        if (rooms == null) {
            try { Rooms r = new Rooms(); r.start(); rooms = r; }
            catch (IOException e) { Toast.makeText(this, "Комнаты не работают: порт 8080 занят другим приложением", Toast.LENGTH_LONG).show(); }
        }
        web.setBackgroundColor(0xff10141c);
        lines = new TextView(this);
        lines.setTextColor(Color.WHITE);
        lines.setTextSize(12);
        lines.setPadding(60, 30, 30, 30);
        lines.setOnClickListener(v -> panel.setVisibility(View.GONE));
        panel = new ScrollView(this);
        panel.setBackgroundColor(0xee300000);
        panel.addView(lines);
        panel.setVisibility(View.GONE);
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage m) {
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR) report(m.message() + "  (" + m.sourceId() + ":" + m.lineNumber() + ")");
                return false;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                report(detail.didCrash() ? "Движок игры аварийно закрылся" : "Телефону не хватило памяти. Закройте другие приложения и выберите графику «низкая»");
                view.setVisibility(View.GONE);
                return true;
            }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!"app.local".equals(url.getHost())) return null;
                String path = url.getPath() == null || url.getPath().equals("/") ? "index.html" : url.getPath().substring(1);
                if (path.equals("favicon.ico")) return new WebResourceResponse("image/png", null, new ByteArrayInputStream(new byte[0]));
                try {
                    return new WebResourceResponse(type(path), null, getAssets().open(path));
                } catch (IOException e) {
                    runOnUiThread(() -> report("Нет файла в приложении: " + path));
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, new ByteArrayInputStream(new byte[0]));
                }
            }
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                // the game itself explains a room that does not answer
                if (request.isForMainFrame()) report("Не загрузилось: " + request.getUrl() + " — " + error.getDescription());
            }
        });
        FrameLayout screen = new FrameLayout(this);
        screen.addView(web);
        screen.addView(panel);
        setContentView(screen);
        web.loadUrl(HOME);
        web.postDelayed(() -> web.evaluateJavascript("(document.getElementById('status')||{}).textContent||''", text -> {
            if (text != null && text.length() > 2) report("Загрузка идёт дольше 90 секунд, застряла на: " + text);
        }), 90000);
    }

    private static String type(String path) {
        if (path.endsWith(".html")) return "text/html";
        if (path.endsWith(".js") || path.endsWith(".mjs")) return "text/javascript";
        if (path.endsWith(".css")) return "text/css";
        if (path.endsWith(".json") || path.endsWith(".gltf")) return "application/json";
        if (path.endsWith(".wasm")) return "application/wasm";
        if (path.endsWith(".png")) return "image/png";
        if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
        if (path.endsWith(".webp")) return "image/webp";
        return "application/octet-stream";
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }
    @Override protected void onPause() { super.onPause(); web.onPause(); web.pauseTimers(); }
    @Override protected void onResume() { super.onResume(); web.resumeTimers(); web.onResume(); }
    @Override
    public void onBackPressed() {
        // on the road the back gesture opens the pause menu, as Esc does: a stray swipe must not end a match
        web.evaluateJavascript("(function(){var h=document.getElementById('hud');if(!h||h.hidden)return false;"
            + "dispatchEvent(new KeyboardEvent('keydown',{code:'Escape'}));return true})()", drove -> {
            if (!"true".equals(drove)) { if (web.canGoBack()) web.goBack(); else finish(); }
        });
    }
}

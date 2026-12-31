package com.knockoutarena.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.DhcpInfo;
import android.net.wifi.WifiManager;
import android.os.Bundle;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.InputStream;
import java.util.List;

/**
 * Fullscreen Android Launcher + Embedded Hotspot Server + Hardware-Accelerated 3D WebView.
 */
public class MainActivity extends Activity {
    private FrameLayout rootLayout;
    private View launcherView;
    private WebView webView;
    private EditText ipInput;
    private TextView statusText;
    private Button btnConnectFound;

    private GameServer gameServer;
    private UdpDiscovery discovery = new UdpDiscovery();
    private WifiManager.WifiLock wifiLock;
    private WifiManager.MulticastLock multicastLock;
    private boolean inGame = false;
    private String foundRoomUrl = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemUI();

        rootLayout = new FrameLayout(this);
        GradientDrawable bg = new GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                new int[]{Color.parseColor("#5EB8E2"), Color.parseColor("#D8F3FB"), Color.parseColor("#16A8C7")}
        );
        rootLayout.setBackground(bg);

        launcherView = buildLauncherView();
        rootLayout.addView(launcherView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(rootLayout);
        startAutoDiscovery();
    }

    private int dp(float v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    private GradientDrawable roundBg(int color, float radiusDp, int strokeColor, int strokeDp) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(color);
        g.setCornerRadius(dp(radiusDp));
        if (strokeDp > 0) g.setStroke(dp(strokeDp), strokeColor);
        return g;
    }

    private View buildLauncherView() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);

        LinearLayout center = new LinearLayout(this);
        center.setOrientation(LinearLayout.VERTICAL);
        center.setGravity(Gravity.CENTER);
        center.setPadding(dp(20), dp(14), dp(20), dp(14));

        // Sleek horizontal split card optimized for landscape phones
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setBackground(roundBg(Color.argb(238, 255, 253, 248), 24, Color.WHITE, 2));
        card.setPadding(dp(22), dp(18), dp(22), dp(18));
        card.setElevation(dp(12));

        // Right/Left Brand Column
        LinearLayout brandCol = new LinearLayout(this);
        brandCol.setOrientation(LinearLayout.VERTICAL);
        brandCol.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams brandLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f);
        brandLp.setMargins(0, 0, dp(18), 0);
        brandCol.setLayoutParams(brandLp);

        ImageView iconView = new ImageView(this);
        try (InputStream is = getAssets().open("launcher_icon.png")) {
            Bitmap bmp = BitmapFactory.decodeStream(is);
            iconView.setImageBitmap(bmp);
        } catch (Exception ignored) {}
        LinearLayout.LayoutParams iconLp = new LinearLayout.LayoutParams(dp(92), dp(92));
        iconLp.bottomMargin = dp(8);
        brandCol.addView(iconView, iconLp);

        TextView title = new TextView(this);
        title.setText("ساحة الدفع 3D");
        title.setTextColor(Color.parseColor("#172536"));
        title.setTextSize(24);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        brandCol.addView(title);

        TextView sub = new TextView(this);
        sub.setText("سيرفر محلي عبر الهوت سبوت بدون إنترنت");
        sub.setTextColor(Color.parseColor("#486077"));
        sub.setTextSize(12);
        sub.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams subLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        subLp.topMargin = dp(4);
        brandCol.addView(sub, subLp);

        statusText = new TextView(this);
        statusText.setText("📡 جاري البحث عن غرفة قريبة...");
        statusText.setTextColor(Color.parseColor("#0A7369"));
        statusText.setTextSize(11);
        statusText.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams stLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        stLp.topMargin = dp(10);
        brandCol.addView(statusText, stLp);

        card.addView(brandCol);

        // Actions Column
        LinearLayout actionsCol = new LinearLayout(this);
        actionsCol.setOrientation(LinearLayout.VERTICAL);
        actionsCol.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams actLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.25f);
        actionsCol.setLayoutParams(actLp);

        Button btnHost = new Button(this);
        btnHost.setText("🚀 إنشاء سيرفر (أنا المضيف)");
        btnHost.setAllCaps(false);
        btnHost.setTextColor(Color.WHITE);
        btnHost.setTextSize(16);
        btnHost.setTypeface(Typeface.DEFAULT_BOLD);
        btnHost.setBackground(roundBg(Color.parseColor("#FF5F49"), 16, Color.parseColor("#D9412D"), 1));
        btnHost.setPadding(dp(16), dp(12), dp(16), dp(12));
        btnHost.setOnClickListener(v -> startHostMode());
        LinearLayout.LayoutParams hostLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hostLp.bottomMargin = dp(10);
        actionsCol.addView(btnHost, hostLp);

        // Quick join discovered room button (hidden until found)
        btnConnectFound = new Button(this);
        btnConnectFound.setAllCaps(false);
        btnConnectFound.setTextColor(Color.WHITE);
        btnConnectFound.setTextSize(14);
        btnConnectFound.setTypeface(Typeface.DEFAULT_BOLD);
        btnConnectFound.setBackground(roundBg(Color.parseColor("#F59E0B"), 14, Color.parseColor("#B45309"), 1));
        btnConnectFound.setVisibility(View.GONE);
        btnConnectFound.setOnClickListener(v -> {
            if (foundRoomUrl != null) openGameWebView(foundRoomUrl);
        });
        LinearLayout.LayoutParams foundLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        foundLp.bottomMargin = dp(10);
        actionsCol.addView(btnConnectFound, foundLp);

        // Divider label
        TextView joinLbl = new TextView(this);
        joinLbl.setText("أو انضم لغرفة صديق عبر عنوان الشبكة:");
        joinLbl.setTextColor(Color.parseColor("#486077"));
        joinLbl.setTextSize(12);
        joinLbl.setTypeface(Typeface.DEFAULT_BOLD);
        joinLbl.setGravity(Gravity.CENTER);
        actionsCol.addView(joinLbl);

        // IP Input + Join row
        LinearLayout ipRow = new LinearLayout(this);
        ipRow.setOrientation(LinearLayout.HORIZONTAL);
        ipRow.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rowLp.topMargin = dp(6);

        ipInput = new EditText(this);
        ipInput.setSingleLine(true);
        ipInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        ipInput.setTextColor(Color.parseColor("#172536"));
        ipInput.setHintTextColor(Color.parseColor("#94A3B8"));
        ipInput.setHint("192.168.43.1:3000");
        ipInput.setText(guessGatewayHost());
        ipInput.setTextSize(14);
        ipInput.setTextDirection(View.TEXT_DIRECTION_LTR);
        ipInput.setBackground(roundBg(Color.WHITE, 12, Color.parseColor("#CBD5E1"), 1));
        ipInput.setPadding(dp(12), dp(9), dp(12), dp(9));
        LinearLayout.LayoutParams ipLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.0f);
        ipLp.setMargins(0, 0, dp(8), 0);
        ipRow.addView(ipInput, ipLp);

        Button btnJoin = new Button(this);
        btnJoin.setText("انضمام");
        btnJoin.setAllCaps(false);
        btnJoin.setTextColor(Color.WHITE);
        btnJoin.setTextSize(14);
        btnJoin.setTypeface(Typeface.DEFAULT_BOLD);
        btnJoin.setBackground(roundBg(Color.parseColor("#0F9D90"), 12, Color.parseColor("#0A7369"), 1));
        btnJoin.setPadding(dp(14), dp(9), dp(14), dp(9));
        btnJoin.setOnClickListener(v -> {
            String raw = ipInput.getText().toString().trim();
            if (raw.isEmpty()) {
                Toast.makeText(this, "أدخل عنوان المضيف أولاً", Toast.LENGTH_SHORT).show();
                return;
            }
            if (!raw.startsWith("http://") && !raw.startsWith("https://")) raw = "http://" + raw;
            if (raw.lastIndexOf(':') < 6) raw = raw + ":" + GameServer.DEFAULT_PORT;
            openGameWebView(raw);
        });
        ipRow.addView(btnJoin);
        actionsCol.addView(ipRow, rowLp);

        TextView tip = new TextView(this);
        tip.setText("💡 الأصدقاء الذين لا يملكون التطبيق يمكنهم مسح رمز QR أو فتح الرابط في المتصفح!");
        tip.setTextColor(Color.parseColor("#64748B"));
        tip.setTextSize(10.5f);
        tip.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams tipLp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        tipLp.topMargin = dp(10);
        actionsCol.addView(tip, tipLp);

        card.addView(actionsCol);

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(dp(640), ViewGroup.LayoutParams.WRAP_CONTENT);
        center.addView(card, cardLp);
        scroll.addView(center);
        return scroll;
    }

    private String guessGatewayHost() {
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                DhcpInfo info = wm.getDhcpInfo();
                if (info != null && info.gateway != 0) {
                    int g = info.gateway;
                    String ip = (g & 0xFF) + "." + ((g >> 8) & 0xFF) + "." + ((g >> 16) & 0xFF) + "." + ((g >> 24) & 0xFF);
                    if (!ip.equals("0.0.0.0")) return ip + ":" + GameServer.DEFAULT_PORT;
                }
            }
        } catch (Exception ignored) {}
        return "192.168.43.1:" + GameServer.DEFAULT_PORT;
    }

    private void startAutoDiscovery() {
        acquireLocks(true);
        UdpDiscovery.listenOnce(5000, (hostIp, port) -> runOnUiThread(() -> {
            if (inGame) return;
            foundRoomUrl = "http://" + hostIp + ":" + port;
            ipInput.setText(hostIp + ":" + port);
            btnConnectFound.setText("⚡ تم العثور على غرفة: " + hostIp + " (دخول)");
            btnConnectFound.setVisibility(View.VISIBLE);
            statusText.setText("✅ غرفة جاهزة على الشبكة!");
        }));
    }

    private void startHostMode() {
        try {
            if (gameServer == null) {
                gameServer = new GameServer(this, GameServer.DEFAULT_PORT);
            }
            gameServer.start();
            acquireLocks(false);
            discovery.startBeacon(GameServer.DEFAULT_PORT);

            List<GameServer.NetAddr> urls = GameServer.detectLocalUrls(GameServer.DEFAULT_PORT);
            Toast.makeText(this, "تم تشغيل السيرفر: " + urls.get(0).url, Toast.LENGTH_LONG).show();
            openGameWebView("http://127.0.0.1:" + GameServer.DEFAULT_PORT + "/");
        } catch (Exception e) {
            Toast.makeText(this, "تعذّر تشغيل السيرفر: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void openGameWebView(String url) {
        if (webView == null) {
            webView = new WebView(this);
            WebSettings s = webView.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setDatabaseEnabled(true);
            s.setAllowFileAccess(true);
            s.setAllowContentAccess(true);
            s.setMediaPlaybackRequiresUserGesture(false);
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            s.setUseWideViewPort(true);
            s.setLoadWithOverviewMode(true);
            s.setCacheMode(WebSettings.LOAD_NO_CACHE);
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            webView.setWebChromeClient(new WebChromeClient());
            webView.setWebViewClient(new WebViewClient());
            rootLayout.addView(webView, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        launcherView.setVisibility(View.GONE);
        webView.setVisibility(View.VISIBLE);
        webView.loadUrl(url);
        inGame = true;
        hideSystemUI();
    }

    private void exitToLauncher() {
        new AlertDialog.Builder(this)
                .setTitle("العودة للقائمة الرئيسية؟")
                .setMessage(gameServer != null && gameServer.isRunning()
                        ? "إذا عدت للقائمة سيتوقف السيرفر الحالي وتخرج الغرفة."
                        : "هل تريد الخروج من الغرفة والعودة للقائمة؟")
                .setPositiveButton("نعم، عودة", (d, w) -> {
                    stopHosting();
                    if (webView != null) {
                        webView.loadUrl("about:blank");
                        webView.setVisibility(View.GONE);
                    }
                    launcherView.setVisibility(View.VISIBLE);
                    inGame = false;
                    hideSystemUI();
                })
                .setNegativeButton("متابعة اللعب", null)
                .show();
    }

    private void stopHosting() {
        discovery.stopBeacon();
        if (gameServer != null) {
            gameServer.stop();
        }
    }

    private void acquireLocks(boolean multicast) {
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm == null) return;
            if (wifiLock == null) {
                wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "KnockoutArena:WifiLock");
            }
            if (!wifiLock.isHeld()) wifiLock.acquire();
            if (multicast) {
                if (multicastLock == null) multicastLock = wm.createMulticastLock("KnockoutArena:Multicast");
                if (!multicastLock.isHeld()) multicastLock.acquire();
            }
        } catch (Exception ignored) {}
    }

    private void releaseLocks() {
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Exception ignored) {}
        try { if (multicastLock != null && multicastLock.isHeld()) multicastLock.release(); } catch (Exception ignored) {}
    }

    private void hideSystemUI() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUI();
    }

    @Override
    public void onBackPressed() {
        if (inGame) exitToLauncher();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        stopHosting();
        releaseLocks();
        if (webView != null) webView.destroy();
        super.onDestroy();
    }
}

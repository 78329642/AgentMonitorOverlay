package dev.amo.studio.direct;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.webkit.*;
import android.view.*;
import java.io.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private WebView view;
    private String invite = "";
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private Devices devices;
    private LocalCache cache;
    private final ExecutorService local = Executors.newSingleThreadExecutor();
    private final ExecutorService queries = Executors.newFixedThreadPool(3);
    private android.widget.FrameLayout frame;
    private int pageId = 0;
    private static final String ROOT = "https://studio.invalid/";
    private static final String HTML = "<!doctype html><html lang='zh-CN'><meta charset='utf-8'>"
        + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
        + "<meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; img-src data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'none'; base-uri 'none'; form-action 'none'\">"
        + "<style>html,body,#root{height:100%;margin:0;background:#0c121c}</style>"
        + "<div id='root'></div><script src='/main.js'></script></html>";

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        devices = new Devices(getApplicationContext());
        cache = new LocalCache(this,devices);
        frame = new android.widget.FrameLayout(this);
        frame.setBackgroundColor(Color.rgb(12,18,28));
        view = new WebView(this);
        frame.addView(view);
        view.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onJsConfirm(WebView web, String url, String message, JsResult result) {
                new android.app.AlertDialog.Builder(MainActivity.this).setMessage(message)
                    .setPositiveButton("确认",(d,i) -> result.confirm()).setNegativeButton("取消",(d,i) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel()).show();
                return true;
            }
        });
        view.setBackgroundColor(Color.rgb(12,18,28));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            frame.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets p = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(p.left, p.top, p.right, p.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                String url = request.getUrl().toString();
                try {
                    if (url.equals(ROOT + "main.js")) return new WebResourceResponse("text/javascript","UTF-8",getAssets().open("main.js"));
                } catch(IOException ignored) {}
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
        });
        view.addJavascriptInterface(new Bridge(), "StudioDirect");
        setContentView(frame);
        load(getIntent());
    }
    private boolean resumed, paired;
    @Override protected void onResume() {
        super.onResume();
        resumed=true;
        syncNotifications();
    }
    @Override protected void onPause() {
        resumed=false;
        super.onPause();
    }
    private void syncNotifications() {
        Intent service=new Intent(this,FocusService.class);
        if(!paired) return;
        if(!resumed) return;
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)!=0) {
            stopService(service);
            if(!getPreferences(0).getBoolean("asked",false)) {
                getPreferences(0).edit().putBoolean("asked",true).apply();
                requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},42);
            }
            return;
        }
        if(getSystemService(android.app.NotificationManager.class).areNotificationsEnabled()) startForegroundService(service);
        else stopService(service);
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] grants) {
        super.onRequestPermissionsResult(code,permissions,grants);
        if(code==42) syncNotifications();
    }
    private void load(Intent i) {
        pageId++;
        String s = i.getDataString();
        invite = s != null && s.matches("amo-studio://pair/[0-9.:]{9,21}/[a-f0-9]{64}/[0-9]{6}") ? s : "";
        view.loadDataWithBaseURL(ROOT, HTML, "text/html", "UTF-8", null);
    }
    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (Intent.ACTION_VIEW.equals(i.getAction())) { setIntent(i); load(i); }
    }
    @Override public void onBackPressed() {
        view.evaluateJavascript("window.dispatchEvent(new Event('studio-back',{cancelable:true}))", r -> {
            if ("true".equals(r)) moveTaskToBack(true);
        });
    }
    @Override protected void onDestroy() {
        io.shutdownNow();
        local.shutdown();
        queries.shutdownNow();
        view.removeJavascriptInterface("StudioDirect");
        view.destroy();
        super.onDestroy();
    }
    void reportProgress(int percent) {
        if(!isDestroyed())view.evaluateJavascript("window.dispatchEvent(new CustomEvent('studio-download',{detail:"+percent+"}))",null);
    }
    private void setTheme(boolean light) {
        frame.setBackgroundColor(light ? Color.rgb(245,247,251):Color.rgb(12,18,28));
        if (Build.VERSION.SDK_INT>=30) {
            int mask=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if(getWindow().getInsetsController()!=null)getWindow().getInsetsController().setSystemBarsAppearance(light?mask:0,mask);
        }
    }
    public final class Bridge {
        @JavascriptInterface public String invitation() { return invite; }
        @JavascriptInterface public void theme(boolean light) {runOnUiThread(()->setTheme(light));}
        @JavascriptInterface public String version() {
            try {
                android.content.pm.PackageInfo p=getPackageManager().getPackageInfo(getPackageName(),0);
                return new JSONObject().put("code",p.getLongVersionCode()).put("name",p.versionName).toString();
            } catch(Exception e) {return "{}";}
        }
        @JavascriptInterface public void request(int id, String json) {
            final int generation=pageId;
            final JSONObject input;
            try { input=new JSONObject(json); }catch(Exception e){return;}
            String op=input.optString("op");
            boolean storage="clear".equals(op)||"save".equals(op)||"read".equals(op);
            JSONObject action=input.optJSONObject("action");
            boolean query="command".equals(op)&&action!=null&&!action.has("requestId");
            ExecutorService executor=storage?local:query||"githubCheck".equals(op)?queries:io;
            executor.execute(() -> {
                String error = "", result = "null";
                try {
                    if(storage)result=cache.request(input).toString();
                    else if ("githubCheck".equals(op)) result=GithubUpdates.check(input.optBoolean("beta")).toString();
                    else if ("install".equals(op)) result=UpdateProvider.install(MainActivity.this,devices,input).toString();
                    else if ("preview".equals(op)) {
                        String html=input.getString("html");
                        if(html.length()>2000000)throw new Devices.Rejected("交互预览过大，请查看源文件");
                        runOnUiThread(()->{if(!isDestroyed()&&generation==pageId)DocumentDialog.show(MainActivity.this,html);});
                    } else if ("copy".equals(op)) {
                        String text=input.getString("text");
                        runOnUiThread(()->getSystemService(android.content.ClipboardManager.class)
                            .setPrimaryClip(android.content.ClipData.newPlainText("Studio",text)));
                    } else {
                        JSONObject reply=devices.request(input);
                        if(reply.has("peers") && !"command".equals(op)) {
                            boolean any=reply.getJSONArray("peers").length()>0;
                            runOnUiThread(()->{
                                boolean changed=paired!=any;
                                paired=any;
                                if(!any) stopService(new Intent(MainActivity.this,FocusService.class));
                                else if(changed) syncNotifications();
                            });
                        }
                        result=reply.toString();
                    }
                }
                catch (Devices.Rejected e) { error = e.getMessage(); }
                catch (javax.net.ssl.SSLException e) { error = "电脑证书不符或无效，已阻止连接。请重新配对"; }
                catch (java.net.SocketTimeoutException e) { error="连接超时，请检查电脑是否在线"; }
                catch (java.net.ConnectException e) { error="未能连接电脑，请检查地址和电脑上的设备连接开关"; }
                catch (Exception e) {
                    error = storage ? "本机缓存不可用" : "连接失败，请确认电脑已开启连接，且两台设备在同一内网";
                    android.util.Log.w("StudioDirect", "Failed operation " + op + " (" + e.getClass().getSimpleName() + ")");
                }
                String script = "window.directResponse(" + id + ",JSON.parse(" + JSONObject.quote(result) + ")," + JSONObject.quote(error) + ")";
                runOnUiThread(() -> { if (!isDestroyed()&&generation==pageId) view.evaluateJavascript(script,null); });
            });
        }
    }
}

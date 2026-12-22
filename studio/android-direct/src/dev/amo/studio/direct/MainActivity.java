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
    private static volatile java.lang.ref.WeakReference<MainActivity> current=new java.lang.ref.WeakReference<>(null);
    static void signal(String event){
        MainActivity a=current.get();
        if(a!=null)a.runOnUiThread(()->{
            if(!a.isDestroyed()&&a.resumed)a.view.evaluateJavascript("window.dispatchEvent(new Event('"+event+"'))",null);
        });
    }
    private WebView view;
    private String invite = "";
    private final java.util.concurrent.atomic.AtomicReference<String> target=new java.util.concurrent.atomic.AtomicReference<>();
    private void acceptTarget(Intent i) {
        if("dev.amo.WIDGET".equals(i.getAction())){target.set("{\"page\":\"focus\"}");return;}
        if(!"dev.amo.FOCUS".equals(i.getAction()))return;
        target.set(i.getStringExtra("target"));
        i.removeExtra("target");
    }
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
        current=new java.lang.ref.WeakReference<>(this);
        if(saved==null)acceptTarget(getIntent());
        incoming(getIntent());
        load(getIntent());
        getSystemService(android.net.ConnectivityManager.class).registerDefaultNetworkCallback(network);
    }
    static boolean foreground(){MainActivity a=current.get();return a!=null&&a.resumed;}
    private volatile boolean resumed;
    private boolean paired;
    private volatile Intent shared;
    private int pendingPhone=-1,phoneGeneration;
    private static final int PICK=901,VOICE=902;
    private void incoming(Intent i){
        if(Intent.ACTION_SEND.equals(i.getAction())){
            shared=i;
            signal("studio-shared");
        }
    }
    private void respond(int id,int generation,JSONObject data,String error){
        String script="window.directResponse("+id+","+data+","+JSONObject.quote(error)+")";
        runOnUiThread(()->{if(!isDestroyed()&&pageId==generation)view.evaluateJavascript(script,null);});
    }
    private void choose(int id,int generation,String op){
        if(pendingPhone>=0){respond(id,generation,null,"请先完成上一次选择");return;}
        boolean voice="voice".equals(op);
        Intent intent=voice?new Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL,android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(android.speech.RecognizerIntent.EXTRA_PROMPT,"请说出要发送的消息"):
            new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        try{pendingPhone=id;phoneGeneration=generation;startActivityForResult(intent,voice?VOICE:PICK);}
        catch(Exception e){pendingPhone=-1;respond(id,generation,null,voice?"未找到语音识别服务，可用输入法语音输入":"系统文件选择器不可用");}
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if((code!=PICK&&code!=VOICE)||pendingPhone<0)return;
        int id=pendingPhone,generation=phoneGeneration;pendingPhone=-1;
        if(result!=RESULT_OK||data==null){respond(id,generation,new JSONObject(),"");return;}
        io.execute(()->{
            try{
                JSONObject out;
                if(code==PICK)out=PhoneInput.file(this,data.getData());
                else{
                    java.util.List<String> words=data.getStringArrayListExtra(android.speech.RecognizerIntent.EXTRA_RESULTS);
                    out=new JSONObject().put("text",words==null||words.isEmpty()?"":words.get(0));
                }
                respond(id,generation,out,"");
            }catch(Exception e){respond(id,generation,null,"未能读取内容，请选择 3 MB 以内的文件");}
        });
    }
    private final android.net.ConnectivityManager.NetworkCallback network=new android.net.ConnectivityManager.NetworkCallback(){
        private android.net.Network current;
        @Override public void onAvailable(android.net.Network next){
            if(current!=null&&!current.equals(next))runOnUiThread(()->{
                if(resumed&&!isDestroyed())view.evaluateJavascript("window.dispatchEvent(new Event('studio-network'))",null);
            });
            current=next;
        }
    };
    @Override protected void onResume() {
        super.onResume();
        resumed=true;
        FocusService.changed();
        signal("studio-address");
        if(shared!=null)signal("studio-shared");
        syncNotifications();
    }
    @Override protected void onPause() {
        resumed=false;
        FocusService.changed();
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
        incoming(i);
        if("dev.amo.FOCUS".equals(i.getAction())||"dev.amo.WIDGET".equals(i.getAction())){
            acceptTarget(i);
            view.evaluateJavascript("window.dispatchEvent(new Event('studio-focus'))",null);
        }else if (Intent.ACTION_VIEW.equals(i.getAction())) { target.set(null);setIntent(i); load(i); }
    }
    @Override public void onBackPressed() {
        view.evaluateJavascript("window.dispatchEvent(new Event('studio-back',{cancelable:true}))", r -> {
            if ("true".equals(r)) moveTaskToBack(true);
        });
    }
    @Override protected void onDestroy() {
        getSystemService(android.net.ConnectivityManager.class).unregisterNetworkCallback(network);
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
        @JavascriptInterface public String focusTarget() { return target.getAndSet(null); }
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
            if("pick".equals(op)||"voice".equals(op)){runOnUiThread(()->choose(id,generation,op));return;}
            boolean storage="clear".equals(op)||"save".equals(op)||"read".equals(op);
            JSONObject action=input.optJSONObject("action");
            boolean query="command".equals(op)&&action!=null&&!action.has("requestId");
            ExecutorService executor=storage?local:query||"githubCheck".equals(op)?queries:io;
            executor.execute(() -> {
                String error = "", result = "null";
                try {
                    if("hasShare".equals(op))result=new JSONObject().put("enabled",shared!=null).toString();
                    else if("shared".equals(op)){
                        Intent incoming=shared;
                        if(incoming==null)throw new Devices.Rejected("暂时没有分享内容");
                        try{
                            android.net.Uri uri=incoming.getParcelableExtra(Intent.EXTRA_STREAM);
                            CharSequence text=incoming.getCharSequenceExtra(Intent.EXTRA_TEXT);
                            JSONObject out=uri!=null?PhoneInput.file(MainActivity.this,uri):new JSONObject();
                            if(text!=null)out.put("text",text.toString().substring(0,Math.min(text.length(),12000)));
                            if(out.length()==0)throw new IOException();
                            result=out.toString();
                            if(shared==incoming)shared=null;
                        }catch(Exception e){throw new Devices.Rejected("请分享文字或 3 MB 以内的单个文件");}
                    }else if("overlay".equals(op)){
                        boolean enabled=android.provider.Settings.canDrawOverlays(MainActivity.this);
                        if(!enabled)runOnUiThread(()->{
                            try{startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION,android.net.Uri.parse("package:"+getPackageName())));}
                            catch(Exception ignored){}
                        });
                        result=new JSONObject().put("enabled",enabled).toString();
                    }else if("focus".equals(op)){
                        result=new FocusStore(MainActivity.this,devices).api(input,devices.request(new JSONObject().put("op","state")).getJSONArray("peers")).toString();
                        if(input.has("settings")||input.has("snooze"))FocusService.changed();
                    }else if("discover".equals(op))result=new JSONObject().put("address",devices.discover(input.getString("id"))).toString();
                    else if(storage){
                        synchronized(FocusStore.class){result=cache.request(input).toString();}
                    }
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
                        long started=android.os.SystemClock.elapsedRealtimeNanos();
                        JSONObject reply=devices.request(input);
                        if(query&&"list".equals(action.optString("op"))&&action.optBoolean("directory"))
                            FocusService.observe(input.getString("id"),started,reply);
                        if(reply.has("peers") && !"command".equals(op)) {
                            boolean any=reply.getJSONArray("peers").length()>0;
                            if(!"state".equals(op))FocusService.changed();
                            runOnUiThread(()->{
                                boolean changed=paired!=any;
                                paired=any;
                                if(!any) {
                                    FocusWidget.publish(MainActivity.this,0,0,0,0,0);
                                    stopService(new Intent(MainActivity.this,FocusService.class));
                                    getSystemService(android.app.NotificationManager.class).cancelAll();
                                }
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

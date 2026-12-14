package dev.amo.studio.direct;

import android.app.Activity;
import android.app.Dialog;
import android.webkit.*;
import android.widget.*;
import java.io.ByteArrayInputStream;

/** No JS bridge, file/content access, network or shared origin with the chat page. */
final class DocumentDialog {
    static void show(Activity activity, String html) {
        Dialog dialog=new Dialog(activity,android.R.style.Theme_Material_NoActionBar);
        LinearLayout body=new LinearLayout(activity);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setFitsSystemWindows(true);
        Button close=new Button(activity);
        close.setText("关闭离线预览");
        close.setOnClickListener(v->dialog.dismiss());
        WebView preview=new WebView(activity);
        WebSettings s=preview.getSettings();
        s.setAllowContentAccess(false);
        s.setAllowFileAccess(false);
        s.setBlockNetworkLoads(true);
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        preview.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest req){return true;}
            @Override public WebResourceResponse shouldInterceptRequest(WebView view,WebResourceRequest req){
                return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
            }
        });
        body.addView(close);
        body.addView(preview,new LinearLayout.LayoutParams(-1,0,1));
        dialog.setContentView(body);
        dialog.setOnDismissListener(d->{body.removeView(preview);preview.destroy();});
        dialog.show();
        String head="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"
          +"<meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; frame-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'\">";
        preview.loadDataWithBaseURL("https://document.invalid/",head+html,"text/html","UTF-8",null);
    }
}

package dev.amo.studio.direct;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;
import java.util.*;

final class FocusBall {
    static final class Row {
        final String title,prompt;
        final Intent open;
        final java.util.function.Consumer<String> send;
        Row(String title,Intent open,String prompt,java.util.function.Consumer<String> send){
            this.title=title;this.open=open;this.prompt=prompt;this.send=send;
        }
    }
    private final Context c;
    private final WindowManager wm;
    private final Handler ui=new Handler(Looper.getMainLooper());
    private final WindowManager.LayoutParams params;
    private LinearLayout panel;
    private TextView handle;
    private boolean expanded,closed,editing;
    private String summary="";
    private java.util.List<Row> rows=Collections.emptyList();
    private int dp(int px){return Math.round(px*c.getResources().getDisplayMetrics().density);}
    FocusBall(Context context){
        c=context;wm=c.getSystemService(WindowManager.class);
        params=new WindowManager.LayoutParams(-2,-2,WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE|WindowManager.LayoutParams.FLAG_SECURE,PixelFormat.TRANSLUCENT);
        params.gravity=Gravity.TOP|Gravity.LEFT;params.y=dp(220);params.softInputMode=WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE;
    }
    void publish(boolean show,int waiting,int running,java.util.List<Row> list,String highlight){
        ui.post(()->{
            if(closed)return;
            if(!show||!Settings.canDrawOverlays(c)||locked()){remove();return;}
            rows=list;summary="待 "+waiting+"  ·  执行 "+running;
            try{
                if(panel==null){
                    panel=new LinearLayout(c);panel.setOrientation(LinearLayout.VERTICAL);
                    GradientDrawable shape=new GradientDrawable();shape.setColor(0xff15243a);shape.setCornerRadius(dp(23));
                    panel.setBackground(shape);wm.addView(panel,params);
                    render(false);
                }else if(!editing&&expanded)render(true);
                if(!expanded&&highlight!=null){
                    handle.setText(highlight);panel.setAlpha(1);ui.removeCallbacks(dim);ui.postDelayed(dim,4500);
                }else if(!expanded)handle.setText(summary);
            }catch(Exception ignored){remove();}
        });
    }
    private boolean locked(){return c.getSystemService(KeyguardManager.class).isKeyguardLocked();}
    private final Runnable dim=()->{if(panel!=null&&!expanded){handle.setText(summary);panel.setAlpha(0.48f);}};
    private TextView label(String text){
        TextView v=new TextView(c);v.setText(text);v.setTextSize(14);v.setTextColor(Color.WHITE);
        v.setGravity(Gravity.CENTER_VERTICAL);v.setPadding(dp(14),dp(10),dp(14),dp(10));v.setMinHeight(dp(46));v.setMaxWidth(dp(290));return v;
    }
    private void render(boolean open){
        if(panel==null)return;
        if(locked()){remove();return;}
        expanded=open;editing=false;ui.removeCallbacks(dim);panel.setAlpha(1);
        params.flags|=WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE;
        panel.removeAllViews();handle=label(open?"收起    待处理与执行中":summary);handle.setTextColor(0xff9dd7ff);
        handle.setMaxLines(2);panel.addView(handle);
        handle.setOnTouchListener(new View.OnTouchListener(){
            float x,y;int ox,oy;boolean drag;
            public boolean onTouch(View v,MotionEvent e){
                int w=c.getResources().getDisplayMetrics().widthPixels,h=c.getResources().getDisplayMetrics().heightPixels;
                if(panel==null)return true;
                if(e.getAction()==0){ui.removeCallbacks(dim);panel.setAlpha(1);x=e.getRawX();y=e.getRawY();ox=params.x;oy=params.y;drag=false;}
                else if(e.getAction()==2){
                    drag|=Math.abs(x-e.getRawX())+Math.abs(y-e.getRawY())>dp(6);
                    if(drag){params.x=Math.max(0,Math.min(w-panel.getWidth(),ox+(int)(e.getRawX()-x)));
                        params.y=Math.max(0,Math.min(h-panel.getHeight()-dp(32),oy+(int)(e.getRawY()-y)));wm.updateViewLayout(panel,params);}
                }else if(e.getAction()==1){
                    if(!drag)render(!expanded);
                    else{params.x=params.x+panel.getWidth()/2>w/2?w-panel.getWidth():0;wm.updateViewLayout(panel,params);if(!expanded)ui.postDelayed(dim,4500);}
                }
                return true;
            }
        });
        if(open){
            ScrollView scroll=new ScrollView(c);LinearLayout items=new LinearLayout(c);items.setOrientation(LinearLayout.VERTICAL);scroll.addView(items);
            if(rows.isEmpty())items.addView(label("暂无待处理或执行中的会话"));
            for(Row r:rows){
                TextView title=label(r.title);title.setMaxLines(2);items.addView(title);
                title.setOnClickListener(v->{render(false);launch(r.open);});
                if(r.send!=null){
                    TextView doIt=label(r.prompt==null?"停止会话…":"直接回复…");doIt.setTextColor(0xffffcb8c);items.addView(doIt);
                    doIt.setOnClickListener(v->edit(r));
                }
            }
            panel.addView(scroll,dp(294),Math.min(dp(330),dp(62+rows.size()*85)));
            TextView focus=label("打开 Focus 工作台");focus.setTextColor(0xff9dd7ff);panel.addView(focus);
            focus.setOnClickListener(v->{render(false);launch(new Intent(c,MainActivity.class).setAction("dev.amo.WIDGET"));});
        }else ui.postDelayed(dim,4500);
        wm.updateViewLayout(panel,params);
    }
    private void launch(Intent i){if(!locked())c.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));}
    private void edit(Row r){
        if(locked()){remove();return;}
        editing=true;panel.removeAllViews();
        panel.addView(label(r.title),dp(292),-2);
        EditText input=new EditText(c);input.setTextColor(Color.WHITE);input.setMaxLines(4);
        if(r.prompt!=null){
            params.flags&=~WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE;
            panel.addView(label(r.prompt),dp(292),-2);panel.addView(input,dp(292),-2);
        }
        TextView send=label(r.prompt==null?"确认停止当前执行":"发送回答"),cancel=label("取消");
        send.setTextColor(0xffffcb8c);panel.addView(send);panel.addView(cancel);
        cancel.setOnClickListener(v->render(true));
        send.setOnClickListener(v->{
            String text=input.getText().toString().trim();
            if(locked()||r.prompt!=null&&(text.isEmpty()||text.length()>4096))return;
            render(false);r.send.accept(text);
        });
        wm.updateViewLayout(panel,params);
    }
    private void remove(){
        ui.removeCallbacks(dim);if(panel!=null)try{wm.removeView(panel);}catch(Exception ignored){}
        panel=null;editing=false;expanded=false;
    }
    void close(){ui.post(()->{closed=true;remove();});}
}

package dev.amo.studio.direct;

import android.app.PendingIntent;
import android.appwidget.*;
import android.content.*;
import android.widget.RemoteViews;
import java.text.DateFormat;
import java.util.Date;

// Only aggregate counts are exposed to the launcher.
public final class FocusWidget extends AppWidgetProvider {
    static void publish(Context c,int pending,int running,int errors,int online,int total){
        c.getSharedPreferences("widget",0).edit().putInt("waiting",pending).putInt("running",running)
            .putInt("errors",errors).putInt("online",online).putInt("total",total).putLong("time",System.currentTimeMillis()).apply();
        update(c);
    }
    private static int res(Context c,String type,String name){return c.getResources().getIdentifier(name,type,c.getPackageName());}
    @Override public void onUpdate(Context c,AppWidgetManager manager,int[] ids){update(c);}
    static void update(Context c){
        AppWidgetManager manager=AppWidgetManager.getInstance(c);
        ComponentName component=new ComponentName(c,FocusWidget.class);
        if(manager.getAppWidgetIds(component).length==0)return;
        SharedPreferences data=c.getSharedPreferences("widget",0);
        RemoteViews view=new RemoteViews(c.getPackageName(),res(c,"layout","focus_widget"));
        for(String key:new String[]{"waiting","running","errors"}){
            String label="waiting".equals(key)?"待处理":"running".equals(key)?"执行中":"异常";
            view.setTextViewText(res(c,"id",key),label+" "+data.getInt(key,0));
        }
        int total=data.getInt("total",0);
        if(total>0)view.setTextViewText(res(c,"id","status"),data.getInt("online",0)+"/"+total+" 台在线  ·  "+DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(data.getLong("time",0)))+" 更新");
        Intent intent=new Intent(c,MainActivity.class).setAction("dev.amo.WIDGET");
        view.setOnClickPendingIntent(res(c,"id","panel"),PendingIntent.getActivity(c,3,intent,PendingIntent.FLAG_IMMUTABLE));
        manager.updateAppWidget(component,view);
    }
}

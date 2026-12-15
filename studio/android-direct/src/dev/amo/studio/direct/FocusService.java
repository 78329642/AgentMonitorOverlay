package dev.amo.studio.direct;

import android.app.*;
import android.content.Intent;
import android.os.IBinder;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

public final class FocusService extends Service {
    private static final String WATCH="connection", ALERT="focus";
    private final ScheduledExecutorService worker=Executors.newSingleThreadScheduledExecutor();
    private final Map<String,FocusChanges> snapshots=new HashMap<>();
    private Devices devices;
    private NotificationManager manager;

    @Override public IBinder onBind(Intent intent) { return null; }
    @Override public void onCreate() {
        super.onCreate();
        devices=new Devices(this);
        manager=getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(WATCH,"电脑连接",NotificationManager.IMPORTANCE_LOW));
        manager.createNotificationChannel(new NotificationChannel(ALERT,"Focus 任务提醒",NotificationManager.IMPORTANCE_HIGH));
        Intent stop=new Intent(this,FocusService.class).setAction("stop");
        startForeground(1,notification(WATCH,"Studio 远程","正在检查已配对电脑的任务状态").setOngoing(true)
            .addAction(new Notification.Action.Builder(null,"停止检查",PendingIntent.getService(this,1,stop,PendingIntent.FLAG_IMMUTABLE)).build()).build());
        worker.scheduleWithFixedDelay(this::poll,0,10,TimeUnit.SECONDS);
    }
    @Override public int onStartCommand(Intent intent,int flags,int id) {
        if(intent!=null && "stop".equals(intent.getAction())) stopSelf();
        return START_NOT_STICKY;
    }
    @Override public void onDestroy() {
        worker.shutdownNow();
        super.onDestroy();
    }
    private Notification.Builder notification(String channel,String title,String text) {
        return new Notification.Builder(this,channel).setSmallIcon(android.R.drawable.stat_notify_chat)
            .setVisibility(Notification.VISIBILITY_PRIVATE).setContentTitle(title).setContentText(text)
            .setContentIntent(PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class),PendingIntent.FLAG_IMMUTABLE));
    }

    private JSONArray peers() throws Exception {
        return devices.request(new JSONObject().put("op","state")).getJSONArray("peers");
    }
    private void poll() {
        try {
            JSONArray peers=peers();
            if(peers.length()==0 || !manager.areNotificationsEnabled() ||
                manager.getNotificationChannel(ALERT).getImportance()==NotificationManager.IMPORTANCE_NONE) {
                stopSelf();
                return;
            }
            Set<String> active=new HashSet<>();
            for(int i=0;i<peers.length()&&!worker.isShutdown();i++) {
                JSONObject peer=peers.getJSONObject(i);
                String id=peer.getString("id");
                active.add(id);
                try { check(id,peer.getString("name")); }
                catch(Exception offline) { /* Keep the last successful snapshot across disconnects. */ }
            }
            snapshots.keySet().retainAll(active);
        } catch(Exception unavailable) {
            android.util.Log.w("StudioDirect","Focus poll failed: "+unavailable.getClass().getSimpleName());
        }
    }
    private void check(String id,String name) throws Exception {
        JSONObject action=new JSONObject().put("op","list").put("edition",2).put("directory",true).put("focus",true);
        JSONObject reply=devices.request(new JSONObject().put("op","command").put("id",id).put("action",action));
        String scope=reply.optString("scope");
        FocusChanges last=snapshots.get(id);
        FocusChanges next=new FocusChanges(last!=null && scope.equals(last.scope)?last:null);
        next.scope=scope;
        JSONArray sessions=reply.getJSONArray("sessions");
        for(int i=0;i<sessions.length();i++) {
            JSONObject s=sessions.getJSONObject(i);
            if(s.optBoolean("archived") || "sub".equals(s.optString("kind"))) continue;
            String key=s.getString("id"), status=s.getString("status");
            if("approval".equals(s.optString("waiting"))) status="awaiting-approval";
            if("question".equals(s.optString("waiting"))) status="awaiting-answer";
            next.session(key,s.optString("taskId",key),s.getString("title"),status,s.isNull("endedAt")?"":s.getString("endedAt"));
        }
        JSONArray tasks=reply.getJSONObject("directory").getJSONArray("tasks");
        for(int i=0;i<tasks.length();i++) {
            JSONObject task=tasks.getJSONObject(i);
            if(!task.optBoolean("archived")) next.task(task.getString("id"),task.getString("title"),task.getString("column"));
        }
        snapshots.put(id,next);
        if(next.alerts.isEmpty() || worker.isShutdown()) return;
        JSONArray paired=peers();
        for(int i=0;i<paired.length();i++) if(id.equals(paired.getJSONObject(i).getString("id"))) {
            for(Map.Entry<String,String> alert:next.alerts.entrySet()) {
                manager.notify(id+":"+alert.getKey(),2,notification(ALERT,"Focus · "+name,alert.getValue()).setAutoCancel(true).build());
            }
            break;
        }
    }
}

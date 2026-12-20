package dev.amo.studio.direct;

import android.content.Context;
import org.json.*;
import java.util.*;

final class FocusStore {
    private final LocalCache cache;
    FocusStore(Context ctx,Devices devices){cache=new LocalCache(ctx,devices);}
    private JSONObject read(String key)throws Exception{
        JSONObject data=cache.request(new JSONObject().put("op","read").put("key",key)).optJSONObject("data");
        return data==null?new JSONObject():data;
    }
    private void save(String key,JSONObject data)throws Exception{
        cache.request(new JSONObject().put("op","save").put("key",key).put("data",data));
    }
    private static String key(String peer){return "pc/"+peer+"/focus";}
    JSONObject load(String peer)throws Exception{
        synchronized(FocusStore.class){return read(key(peer));}
    }
    JSONObject prefs()throws Exception{
        synchronized(FocusStore.class){return read("focusPrefs");}
    }
    static boolean allowed(JSONObject options,String kind,String peer){
        int now=Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
        if(options.optBoolean("quiet")&&FocusChanges.quiet(now,options.optInt("from",22),options.optInt("to",8)))return false;
        return options.optBoolean(kind,true)&&!options.optBoolean("mute-"+peer);
    }
    void record(String id,FocusChanges state,long cursor,JSONArray notices)throws Exception{
        synchronized(FocusStore.class){
            JSONObject data=read(key(id));
            if(!state.scope.equals(data.optString("scope")))data=new JSONObject();
            JSONArray old=data.optJSONArray("history"),history=new JSONArray();
            for(int i=notices.length()-1;i>=0&&history.length()<100;i--)history.put(notices.get(i));
            if(old!=null)for(int i=0;i<old.length()&&history.length()<100;i++)history.put(old.get(i));
            save(key(id),data.put("scope",state.scope).put("cursor",cursor).put("snapshot",new JSONObject(state.current)).put("history",history));
        }
    }
    JSONObject api(JSONObject input,JSONArray peers)throws Exception{
        synchronized(FocusStore.class){
            if(input.has("settings"))save("focusPrefs",input.getJSONObject("settings"));
            JSONArray items=new JSONArray();
            for(int i=0;i<peers.length();i++){
                String id=peers.getJSONObject(i).getString("id");
                JSONObject data=read(key(id));
                JSONArray history=data.optJSONArray("history");
                if(history==null)continue;
                boolean dirty=false;
                if(input.optBoolean("clearHistory")){history=new JSONArray();dirty=true;}
                for(int k=0;k<history.length();k++){
                    JSONObject notice=history.getJSONObject(k);
                    if(notice.getString("id").equals(input.optString("snooze"))){
                        int minutes=input.optInt("minutes");
                        if(minutes>0)notice.put("due",System.currentTimeMillis()+Math.min(1440,minutes)*60000L);
                        else notice.remove("due");
                        dirty=true;
                    }
                    if(input.optBoolean("markAll")||notice.getString("id").equals(input.optString("mark"))){notice.put("read",true);dirty=true;}
                    items.put(notice);
                }
                if(dirty)save(key(id),data.put("history",history));
            }
            return new JSONObject().put("settings",prefs()).put("items",items);
        }
    }
}

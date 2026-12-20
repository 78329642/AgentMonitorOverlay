package dev.amo.studio.direct;

import java.util.*;

final class FocusChanges {
    static final class Alert {
        final String text, task, session, item;
        Alert(String text,String task,String session,String item) {
            this.text=text; this.task=task; this.session=session; this.item=item;
        }
    }
    String scope;
    boolean busy;
    private final Map<String,String> previous;
    final Map<String,String> current=new HashMap<>();
    final Map<String,Alert> alerts=new LinkedHashMap<>();

    FocusChanges(FocusChanges last) { previous=last==null?null:last.current; }

    // IDs can contain punctuation. Keep the task, session and individual requests independent.
    static String sessionKey(String session) { return "s"+session.length()+":"+session; }
    boolean contains(String tag) { return current.containsKey(tag); }
    void request(String session,String task,String title,String id,boolean approval) {
        String key=sessionKey(session)+"/"+id;
        current.put(key,"waiting");
        busy=true;
        if(previous!=null&&!previous.containsKey(key))
            alerts.put(key,new Alert((approval?"等待审批":"等待回复")+" · "+title,task,session,id));
    }
    void session(String session,String task,String title,String status,String end) {
        String key=sessionKey(session);
        String state=status+"|"+end;
        current.put(key,state);
        busy|="running".equals(status)||status.startsWith("awaiting");
        if(previous==null || state.equals(previous.get(key))) return;
        String old=previous.get(key);
        // Resolving a request and changing the session state can arrive in separate host events.
        if(("awaiting-answer".equals(status)||"awaiting-approval".equals(status))&&previous.keySet().stream().anyMatch(k->k.startsWith(key+"/")))return;
        String label;
        switch(status) {
            case "awaiting-approval": label="等待审批"; break;
            case "awaiting-answer": label="等待回复"; break;
            case "awaiting-review": label="等待审核"; break;
            case "error": label="运行出错"; break;
            case "interrupted": label="已中断"; break;
            case "idle":
                if(end.isEmpty() && (old==null || old.startsWith("idle|"))) return;
                label="本轮结束"; break;
            case "completed": label="已完成"; break;
            default: return;
        }
        alerts.put(key,new Alert(label+" · "+title,task,session,""));
    }
    void task(String id,String title,String column) {
        String key="t"+id;
        String old=previous==null?null:previous.get(key);
        current.put(key,column);
        if(old!=null && !old.equals(column) && column.equals("done"))
            alerts.put(key,new Alert("任务完成 · "+title,id,"",""));
    }
    void attention(String key,String task,String session,String label) {
        current.put(key,"attention");
        if(previous!=null&&!previous.containsKey(key))alerts.put(key,new Alert(label,task,session,""));
    }
    static boolean quiet(int hour,int start,int end){
        return start<end?hour>=start&&hour<end:hour>=start||hour<end;
    }
    static int delay(int failures,boolean busy) {
        return failures==0?(busy?10:30):Math.min(120,10<<Math.min(4,failures-1));
    }
}

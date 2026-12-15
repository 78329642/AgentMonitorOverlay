package dev.amo.studio.direct;

import java.util.*;

final class FocusChanges {
    String scope;
    private final Map<String,String> previous;
    private final Map<String,String> current=new HashMap<>();
    final Map<String,String> alerts=new LinkedHashMap<>();

    FocusChanges(FocusChanges last) { previous=last==null?null:last.current; }

    void session(String key,String task,String title,String status,String end) {
        String state=status+"|"+end;
        current.put(key,state);
        if(previous==null || state.equals(previous.get(key))) return;
        String old=previous.get(key);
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
        alerts.put(task,label+" · "+title);
    }

    void task(String id,String title,String column) {
        String old=previous==null?null:previous.get("task:"+id);
        current.put("task:"+id,column);
        if(old!=null && !old.equals(column) && column.equals("done")) alerts.put(id,"任务完成 · "+title);
    }
}

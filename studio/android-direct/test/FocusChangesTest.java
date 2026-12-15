package dev.amo.studio.direct;

public class FocusChangesTest {
    static FocusChanges sample(FocusChanges last,String status,String end,int count) {
        FocusChanges changes=new FocusChanges(last);
        changes.session("s","t","示例",status,end);
        changes.task("t","示例","doing");
        if(changes.alerts.size()!=count) throw new AssertionError(status+" "+changes.alerts);
        return changes;
    }

    public static void main(String[] args) {
        FocusChanges state=sample(null,"idle","1",0);
        state=sample(state,"idle","1",0);
        state=sample(state,"idle","2",1);
        for(String status:new String[]{"awaiting-approval","awaiting-answer","awaiting-review","interrupted","error","completed","idle"}) {
            state=sample(state,"running","",0);
            state=sample(state,status,"",1);
            state=sample(state,status,"",0);
        }
        FocusChanges done=new FocusChanges(state);
        done.task("t","示例","done");
        if(done.alerts.size()!=1) throw new AssertionError();
    }
}

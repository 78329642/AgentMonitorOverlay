package dev.amo.studio.direct;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import org.json.*;

/** Public release downloads never use the paired PC transport, credentials or trust store. */
final class GithubUpdates {
    private static final String REPO="mrLeelin/AgentMonitorOverlay";
    private static final String TAG="amo-android-v";
    private static final String VERSION="[0-9]{1,4}\\.[0-9]{1,3}\\.[0-9]{1,3}";
    private static String asset(String version,String name) {
        return "https://github.com/"+REPO+"/releases/download/"+TAG+version+"/"+name;
    }
    private static HttpURLConnection open(String address) throws IOException {
        URL url=new URL(address);
        for(int i=0;i<5;i++){
            String host=url.getHost();
            if(!"https".equals(url.getProtocol())||!("api.github.com".equals(host)||"github.com".equals(host)||host.endsWith(".githubusercontent.com")))throw new IOException();
            HttpURLConnection c=(HttpURLConnection)url.openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(15000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent","AMO-Studio-Android");
            try {
                int status=c.getResponseCode();
                if(status==200)return c;
                if(status<300||status>=400||c.getHeaderField("Location")==null)throw new IOException();
                url=new URL(url,c.getHeaderField("Location"));
            } catch(IOException e){c.disconnect();throw e;}
            c.disconnect();
        }
        throw new IOException();
    }
    private static String read(String url,int limit) throws IOException {
        HttpURLConnection c=open(url);
        try(InputStream in=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[16384];
            for(int n;(n=in.read(buf))!=-1;){
                if(out.size()+n>limit)throw new IOException();
                out.write(buf,0,n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        } finally {c.disconnect();}
    }
    static JSONObject check(boolean beta) throws Devices.Rejected {
        try {
            long best=-1;
            String version=null;
            int size=0;
            boolean preview=false;
            for(int page=1;page<=5;page++){
                JSONArray releases=new JSONArray(read("https://api.github.com/repos/"+REPO+"/releases?per_page=50&page="+page,8*1024*1024));
                for(int i=0;i<releases.length();i++){
                    JSONObject r=releases.getJSONObject(i);
                    if(r.optBoolean("draft")||(!beta&&r.optBoolean("prerelease")))continue;
                    String tag=r.optString("tag_name");
                    if(!tag.matches(TAG+VERSION))continue;
                    String v=tag.substring(TAG.length());
                    String[] parts=v.split("\\.");
                    long rank=Long.parseLong(parts[0])*1000000+Long.parseLong(parts[1])*1000+Long.parseLong(parts[2]);
                    if(rank<=best)continue;
                    JSONArray assets=r.getJSONArray("assets");
                    boolean meta=false;
                    int bytes=0;
                    for(int j=0;j<assets.length();j++){
                        JSONObject a=assets.getJSONObject(j);
                        if("android.json".equals(a.optString("name")))meta=true;
                        if(("Studio-Remote-"+v+".apk").equals(a.optString("name")))bytes=a.getInt("size");
                    }
                    if(meta&&bytes>0&&bytes<=20*1024*1024){
                        best=rank;version=v;size=bytes;preview=r.optBoolean("prerelease");
                    }
                }
                if(version!=null||releases.length()<50)break;
            }
            if(version==null)return new JSONObject();
            JSONObject meta=new JSONObject(read(asset(version,"android.json"),16384));
            if(!version.equals(meta.getString("versionName"))||meta.getLong("versionCode")!=best||!meta.getString("sha256").matches("[a-f0-9]{64}"))throw new Devices.Rejected("发布版本信息不匹配，请联系发布人");
            return meta.put("size",size).put("preview",preview);
        }catch(Devices.Rejected e){throw e;}
        catch(Exception e){throw new Devices.Rejected("无法检查 GitHub 更新，请稍后重试或从电脑更新");}
    }

    static void download(MainActivity activity,String version,int size,OutputStream out) throws Devices.Rejected {
        if(!version.matches(VERSION)||size<=0||size>20*1024*1024)throw new Devices.Rejected("安装包信息无效");
        try {
            HttpURLConnection c=open(asset(version,"Studio-Remote-"+version+".apk"));
            try(InputStream in=c.getInputStream()){
                int offset=0,last=-1;
                byte[] buf=new byte[32768];
                for(int n;(n=in.read(buf))!=-1;){
                    offset+=n;
                    if(offset>size)throw new IOException();
                    out.write(buf,0,n);
                    int percent=offset*100/size;
                    if(last!=percent)activity.runOnUiThread(()->activity.reportProgress(percent));
                    last=percent;
                }
                if(offset!=size)throw new IOException();
            } finally {c.disconnect();}
        } catch(Exception e){throw new Devices.Rejected("GitHub 安装包下载失败，请重试");}
    }
}

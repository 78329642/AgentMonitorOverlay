package dev.amo.studio.direct;

import android.content.*;
import android.content.pm.*;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import java.io.*;
import java.security.MessageDigest;
import java.util.Arrays;
import org.json.JSONObject;

/** The sole exported URI grant is read-only and points at a verified, private staging file. */
public final class UpdateProvider extends ContentProvider {
    private static final Uri URI = Uri.parse("content://dev.amo.studio.direct.update/Studio.apk");
    private static final String MIME = "application/vnd.android.package-archive";
    private static File file(Context context) { return new File(context.getCacheDir(),"Studio.apk"); }
    @Override public boolean onCreate(){ return true; }
    @Override public String getType(Uri uri){return URI.equals(uri) ? MIME : null;}
    @Override public Cursor query(Uri uri,String[] projection,String selection,String[] args,String sort) {
        if(!URI.equals(uri))return null;
        String[] columns=projection==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:projection;
        MatrixCursor c=new MatrixCursor(columns);
        MatrixCursor.RowBuilder row=c.newRow();
        for(String column:columns) {
            if(OpenableColumns.DISPLAY_NAME.equals(column))row.add("Studio.apk");
            else if(OpenableColumns.SIZE.equals(column))row.add(file(getContext()).length());
            else row.add(null);
        }
        return c;
    }
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
        if(!URI.equals(uri)||!"r".equals(mode))throw new FileNotFoundException();
        return ParcelFileDescriptor.open(file(getContext()),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Uri insert(Uri uri,ContentValues data){throw new UnsupportedOperationException();}
    @Override public int delete(Uri uri,String s,String[] args){throw new UnsupportedOperationException();}
    @Override public int update(Uri uri,ContentValues values,String s,String[] args){throw new UnsupportedOperationException();}

    static JSONObject install(MainActivity activity, Devices devices, JSONObject input) throws Exception {
        String id=input.optString("id"), sha=input.getString("sha256");
        JSONObject github=input.optJSONObject("github");
        if(!sha.matches("[a-f0-9]{64}"))throw new Devices.Rejected("安装包校验信息无效");
        PackageManager pm=activity.getPackageManager();
        if(!pm.canRequestPackageInstalls()){
            activity.runOnUiThread(()->activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName()))));
            throw new Devices.Rejected("如需更新，请在系统中允许此来源，返回后再点下载并安装");
        }
        int offset=0,total=-1;
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        File next=new File(activity.getCacheDir(),"download.apk");
        try {
            try(OutputStream out=new java.security.DigestOutputStream(new FileOutputStream(next),digest)){
                if(github!=null)GithubUpdates.download(activity,github.getString("versionName"),github.getInt("size"),out);
                else do {
                    JSONObject action=new JSONObject().put("op","appUpdate").put("offset",offset).put("sha256",sha);
                    JSONObject part=devices.request(new JSONObject().put("op","command").put("id",id).put("action",action)).getJSONObject("chunk");
                    if(total<0)total=part.getInt("size");
                    if(total<=0||total>20*1024*1024||part.getInt("size")!=total||offset!=part.getInt("offset")||!sha.equals(part.getString("sha256"))) throw new Devices.Rejected("电脑上的安装包已改变，请重新检查");
                    byte[] bytes=Base64.decode(part.getString("content"),Base64.NO_WRAP);
                    if(bytes.length==0||offset+bytes.length>total)throw new Devices.Rejected("安装包下载不完整");
                    out.write(bytes);
                    offset+=bytes.length;
                    final int progress=offset*100/total;
                    activity.runOnUiThread(()->activity.reportProgress(progress));
                }while(offset<total);
            }
            if(!sha.equals(Devices.hex(digest.digest())))throw new Devices.Rejected("安装包校验未通过");
            PackageInfo here=pm.getPackageInfo(activity.getPackageName(),PackageManager.GET_SIGNING_CERTIFICATES);
            PackageInfo candidate=pm.getPackageArchiveInfo(next.getPath(),PackageManager.GET_SIGNING_CERTIFICATES);
            if(candidate==null || !here.packageName.equals(candidate.packageName) || candidate.getLongVersionCode()<=here.getLongVersionCode() ||
                (github!=null&&(!github.getString("versionName").equals(candidate.versionName)||github.getLong("versionCode")!=candidate.getLongVersionCode())) ||
                here.signingInfo==null || candidate.signingInfo==null || here.signingInfo.getApkContentsSigners().length==0 ||
                !Arrays.equals(here.signingInfo.getApkContentsSigners(),candidate.signingInfo.getApkContentsSigners())) {
                throw new Devices.Rejected("安装包版本、应用名称或签名不匹配，已取消");
            }
            if(!next.renameTo(file(activity)))throw new Devices.Rejected("安装包保存失败");
            activity.runOnUiThread(()->{
                if(!activity.isDestroyed()&&!activity.isFinishing())activity.startActivity(new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(URI,MIME).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
            });
            return new JSONObject();
        } finally { if(next.exists())next.delete(); }
    }
}

package dev.amo.studio.direct;

import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import java.io.*;
import org.json.JSONObject;

final class PhoneInput {
    static JSONObject file(Context c,Uri uri)throws Exception{
        if(uri==null||!"content".equals(uri.getScheme())||uri.getAuthority()==null||uri.getAuthority().startsWith(c.getPackageName()))throw new IOException();
        String name="附件",mime=c.getContentResolver().getType(uri);
        try(Cursor rows=c.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)){
            if(rows!=null&&rows.moveToFirst()&&rows.getString(0)!=null)name=rows.getString(0);
        }
        try(InputStream in=c.getContentResolver().openInputStream(uri);ByteArrayOutputStream data=new ByteArrayOutputStream()){
            byte[] buffer=new byte[16384];int length;
            while((length=in.read(buffer))!=-1){
                if(data.size()+length>3145728)throw new IOException();
                data.write(buffer,0,length);
            }
            if(data.size()==0)throw new IOException();
            return new JSONObject().put("name",name.substring(0,Math.min(name.length(),120))).put("mime",mime==null?"application/octet-stream":mime)
                .put("data",Base64.encodeToString(data.toByteArray(),Base64.NO_WRAP));
        }
    }
}

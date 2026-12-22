package dev.amo.studio.direct;

import android.content.Context;
import android.util.AtomicFile;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Comparator;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

/** The cache may be reset independently from the pairing vault. Never use a client string as a relative path. */
final class LocalCache {
    private final File dir;
    private final Devices devices;
    LocalCache(Context context, Devices devices) {
        dir = new File(context.getNoBackupFilesDir(),"direct-data");
        this.devices = devices;
    }
    private String name(String key) throws Exception {
        if ("prefs".equals(key)||"focusPrefs".equals(key)) return key;
        if (!key.matches("pc/[0-9a-f-]{36}/(list|focus|(history|draft)/[A-Za-z0-9._:-]{1,160})")) throw new IOException("cache key");
        String[] parts = key.split("/");
        String digest=Devices.hex(MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8)));
        return "pc-"+parts[1]+"-"+parts[2]+"-"+digest;
    }
    private void limit() {
        File[] files = dir.listFiles(f->f.getName().contains("-history-"));
        if (files == null) return;
        Arrays.sort(files, Comparator.comparingLong(File::lastModified).reversed());
        long total=0;
        for(int i=0;i<files.length;i++) {
            total+=files[i].length();
            if (i>=60||total>48L*1024*1024) new AtomicFile(files[i]).delete();
        }
    }
    JSONObject request(JSONObject input) throws Exception {
        String key=input.getString("key"), op=input.getString("op");
        JSONObject out=new JSONObject();
        if ("clear".equals(op)) {
            if (!key.matches("pc/([0-9a-f-]{36}/)?")) throw new IOException("cache group");
            File[] files=dir.listFiles(f->f.getName().startsWith(key.replace('/','-')));
            if(files!=null) for(File f:files) {
                new AtomicFile(f).delete();
                if(f.exists())throw new IOException("cache delete");
            }
            return out;
        }
        AtomicFile file = new AtomicFile(new File(dir,name(key)));
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        if ("read".equals(op)) {
            if (!file.getBaseFile().exists()) return out;
            byte[] contents=file.readFully();
            cipher.init(Cipher.DECRYPT_MODE,devices.key(),new GCMParameterSpec(128,contents,0,12));
            cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
            byte[] raw=cipher.doFinal(contents,12,contents.length-12);
            return out.put("data",new JSONObject(new String(raw,StandardCharsets.UTF_8)));
        }
        if (!"save".equals(op)) throw new IOException("cache op");
        if (input.isNull("data")) {file.delete();return out;}
        byte[] raw=input.getJSONObject("data").toString().getBytes(StandardCharsets.UTF_8);
        if(raw.length>3500000)throw new IOException("cache size");
        cipher.init(Cipher.ENCRYPT_MODE,devices.key());
        cipher.updateAAD(key.getBytes(StandardCharsets.UTF_8));
        byte[] bytes=cipher.doFinal(raw);
        if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException("cache dir");
        FileOutputStream stream=file.startWrite();
        try {stream.write(cipher.getIV());stream.write(bytes);file.finishWrite(stream);}
        catch (IOException e) {file.failWrite(stream);throw e;}
        if (key.contains("/history/")) limit();
        return out;
    }
}

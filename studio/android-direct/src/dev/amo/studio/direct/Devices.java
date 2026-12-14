package dev.amo.studio.direct;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Locale;
import java.util.UUID;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.*;
import org.json.*;

final class Devices {
    static class Rejected extends Exception { Rejected(String message) { super(message); } }
    private static final String ALIAS = "studio.direct.v1";
    private final SharedPreferences prefs;
    Devices(Context context) { prefs = context.getSharedPreferences("paired", Context.MODE_PRIVATE); }

    synchronized SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey)store.getKey(ALIAS,null);
        KeyGenerator gen = KeyGenerator.getInstance("AES","AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    private JSONArray read() throws Exception {
        String raw = prefs.getString("devices",null);
        if (raw == null) return new JSONArray();
        String[] parts = raw.split(":");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(parts[0],Base64.NO_WRAP)));
        return new JSONArray(new String(cipher.doFinal(Base64.decode(parts[1],Base64.NO_WRAP)),StandardCharsets.UTF_8));
    }
    private void save(JSONArray arr) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key());
        String encrypted = Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP) + ":" +
            Base64.encodeToString(cipher.doFinal(arr.toString().getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
        if (!prefs.edit().putString("devices",encrypted).commit()) throw new Rejected("无法保存配对，请检查手机空间");
    }
    static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder();
        for (byte b: bytes) out.append(String.format(Locale.ROOT,"%02x",b & 255));
        return out.toString();
    }
    private static String hash(String s) throws Exception {
        return hex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
    }
    JSONObject request(JSONObject input) throws Exception {
        JSONArray peers = read();
        String op = input.getString("op");
        if ("pair".equals(op)) {
            String name = input.getString("name").trim(), code = input.getString("code"), address = input.getString("address");
            if (!code.matches("[0-9]{6}") || name.isEmpty() || name.length()>50) throw new Rejected("请检查设备名称和六位配对码");
            byte[] key = new byte[32];
            new SecureRandom().nextBytes(key);
            String secret = hex(key), digest = hash(secret);
            Pin trust = new Pin(input.optString("pin",""));
            JSONObject remote = post(address,trust,null,new JSONObject().put("name",name).put("code",code).put("digest",digest));
            JSONObject peer = new JSONObject().put("id",UUID.randomUUID().toString()).put("name",remote.getString("name"))
                .put("address",address).put("pin",trust.actual).put("secret",secret)
                .put("check",hash(trust.actual + ":" + digest).substring(0,8).toUpperCase(Locale.ROOT));
            JSONArray next = new JSONArray().put(peer);
            for (int i=0; i<peers.length(); i++) next.put(peers.get(i));
            save(next);
            peers = next;
        } else if ("forget".equals(op) || "command".equals(op) || "relocate".equals(op)) {
            int i = 0;
            while (i < peers.length() && !peers.getJSONObject(i).getString("id").equals(input.getString("id"))) i++;
            if (i == peers.length()) throw new Rejected("请先配对电脑");
            if ("forget".equals(op)) { peers.remove(i); save(peers); }
            else {
                JSONObject peer = peers.getJSONObject(i);
                if ("relocate".equals(op)) {
                    String next=input.getString("address");
                    post(next,new Pin(peer.getString("pin")),peer.getString("secret"),new JSONObject().put("op","list"));
                    peer.put("address",next);
                    save(peers);
                } else return post(peer.getString("address"),new Pin(peer.getString("pin")),peer.getString("secret"),input.getJSONObject("action"));
            }
        } else if (!"state".equals(op)) throw new Rejected("操作不可用");
        for (int i=0;i<peers.length();i++) {
            peers.getJSONObject(i).remove("secret");
            peers.getJSONObject(i).remove("pin");
        }
        return new JSONObject().put("name", Build.MODEL).put("peers",peers);
    }

    // Manual pairing sends only the one-time code and a digest. The person enters the phone's
    // certificate + digest check on the PC before any grant. Subsequent requests require the pin.
    private static final class Pin implements X509TrustManager {
        final String expected;
        String actual;
        Pin(String pin) { expected = pin; }
        public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        public void checkClientTrusted(X509Certificate[] chain,String auth) throws CertificateException { throw new CertificateException(); }
        public void checkServerTrusted(X509Certificate[] chain,String auth) throws CertificateException {
            try {
                chain[0].checkValidity();
                actual = hex(MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded()));
                if (!expected.isEmpty() && !expected.equals(actual)) throw new CertificateException();
            } catch (GeneralSecurityException e) { throw new CertificateException(e); }
        }
    }
    private static JSONObject post(String address, Pin trust, String secret, JSONObject data) throws Exception {
        if (!address.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}:47862")) throw new Rejected("请输入内网 IPv4 地址和端口 47862");
        String ip = address.split(":")[0];
        for(String part : ip.split("\\.")) if (!Integer.toString(Integer.parseInt(part)).equals(part) || Integer.parseInt(part)>255) throw new Rejected("电脑地址无效");
        if (!ip.matches("(10\\.|192\\.168\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.|100\\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\\.).*")) throw new Rejected("仅支持内网地址");
        if (secret != null && !trust.expected.matches("[0-9a-f]{64}")) throw new Rejected("请重新配对");
        SSLContext tls = SSLContext.getInstance("TLS");
        tls.init(null,new TrustManager[]{trust},null);
        URL url = new URL("https://" + address + (secret == null ? "/v1/pair" : "/v1/command"));
        HttpsURLConnection c = (HttpsURLConnection)url.openConnection(Proxy.NO_PROXY);
        try {
            c.setSSLSocketFactory(tls.getSocketFactory());
            c.setHostnameVerifier((host,session) -> ip.equals(host) && trust.actual != null && (secret == null || trust.expected.equals(trust.actual)));
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(6000);
            c.setReadTimeout(18000);
            c.setRequestMethod("POST");
            c.setRequestProperty("Content-Type","application/json");
            c.setRequestProperty("Connection","close");
            if (secret != null) c.setRequestProperty("Authorization","Bearer " + secret);
            byte[] bytes = data.toString().getBytes(StandardCharsets.UTF_8);
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
            int status = c.getResponseCode();
            try (InputStream in = status == 200 ? c.getInputStream() : c.getErrorStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int len;
                while ((len = in.read(buf)) != -1) {
                    if (out.size()+len > 4000000) throw new Rejected("消息过大，请在电脑上查看");
                    out.write(buf,0,len);
                }
                JSONObject body = new JSONObject(out.toString("UTF-8"));
                if (status != 200) throw new Rejected(body.optString("error","请求未完成"));
                return body;
            }
        } finally { c.disconnect(); }
    }
}

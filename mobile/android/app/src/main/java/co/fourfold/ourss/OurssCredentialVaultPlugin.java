package co.fourfold.ourss;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "OurssCredentialVault")
public class OurssCredentialVaultPlugin extends Plugin {
    private static final String ALIAS = "co.fourfold.ourss.credentials";
    private SharedPreferences preferences() {
        return getContext().getSharedPreferences("ourss_credentials", Context.MODE_PRIVATE);
    }
    private String key(PluginCall call) {
        String value = call.getString("key");
        if (value == null || value.isEmpty() || value.length() > 512)
            throw new IllegalArgumentException("Invalid credential key");
        return value;
    }
    private SecretKey secret() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(ALIAS)) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            generator.generateKey();
        }
        return ((KeyStore.SecretKeyEntry) store.getEntry(ALIAS, null)).getSecretKey();
    }
    @PluginMethod
    public synchronized void get(PluginCall call) {
        try {
            String name = key(call);
            String stored = preferences().getString(name, null);
            JSObject result = new JSObject();
            if (stored == null) { result.put("value", JSONObject.NULL); call.resolve(result); return; }
            String[] parts = stored.split(":", 2);
            if (parts.length != 2) throw new IllegalStateException("Invalid credential data");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secret(), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            result.put("value", new String(cipher.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8));
            call.resolve(result);
        } catch (Exception error) { call.reject("Credential storage unavailable", error); }
    }
    @PluginMethod
    public synchronized void set(PluginCall call) {
        try {
            String name = key(call);
            String value = call.getString("value");
            if (value == null || value.getBytes(StandardCharsets.UTF_8).length > 65536)
                throw new IllegalArgumentException("Invalid credential value");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, secret());
            cipher.updateAAD(name.getBytes(StandardCharsets.UTF_8));
            String stored = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" +
                Base64.encodeToString(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
            if (!preferences().edit().putString(name, stored).commit())
                throw new IllegalStateException("Credential write failed");
            call.resolve();
        } catch (Exception error) { call.reject("Credential storage unavailable", error); }
    }
    @PluginMethod
    public synchronized void remove(PluginCall call) {
        try {
            if (!preferences().edit().remove(key(call)).commit())
                throw new IllegalStateException("Credential removal failed");
            call.resolve();
        } catch (Exception error) { call.reject("Credential storage unavailable", error); }
    }
}

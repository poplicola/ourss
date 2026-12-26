package co.fourfold.ourss;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OurssCredentialVaultPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

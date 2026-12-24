package ai.talkbridge.mobile;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        int statusBarBg = Color.parseColor("#040D22");
        int navBarBg = Color.parseColor("#020816");
        EdgeToEdge.enable(
            this,
            SystemBarStyle.dark(statusBarBg),
            SystemBarStyle.dark(navBarBg)
        );
        registerPlugin(TalkBridgeAuthPlugin.class);
        registerPlugin(TalkBridgePhonePlugin.class);
        registerPlugin(TalkBridgeAudioPlugin.class);
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            getWindow().setNavigationBarContrastEnforced(false);
        }
    }
}

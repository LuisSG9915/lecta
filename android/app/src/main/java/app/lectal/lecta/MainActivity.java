package app.lectal.lecta;

import android.os.Bundle;
import app.lectal.lecta.plugins.SecureSessionPlugin;
import app.lectal.lecta.audio.AudioServicePlugin;
import app.lectal.lecta.focus.FocusPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureSessionPlugin.class);
        registerPlugin(FocusPlugin.class);
        registerPlugin(AudioServicePlugin.class);
        super.onCreate(savedInstanceState);
    }
}

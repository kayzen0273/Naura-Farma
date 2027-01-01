package com.nauranfarma.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(IkonPlugin.class);
        registerPlugin(LokasiPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

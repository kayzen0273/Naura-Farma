package com.nauranfarma.app;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Dipanggil dari web: simpan atau hapus sesi login untuk widget layar utama
@CapacitorPlugin(name = "WidgetAplikasi")
public class WidgetPlugin extends Plugin {

    @PluginMethod
    public void simpanSesi(PluginCall call) {
        String token = call.getString("token", "");
        SharedPreferences p = getContext().getSharedPreferences(WidgetNaura.PREF, Context.MODE_PRIVATE);
        p.edit().putString("token", token == null ? "" : token).apply();
        WidgetNaura.perbaruiSemua(getContext());
        call.resolve();
    }

    @PluginMethod
    public void hapusSesi(PluginCall call) {
        getContext().getSharedPreferences(WidgetNaura.PREF, Context.MODE_PRIVATE).edit().remove("token").apply();
        WidgetNaura.perbaruiSemua(getContext());
        call.resolve();
    }
}

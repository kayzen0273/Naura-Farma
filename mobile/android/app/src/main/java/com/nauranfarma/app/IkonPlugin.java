package com.nauranfarma.app;

import android.content.ComponentName;
import android.content.pm.PackageManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Menukar ikon aplikasi di launcher dengan mengaktifkan salah satu activity-alias.
 * Alias yang dipakai harus sudah ada di AndroidManifest.xml.
 */
@CapacitorPlugin(name = "IkonAplikasi")
public class IkonPlugin extends Plugin {

    private static final String[] VARIAN = {
        "default", "dirg", "pahlawan", "batik", "gizi", "kesehatan",
        "sumpah", "kartini", "ibu", "kebangkitan", "anak",
        "hardiknas", "sampah", "donor", "tahunbaru", "kesaktian"
    };

    private static String namaAlias(String id) {
        return "Ikon" + Character.toUpperCase(id.charAt(0)) + id.substring(1);
    }

    @PluginMethod
    public void setIkon(PluginCall call) {
        String id = call.getString("id", "default");
        boolean dikenal = false;
        for (String v : VARIAN) {
            if (v.equals(id)) { dikenal = true; break; }
        }
        if (!dikenal) {
            call.reject("Ikon tidak dikenal: " + id);
            return;
        }

        PackageManager pm = getContext().getPackageManager();
        String pkg = getContext().getPackageName();
        for (String v : VARIAN) {
            ComponentName cn = new ComponentName(pkg, pkg + "." + namaAlias(v));
            int state = v.equals(id)
                ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
            pm.setComponentEnabledSetting(cn, state, PackageManager.DONT_KILL_APP);
        }
        call.resolve();
    }
}

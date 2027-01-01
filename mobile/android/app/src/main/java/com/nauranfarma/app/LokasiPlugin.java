package com.nauranfarma.app;

import android.app.Activity;
import android.content.Intent;
import android.content.IntentSender;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.common.api.ResolvableApiException;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.LocationSettingsRequest;
import com.google.android.gms.location.Priority;

/**
 * Memastikan GPS perangkat aktif. Kalau belum, menampilkan dialog sistem
 * "Akurasi Lokasi" (Google Play Services) dan membalas aktif = true/false.
 */
@CapacitorPlugin(name = "LokasiAplikasi")
public class LokasiPlugin extends Plugin {

    private static final int KODE_NYALAKAN = 7101;

    @PluginMethod
    public void pastikanAktif(PluginCall call) {
        Activity act = getActivity();
        if (act == null) {
            call.reject("Aktivitas tidak tersedia");
            return;
        }
        LocationRequest permintaan = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 10000).build();
        LocationSettingsRequest pengaturan = new LocationSettingsRequest.Builder()
            .addLocationRequest(permintaan)
            .setAlwaysShow(true)
            .build();

        LocationServices.getSettingsClient(act).checkLocationSettings(pengaturan)
            .addOnSuccessListener(act, hasil -> balas(call, true))
            .addOnFailureListener(act, e -> {
                if (e instanceof ResolvableApiException) {
                    try {
                        saveCall(call);
                        ((ResolvableApiException) e).startResolutionForResult(act, KODE_NYALAKAN);
                    } catch (IntentSender.SendIntentException ex) {
                        freeSavedCall();
                        balas(call, false);
                    }
                } else {
                    balas(call, false);
                }
            });
    }

    @Override
    protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
        super.handleOnActivityResult(requestCode, resultCode, data);
        if (requestCode != KODE_NYALAKAN) return;
        PluginCall call = getSavedCall();
        if (call != null) {
            freeSavedCall();
            balas(call, resultCode == Activity.RESULT_OK);
        }
    }

    private static void balas(PluginCall call, boolean aktif) {
        JSObject o = new JSObject();
        o.put("aktif", aktif);
        call.resolve(o);
    }
}

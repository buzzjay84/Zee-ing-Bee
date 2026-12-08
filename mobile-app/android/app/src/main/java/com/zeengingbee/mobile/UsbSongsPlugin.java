package com.zeengingbee.mobile;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.provider.Settings;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * Finds song packs on a plugged-in USB drive (or SD card): a ZeengingBee folder, or the drive's
 * top level, holding the same manifest.json + zips as the GitHub "songs" release. The page then
 * reads them through Capacitor's local-file URL, so packs.js verifies and stores them as usual.
 */
@CapacitorPlugin(name = "UsbSongs")
public class UsbSongsPlugin extends Plugin {
    private BroadcastReceiver receiver;

    @Override
    public void load() {
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                notifyListeners("change", new JSObject());
            }
        };
        IntentFilter filter = new IntentFilter();
        filter.addAction(Intent.ACTION_MEDIA_MOUNTED);
        filter.addAction(Intent.ACTION_MEDIA_UNMOUNTED);
        filter.addAction(Intent.ACTION_MEDIA_EJECT);
        filter.addAction(Intent.ACTION_MEDIA_REMOVED);
        filter.addDataScheme("file");
        // Exported only so system mount broadcasts arrive; a faked one just triggers a rescan.
        ContextCompat.registerReceiver(getContext(), receiver, filter, ContextCompat.RECEIVER_EXPORTED);
    }

    // Back from the file-access screen. A TV shows it as a side panel, so the page never sees itself hidden.
    @Override
    protected void handleOnResume() {
        notifyListeners("change", new JSObject());
    }

    @Override
    protected void handleOnDestroy() {
        if (receiver != null) getContext().unregisterReceiver(receiver);
    }

    /** Resolves { path } for the first drive with songs, or { locked: true } when a drive is there but unreadable. */
    @PluginMethod
    public void find(PluginCall call) {
        JSObject result = new JSObject();
        // StorageManager answers without permission. Android 11+ never lets an app list /storage
        // itself, but gives each drive's path; older versions don't, but allow the listing.
        boolean sawDrive = false;
        List<File> drives = new ArrayList<>();
        for (StorageVolume volume : getContext().getSystemService(StorageManager.class).getStorageVolumes()) {
            if (!volume.isRemovable() || !Environment.MEDIA_MOUNTED.equals(volume.getState())) continue;
            sawDrive = true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && volume.getDirectory() != null) drives.add(volume.getDirectory());
        }
        File[] listed = Build.VERSION.SDK_INT < Build.VERSION_CODES.R ? new File("/storage").listFiles() : null;
        for (File volume : listed == null ? new File[0] : listed) {
            if (!volume.getName().equals("emulated") && !volume.getName().equals("self")) drives.add(volume);
        }
        for (File volume : drives) {
            for (File dir : new File[] { new File(volume, "ZeengingBee"), volume }) {
                if (new File(dir, "manifest.json").canRead()) {
                    result.put("path", dir.getAbsolutePath());
                    call.resolve(result);
                    return;
                }
            }
        }
        result.put("locked", sawDrive && !hasAccess());
        call.resolve(result);
    }

    /** Opens Android's file-access screen; the page checks again when it comes back into view. */
    @PluginMethod
    public void requestAccess(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            ActivityCompat.requestPermissions(getActivity(), new String[] { Manifest.permission.READ_EXTERNAL_STORAGE }, 0);
            call.resolve();
            return;
        }
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getContext().getPackageName())));
        } catch (ActivityNotFoundException perApp) {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
            } catch (ActivityNotFoundException none) {
                call.reject("This TV has no file-access settings screen");
                return;
            }
        }
        call.resolve();
    }

    private boolean hasAccess() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) return Environment.isExternalStorageManager();
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }
}

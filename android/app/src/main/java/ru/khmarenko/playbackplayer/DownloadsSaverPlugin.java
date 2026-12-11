package ru.khmarenko.playbackplayer;

// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.

import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.OutputStream;

/**
 * Copy a local file into public Downloads via MediaStore (API 29+ needs no
 * storage permission). Used by the backup «Сохранить в Загрузки» action.
 */
@CapacitorPlugin(name = "DownloadsSaver")
public class DownloadsSaverPlugin extends Plugin {

    @PluginMethod
    public void saveFile(PluginCall call) {
        String sourcePath = call.getString("sourcePath");
        String fileName = call.getString("fileName");
        String mimeType = call.getString("mimeType", "application/json");

        if (sourcePath == null || sourcePath.isEmpty() || fileName == null || fileName.isEmpty()) {
            call.reject("sourcePath и fileName обязательны");
            return;
        }

        // Capacitor may pass file:// URIs
        if (sourcePath.startsWith("file://")) {
            sourcePath = Uri.parse(sourcePath).getPath();
        }
        if (sourcePath == null) {
            call.reject("Некорректный путь к файлу");
            return;
        }

        File source = new File(sourcePath);
        if (!source.isFile()) {
            call.reject("Файл не найден: " + sourcePath);
            return;
        }

        try {
            Uri dest;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, fileName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                dest = getContext()
                    .getContentResolver()
                    .insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (dest == null) {
                    call.reject("MediaStore не создал файл");
                    return;
                }
                try (FileInputStream in = new FileInputStream(source);
                     OutputStream out = getContext().getContentResolver().openOutputStream(dest)) {
                    if (out == null) {
                        call.reject("Не удалось открыть поток записи");
                        return;
                    }
                    byte[] buf = new byte[256 * 1024];
                    int n;
                    while ((n = in.read(buf)) >= 0) {
                        out.write(buf, 0, n);
                    }
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.Downloads.IS_PENDING, 0);
                getContext().getContentResolver().update(dest, done, null, null);
            } else {
                File downloads = Environment.getExternalStoragePublicDirectory(
                    Environment.DIRECTORY_DOWNLOADS
                );
                if (!downloads.exists() && !downloads.mkdirs()) {
                    call.reject("Нет доступа к папке Загрузки");
                    return;
                }
                File target = new File(downloads, fileName);
                try (FileInputStream in = new FileInputStream(source);
                     OutputStream out = new java.io.FileOutputStream(target)) {
                    byte[] buf = new byte[256 * 1024];
                    int n;
                    while ((n = in.read(buf)) >= 0) {
                        out.write(buf, 0, n);
                    }
                }
                dest = Uri.fromFile(target);
            }

            JSObject ret = new JSObject();
            ret.put("uri", dest.toString());
            ret.put("fileName", fileName);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Не удалось сохранить в Загрузки: " + e.getMessage(), e);
        }
    }
}

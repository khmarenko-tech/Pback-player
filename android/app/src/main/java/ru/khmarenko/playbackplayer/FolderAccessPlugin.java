package ru.khmarenko.playbackplayer;

// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.

import android.app.Activity;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;

/**
 * SAF folder access for backup relinking: pick a tree, list audio files, stream-copy
 * into app cache (so WebView can fetch without base64 bridging huge WAVs).
 */
@CapacitorPlugin(name = "FolderAccess")
public class FolderAccessPlugin extends Plugin {
    private static final Set<String> AUDIO_EXT = new HashSet<>();

    static {
        AUDIO_EXT.add("mp3");
        AUDIO_EXT.add("wav");
        AUDIO_EXT.add("flac");
        AUDIO_EXT.add("m4a");
        AUDIO_EXT.add("aac");
        AUDIO_EXT.add("ogg");
        AUDIO_EXT.add("opus");
        AUDIO_EXT.add("aiff");
        AUDIO_EXT.add("aif");
        AUDIO_EXT.add("wma");
    }

    @PluginMethod
    public void openTree(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "treePicked");
    }

    @ActivityCallback
    private void treePicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Папка не выбрана");
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("Пустой URI папки");
            return;
        }
        final int takeFlags =
            result.getData().getFlags()
                & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        try {
            getContext().getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
        } catch (SecurityException e) {
            // Still usable for this session
        }
        JSObject ret = new JSObject();
        ret.put("treeUri", treeUri.toString());
        call.resolve(ret);
    }

    @PluginMethod
    public void listAudio(PluginCall call) {
        String treeUriStr = call.getString("treeUri");
        if (treeUriStr == null || treeUriStr.isEmpty()) {
            call.reject("treeUri обязателен");
            return;
        }
        Uri treeUri = Uri.parse(treeUriStr);
        DocumentFile root = DocumentFile.fromTreeUri(getContext(), treeUri);
        if (root == null || !root.canRead()) {
            call.reject("Нет доступа к папке");
            return;
        }

        JSArray files = new JSArray();
        ArrayDeque<DocumentFile> queue = new ArrayDeque<>();
        queue.add(root);
        int limit = 5000;
        while (!queue.isEmpty() && files.length() < limit) {
            DocumentFile dir = queue.removeFirst();
            DocumentFile[] children = dir.listFiles();
            if (children == null) continue;
            for (DocumentFile child : children) {
                if (child.isDirectory()) {
                    queue.add(child);
                    continue;
                }
                if (!child.isFile()) continue;
                String name = child.getName();
                if (name == null) continue;
                if (!isAudioName(name) && !isAudioMime(child.getType())) continue;
                JSObject row = new JSObject();
                row.put("name", name);
                row.put("size", child.length());
                row.put("mime", child.getType() != null ? child.getType() : guessMime(name));
                row.put("uri", child.getUri().toString());
                files.put(row);
            }
        }

        JSObject ret = new JSObject();
        ret.put("files", files);
        call.resolve(ret);
    }

    @PluginMethod
    public void copyToCache(PluginCall call) {
        String uriStr = call.getString("uri");
        String fileName = call.getString("fileName");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("uri обязателен");
            return;
        }
        Uri uri = Uri.parse(uriStr);
        if (fileName == null || fileName.isEmpty()) {
            fileName = queryDisplayName(uri);
            if (fileName == null || fileName.isEmpty()) fileName = "audio.bin";
        }
        // Sanitize filename for cache path
        String safe = fileName.replaceAll("[\\\\/]+", "_");
        File dir = new File(getContext().getCacheDir(), "relink");
        if (!dir.exists() && !dir.mkdirs()) {
            call.reject("Не удалось создать кэш");
            return;
        }
        File out = new File(dir, System.currentTimeMillis() + "_" + safe);
        try (InputStream in = getContext().getContentResolver().openInputStream(uri);
             OutputStream os = new FileOutputStream(out)) {
            if (in == null) {
                call.reject("Не удалось открыть файл");
                return;
            }
            byte[] buf = new byte[256 * 1024];
            int n;
            while ((n = in.read(buf)) >= 0) {
                os.write(buf, 0, n);
            }
        } catch (Exception e) {
            call.reject("Ошибка копирования: " + e.getMessage(), e);
            return;
        }

        JSObject ret = new JSObject();
        ret.put("path", out.getAbsolutePath());
        ret.put("nativeUrl", Uri.fromFile(out).toString());
        ret.put("fileName", fileName);
        ret.put("size", out.length());
        call.resolve(ret);
    }

    private static boolean isAudioName(String name) {
        int dot = name.lastIndexOf('.');
        if (dot < 0 || dot == name.length() - 1) return false;
        String ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
        return AUDIO_EXT.contains(ext);
    }

    private static boolean isAudioMime(String mime) {
        return mime != null && mime.toLowerCase(Locale.ROOT).startsWith("audio/");
    }

    private static String guessMime(String name) {
        int dot = name.lastIndexOf('.');
        if (dot < 0) return "application/octet-stream";
        String ext = name.substring(dot + 1).toLowerCase(Locale.ROOT);
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return mime != null ? mime : "audio/" + ext;
    }

    private String queryDisplayName(Uri uri) {
        try (Cursor c =
                getContext()
                    .getContentResolver()
                    .query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) return c.getString(idx);
            }
        } catch (Exception ignored) {
        }
        return null;
    }
}

package ru.gigplayer.backing;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Download a private GitHub release asset with a user-supplied token and hand
 * it to the system package installer. Never logs the token.
 */
@CapacitorPlugin(name = "ApkInstaller")
public class ApkInstallerPlugin extends Plugin {
    private static final String TAG = "ApkInstaller";
    private static final long MAX_BYTES = 80L * 1024L * 1024L;
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void canInstallPackages(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("allowed", canRequestInstalls());
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallPermissionSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Throwable t) {
            Log.w(TAG, "openInstallPermissionSettings failed", t);
            call.reject("Не удалось открыть настройки установки");
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String assetApiUrl = call.getString("assetApiUrl");
        String fileName = call.getString("fileName");
        String token = call.getString("token");
        if (assetApiUrl == null || assetApiUrl.isEmpty() || fileName == null || fileName.isEmpty()) {
            call.reject("Нет данных для скачивания");
            return;
        }
        if (!fileName.endsWith(".apk") || fileName.contains("..") || fileName.contains("/")) {
            call.reject("Некорректное имя файла");
            return;
        }

        io.execute(() -> {
            File out = null;
            try {
                if (!canRequestInstalls()) {
                    call.reject("Нужно разрешение на установку неизвестных приложений");
                    return;
                }
                out = downloadAsset(assetApiUrl, token, fileName);
                installApk(out);
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            } catch (Throwable t) {
                Log.w(TAG, "downloadAndInstall failed", t);
                if (out != null && out.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    out.delete();
                }
                call.reject(t.getMessage() != null ? t.getMessage() : "Ошибка загрузки");
            }
        });
    }

    private boolean canRequestInstalls() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        PackageManager pm = getContext().getPackageManager();
        return pm.canRequestPackageInstalls();
    }

    private File downloadAsset(String assetApiUrl, String token, String fileName) throws Exception {
        HttpURLConnection connection = openFollowingRedirects(assetApiUrl, token, "application/octet-stream");
        try {
            int code = connection.getResponseCode();
            if (code < 200 || code >= 300) {
                throw new IllegalStateException("GitHub ответил кодом " + code);
            }
            long length = connection.getContentLengthLong();
            if (length > MAX_BYTES) {
                throw new IllegalStateException("Файл слишком большой");
            }

            File dir = new File(getContext().getCacheDir(), "updates");
            if (!dir.exists() && !dir.mkdirs()) {
                throw new IllegalStateException("Нет доступа к кэшу");
            }
            File out = new File(dir, fileName);
            try (InputStream in = connection.getInputStream();
                 FileOutputStream fos = new FileOutputStream(out)) {
                byte[] buf = new byte[8192];
                long total = 0;
                int n;
                while ((n = in.read(buf)) >= 0) {
                    total += n;
                    if (total > MAX_BYTES) {
                        throw new IllegalStateException("Файл слишком большой");
                    }
                    fos.write(buf, 0, n);
                }
                if (total <= 0) {
                    throw new IllegalStateException("Пустой файл");
                }
            }
            return out;
        } finally {
            connection.disconnect();
        }
    }

    private HttpURLConnection openFollowingRedirects(String startUrl, String token, String accept)
        throws Exception {
        String current = startUrl;
        for (int hop = 0; hop < 8; hop++) {
            if (!allowedUrl(current)) {
                throw new IllegalStateException("Адрес загрузки не из GitHub");
            }
            URL url = new URL(current);
            HttpURLConnection connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(20_000);
            connection.setReadTimeout(120_000);
            connection.setRequestProperty("User-Agent", "Pback-player");
            connection.setRequestProperty("Accept", accept);
            // Only send the token to api.github.com — never to CDN redirect hosts.
            if (token != null && !token.isEmpty() && isApiHost(url.getHost())) {
                connection.setRequestProperty("Authorization", "Bearer " + token);
            }
            int code = connection.getResponseCode();
            if (code >= 300 && code < 400) {
                String location = connection.getHeaderField("Location");
                connection.disconnect();
                if (location == null || location.isEmpty()) {
                    throw new IllegalStateException("Сервер не указал, куда скачивать");
                }
                current = new URL(url, location).toString();
                // After the first hop, asset download uses octet-stream without API Accept on CDN
                accept = "*/*";
                continue;
            }
            return connection;
        }
        throw new IllegalStateException("Слишком много переходов");
    }

    private static boolean isApiHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase();
        return h.equals("api.github.com");
    }

    private static boolean allowedUrl(String url) {
        try {
            Uri uri = Uri.parse(url);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            String host = uri.getHost();
            if (host == null) return false;
            String h = host.toLowerCase();
            return h.equals("github.com")
                || h.equals("api.github.com")
                || h.endsWith(".githubusercontent.com")
                || h.endsWith(".github.com");
        } catch (Throwable t) {
            return false;
        }
    }

    private void installApk(File apk) {
        Uri uri = FileProvider.getUriForFile(
            getContext(),
            getContext().getPackageName() + ".fileprovider",
            apk
        );
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }
}

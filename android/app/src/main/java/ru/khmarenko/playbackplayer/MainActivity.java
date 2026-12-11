package ru.khmarenko.playbackplayer;

// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.

import android.content.Context;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/**
 * Capacitor host. Keep-screen-on for stage use.
 * Audio focus is best-effort only — never crash launch / playback if it fails.
 * WindowInsets are forwarded to CSS as --safe-* so the Web UI clears system bars.
 */
public class MainActivity extends BridgeActivity {
    private static final String TAG = "PlaybackPlayer";

    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private boolean focusHeld = false;

    /** No-op listener: we must not pause/stop Web Audio on duck or transient loss. */
    private final AudioManager.OnAudioFocusChangeListener focusListener =
        focusChange -> {
            Log.d(TAG, "audio focus change: " + focusChange);
        };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(DownloadsSaverPlugin.class);
        registerPlugin(FolderAccessPlugin.class);
        registerGithubUpdaterIfPresent();
        super.onCreate(savedInstanceState);
        tryEnableEdgeToEdge();
        tryKeepScreenOn();
        tryInstallInsetsBridge();
        tryRequestPlaybackFocus();
    }

    @Override
    public void onResume() {
        super.onResume();
        tryKeepScreenOn();
        if (!focusHeld) {
            tryRequestPlaybackFocus();
        }
    }

    @Override
    public void onDestroy() {
        tryAbandonPlaybackFocus();
        super.onDestroy();
    }

    /**
     * ApkInstallerPlugin lives only in the {@code github} product flavor.
     * RuStore builds omit the class and never register it.
     */
    @SuppressWarnings("unchecked")
    private void registerGithubUpdaterIfPresent() {
        if (!BuildConfig.HAS_UPDATER) {
            return;
        }
        try {
            Class<?> cls = Class.forName("ru.khmarenko.playbackplayer.ApkInstallerPlugin");
            registerPlugin((Class<? extends com.getcapacitor.Plugin>) cls);
        } catch (ClassNotFoundException e) {
            Log.w(TAG, "ApkInstallerPlugin missing despite HAS_UPDATER=true", e);
        }
    }

    private void tryEnableEdgeToEdge() {
        try {
            EdgeToEdge.enable(this);
            WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
            WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
            if (controller != null) {
                controller.setAppearanceLightStatusBars(false);
                controller.setAppearanceLightNavigationBars(false);
            }
        } catch (Throwable t) {
            Log.w(TAG, "EdgeToEdge.enable failed (non-fatal)", t);
        }
    }

    private void tryInstallInsetsBridge() {
        try {
            final WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            final View target = webView != null ? webView : getWindow().getDecorView();
            ViewCompat.setOnApplyWindowInsetsListener(target, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                pushSafeInsets(bars.top, bars.right, bars.bottom, bars.left);
                return windowInsets;
            });
            ViewCompat.requestApplyInsets(target);
        } catch (Throwable t) {
            Log.w(TAG, "insets bridge failed (non-fatal)", t);
        }
    }

    private void pushSafeInsets(int top, int right, int bottom, int left) {
        try {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView == null) return;
            String js =
                "(function(){var r=document.documentElement;"
                    + "r.style.setProperty('--safe-top','" + top + "px');"
                    + "r.style.setProperty('--safe-right','" + right + "px');"
                    + "r.style.setProperty('--safe-bottom','" + bottom + "px');"
                    + "r.style.setProperty('--safe-left','" + left + "px');"
                    + "})();";
            webView.post(() -> webView.evaluateJavascript(js, null));
        } catch (Throwable t) {
            Log.w(TAG, "pushSafeInsets failed (non-fatal)", t);
        }
    }

    private void tryKeepScreenOn() {
        try {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } catch (Throwable t) {
            Log.w(TAG, "FLAG_KEEP_SCREEN_ON failed (non-fatal)", t);
        }
    }

    private void tryRequestPlaybackFocus() {
        try {
            requestPlaybackFocus();
        } catch (Throwable t) {
            Log.w(TAG, "requestAudioFocus failed (non-fatal)", t);
            focusHeld = false;
            focusRequest = null;
        }
    }

    private void tryAbandonPlaybackFocus() {
        try {
            abandonPlaybackFocus();
        } catch (Throwable t) {
            Log.w(TAG, "abandonAudioFocus failed (non-fatal)", t);
        } finally {
            focusHeld = false;
            focusRequest = null;
        }
    }

    private void requestPlaybackFocus() {
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager == null) {
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();

            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attrs)
                .setOnAudioFocusChangeListener(focusListener)
                .setAcceptsDelayedFocusGain(true)
                .setWillPauseWhenDucked(false)
                .build();

            int result = audioManager.requestAudioFocus(focusRequest);
            focusHeld = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
                || result == AudioManager.AUDIOFOCUS_REQUEST_DELAYED;
            Log.d(TAG, "requestAudioFocus result=" + result);
        } else {
            @SuppressWarnings("deprecation")
            int result = audioManager.requestAudioFocus(
                focusListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN
            );
            focusHeld = result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
            Log.d(TAG, "legacy requestAudioFocus result=" + result);
        }
    }

    private void abandonPlaybackFocus() {
        if (audioManager == null) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
            audioManager.abandonAudioFocusRequest(focusRequest);
        } else {
            @SuppressWarnings("deprecation")
            int ignored = audioManager.abandonAudioFocus(focusListener);
        }
        focusHeld = false;
        focusRequest = null;
    }
}

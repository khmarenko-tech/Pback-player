package ru.gigplayer.backing;

// Copyright (c) 2026 khmarenko-tech. All rights reserved. See LICENSE.
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.WindowManager;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

/**
 * Capacitor host. Keep-screen-on for stage use.
 * Audio focus is best-effort only — never crash launch / playback if it fails.
 */
public class MainActivity extends BridgeActivity {
    private static final String TAG = "GigPlayer";

    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private boolean focusHeld = false;

    /** No-op listener: we must not pause/stop Web Audio on duck or transient loss. */
    private final AudioManager.OnAudioFocusChangeListener focusListener =
        focusChange -> {
            // Intentionally empty. Stage playback continues regardless of focus changes.
            Log.d(TAG, "audio focus change: " + focusChange);
        };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ApkInstallerPlugin.class);
        super.onCreate(savedInstanceState);
        tryEnableEdgeToEdge();
        tryKeepScreenOn();
        // Never let focus setup abort activity start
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

    private void tryEnableEdgeToEdge() {
        try {
            EdgeToEdge.enable(this);
        } catch (Throwable t) {
            Log.w(TAG, "EdgeToEdge.enable failed (non-fatal)", t);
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

            // Listener is required when using delayed focus or pause-on-duck.
            // We pass a no-op listener and do NOT pause on duck — stage must keep playing.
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

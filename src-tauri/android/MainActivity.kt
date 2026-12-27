package com.hghub.player

import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private val isTV get() = packageName == "com.hghub.player.tv"

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    if (isTV) {
      webView.isFocusableInTouchMode = true
      webView.post { webView.requestFocus() }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    if (isTV) return

    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      // Some WebViews stop reporting the top safe area when their viewport is resized.
      val top = insets.getInsets(
        WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.displayCutout()
      ).top
      val bottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom
      view.setPadding(view.paddingLeft, top, view.paddingRight, bottom)
      insets.inset(0, top, 0, bottom)
    }
    ViewCompat.requestApplyInsets(content)
  }
}

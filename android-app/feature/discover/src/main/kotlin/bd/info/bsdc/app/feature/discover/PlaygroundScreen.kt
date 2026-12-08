package bd.info.bsdc.app.feature.discover

import android.annotation.SuppressLint
import android.webkit.ConsoleMessage
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Code
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.RestartAlt
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.AssistChip
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import bd.info.bsdc.app.core.designsystem.BsdcButton
import bd.info.bsdc.app.core.designsystem.BsdcCodeTextStyle
import bd.info.bsdc.app.core.designsystem.BsdcPalette
import bd.info.bsdc.app.core.designsystem.BsdcStatusBanner
import bd.info.bsdc.app.core.designsystem.BsdcThemeTokens
import bd.info.bsdc.app.core.designsystem.BsdcTone
import bd.info.bsdc.app.core.model.AppLanguage
import kotlinx.coroutines.delay
import java.io.ByteArrayInputStream

enum class PlaygroundLanguage(val label: String, val wire: String, val starter: String) {
    JAVASCRIPT(
        label = "JS",
        wire = "javascript",
        starter = "const nums = [1, 2, 3, 4, 5];\nconst squares = nums.map((n) => n * n);\nconsole.log('BSDC squares:', JSON.stringify(squares));",
    ),
    HTML(
        label = "HTML",
        wire = "html",
        starter = "<div style=\"font-family:sans-serif;padding:16px;\">\n  <h2>Hello BSDC!</h2>\n  <p>Sandboxed offline preview.</p>\n</div>",
    ),
    CSS(
        label = "CSS",
        wire = "css",
        starter = ".badge {\n  display: inline-block;\n  padding: 10px 18px;\n  border-radius: 999px;\n  background: #0d6e47;\n  color: #ffffff;\n  font-weight: 700;\n}",
    ),
    JSON(
        label = "JSON",
        wire = "json",
        starter = "{\n  \"community\": \"BSDC\",\n  \"city\": \"Sylhet\",\n  \"bilingual\": [\"bn\", \"en\"]\n}",
    ),
}

private data class PlaygroundConsoleLine(
    val level: String,
    val message: String,
)

private val QUICK_SYMBOLS = listOf("{}", "()", "[]", "=>", ";", "\"\"", "<>", "console.log()")
private const val PLAYGROUND_TIMEOUT_MS = 2_500L

/**
 * Builds a strictly offline, opaque-origin HTML document with a tight CSP
 * (`connect-src 'none'; form-action 'none'; default-src 'none';`).
 */
internal fun buildSandboxedPlaygroundHtml(lang: PlaygroundLanguage, rawCode: String): String {
    val csp =
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';"
    val escapedScript = rawCode.replace("</script", "<\\/script", ignoreCase = true)
    return when (lang) {
        PlaygroundLanguage.HTML -> """
            <!doctype html><html><head><meta charset="utf-8">
            <meta http-equiv="Content-Security-Policy" content="$csp">
            </head><body>$rawCode</body></html>
        """.trimIndent()

        PlaygroundLanguage.CSS -> """
            <!doctype html><html><head><meta charset="utf-8">
            <meta http-equiv="Content-Security-Policy" content="$csp">
            <style>$rawCode</style></head>
            <body style="font-family:sans-serif;padding:16px;">
              <span class="badge">BSDC Spatial Emerald</span>
            </body></html>
        """.trimIndent()

        PlaygroundLanguage.JSON -> {
            val safe = escapedScript.replace("\\", "\\\\").replace("`", "\\`").replace("\${", "\\\${")
            """
                <!doctype html><html><head><meta charset="utf-8">
                <meta http-equiv="Content-Security-Policy" content="$csp">
                </head><body><script>
                  try {
                    const parsed = JSON.parse(`$safe`);
                    console.log(JSON.stringify(parsed, null, 2));
                  } catch (e) {
                    console.error('JSON error: ' + e.message);
                  }
                </script></body></html>
            """.trimIndent()
        }

        PlaygroundLanguage.JAVASCRIPT -> """
            <!doctype html><html><head><meta charset="utf-8">
            <meta http-equiv="Content-Security-Policy" content="$csp">
            </head><body><script>
              window.onerror = function(msg, _s, line) {
                console.error('Line ' + line + ': ' + msg);
                return true;
              };
              try {
                $escapedScript
              } catch (e) {
                console.error(String(e && e.message ? e.message : e));
              }
            </script></body></html>
        """.trimIndent()
    }
}

/**
 * Sandboxed Interactive Code Playground (`/playground`) achieving 100% parity
 * with Web `PlaygroundPage.tsx`.
 *
 * Security invariants:
 *  - Loads via opaque `about:blank` base URL with CSP `connect-src 'none'`.
 *  - ZERO `@JavascriptInterface` auth/token bridges exposed.
 *  - `allowFileAccess = false`, `allowContentAccess = false`, `domStorageEnabled = false`.
 *  - `shouldInterceptRequest` blocks all outbound network requests with HTTP 403.
 *  - Hard 2,500ms execution timeout stops runaway loops like `while (true) {}`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun PlaygroundScreen(
    language: AppLanguage,
    onBack: () -> Unit,
    onPostAsSnippet: ((code: String, codeLanguage: String) -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val bn = language == AppLanguage.BN
    val tokens = BsdcThemeTokens.colors
    var selectedLang by remember { mutableStateOf(PlaygroundLanguage.JAVASCRIPT) }
    var code by remember { mutableStateOf(PlaygroundLanguage.JAVASCRIPT.starter) }
    var runId by remember { mutableIntStateOf(0) }
    var isRunning by remember { mutableStateOf(false) }
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    val consoleLines = remember { mutableStateListOf<PlaygroundConsoleLine>() }

    LaunchedEffect(runId) {
        if (runId == 0) return@LaunchedEffect
        isRunning = true
        delay(PLAYGROUND_TIMEOUT_MS)
        if (isRunning) {
            webViewRef?.stopLoading()
            webViewRef?.loadUrl("about:blank")
            consoleLines += PlaygroundConsoleLine(
                level = "ERROR",
                message = if (bn) "সময়সীমা শেষ (${PLAYGROUND_TIMEOUT_MS}ms) — সম্ভাব্য অসীম লুপ বন্ধ করা হয়েছে।"
                else "Execution timed out (${PLAYGROUND_TIMEOUT_MS}ms) — possible infinite loop halted.",
            )
            isRunning = false
        }
    }

    Scaffold(
        modifier = modifier,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = null)
                    }
                },
                title = { Text(if (bn) "কোড প্লেগ্রাউন্ড" else "Code Playground") },
                actions = {
                    if (onPostAsSnippet != null) {
                        IconButton(onClick = { onPostAsSnippet(code, selectedLang.wire) }) {
                            Icon(
                                Icons.Rounded.Code,
                                contentDescription = if (bn) "স্নিপেট হিসেবে পোস্ট করুন" else "Post as code snippet",
                            )
                        }
                    }
                },
            )
        },
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            BsdcStatusBanner(
                title = if (bn) "অফলাইন স্যান্ডবক্স" else "Isolated Sandbox",
                body = if (bn) "নেটওয়ার্ক ও অ্যাকাউন্ট ডেটা সম্পূর্ণ বিচ্ছিন্ন।"
                else "Zero network access, zero auth/storage bridge.",
                tone = BsdcTone.INFO,
            )

            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(PlaygroundLanguage.entries) { lang ->
                    FilterChip(
                        selected = selectedLang == lang,
                        onClick = {
                            selectedLang = lang
                            code = lang.starter
                            consoleLines.clear()
                        },
                        label = { Text(lang.label) },
                    )
                }
            }

            OutlinedTextField(
                value = code,
                onValueChange = { if (it.length <= 40_000) code = it },
                textStyle = BsdcCodeTextStyle.copy(color = MaterialTheme.colorScheme.onSurface),
                label = { Text(if (bn) "কোড লিখুন" else "Source code") },
                minLines = 7,
                maxLines = 12,
                modifier = Modifier.fillMaxWidth(),
            )

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                QUICK_SYMBOLS.forEach { sym ->
                    AssistChip(
                        onClick = { code += sym },
                        label = { Text(sym, style = MaterialTheme.typography.labelSmall) },
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                BsdcButton(
                    label = if (isRunning) (if (bn) "বন্ধ করুন" else "Stop") else (if (bn) "চালান" else "Run"),
                    onClick = {
                        if (isRunning) {
                            webViewRef?.stopLoading()
                            webViewRef?.loadUrl("about:blank")
                            isRunning = false
                        } else {
                            consoleLines.clear()
                            runId += 1
                        }
                    },
                    leadingIcon = if (isRunning) Icons.Rounded.Stop else Icons.Rounded.PlayArrow,
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = {
                    code = selectedLang.starter
                    consoleLines.clear()
                }) {
                    Icon(Icons.Rounded.RestartAlt, contentDescription = if (bn) "রিসেট" else "Reset")
                }
                IconButton(onClick = { consoleLines.clear() }) {
                    Icon(Icons.Rounded.DeleteSweep, contentDescription = if (bn) "কনসোল মুছুন" else "Clear console")
                }
            }

            if (runId > 0) {
                val showPreview = selectedLang == PlaygroundLanguage.HTML || selectedLang == PlaygroundLanguage.CSS
                AndroidView(
                    factory = { ctx ->
                        WebView(ctx).apply {
                            settings.javaScriptEnabled = true
                            settings.allowFileAccess = false
                            settings.allowContentAccess = false
                            settings.domStorageEnabled = false
                            settings.databaseEnabled = false
                            settings.cacheMode = WebSettings.LOAD_NO_CACHE
                            settings.blockNetworkLoads = true
                            settings.blockNetworkImage = true
                            webViewClient = object : WebViewClient() {
                                override fun shouldInterceptRequest(
                                    view: WebView?,
                                    request: WebResourceRequest?,
                                ): WebResourceResponse {
                                    return WebResourceResponse(
                                        "text/plain",
                                        "utf-8",
                                        403,
                                        "Blocked by sandbox",
                                        emptyMap(),
                                        ByteArrayInputStream(ByteArray(0)),
                                    )
                                }

                                override fun onPageFinished(view: WebView?, url: String?) {
                                    isRunning = false
                                }
                            }
                            webChromeClient = object : WebChromeClient() {
                                override fun onConsoleMessage(msg: ConsoleMessage?): Boolean {
                                    val m = msg ?: return true
                                    val lvl = when (m.messageLevel()) {
                                        ConsoleMessage.MessageLevel.ERROR -> "ERROR"
                                        ConsoleMessage.MessageLevel.WARNING -> "WARN"
                                        else -> "LOG"
                                    }
                                    if (consoleLines.size < 200) {
                                        consoleLines += PlaygroundConsoleLine(lvl, m.message().orEmpty())
                                    }
                                    return true
                                }
                            }
                            webViewRef = this
                        }
                    },
                    update = { wv ->
                        val doc = buildSandboxedPlaygroundHtml(selectedLang, code)
                        wv.loadDataWithBaseURL("about:blank", doc, "text/html", "utf-8", null)
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(if (showPreview) 130.dp else 1.dp)
                        .clip(RoundedCornerShape(12.dp)),
                )
            }

            Surface(
                shape = RoundedCornerShape(12.dp),
                color = BsdcPalette.LightGreen900,
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .heightIn(min = 100.dp),
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text(
                        text = if (bn) "কনসোল আউটপুট" else "CONSOLE OUTPUT",
                        style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold),
                        color = BsdcPalette.LightGreen300,
                    )
                    Spacer(Modifier.height(6.dp))
                    if (consoleLines.isEmpty()) {
                        Text(
                            text = if (bn) "আউটপুট দেখতে 'চালান' চাপুন।" else "Tap Run to execute safely offline.",
                            style = BsdcCodeTextStyle,
                            color = tokens.mutedText,
                        )
                    } else {
                        LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            items(consoleLines) { entry ->
                                val tint = when (entry.level) {
                                    "ERROR" -> Color(0xFFFCA5A5)
                                    "WARN" -> Color(0xFFFDE68A)
                                    else -> Color(0xFFE9F2ED)
                                }
                                Text(
                                    text = "[${entry.level}] ${entry.message}",
                                    style = BsdcCodeTextStyle,
                                    color = tint,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

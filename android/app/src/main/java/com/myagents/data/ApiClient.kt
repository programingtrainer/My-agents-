package com.myagents.data

import com.myagents.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.job
import kotlinx.coroutines.withContext
import kotlin.coroutines.coroutineContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class ApiException(message: String, val status: Int = 0) : Exception(message)

private fun tr(ar: String, en: String): String =
    if (java.util.Locale.getDefault().language.startsWith("ar")) ar else en

object ApiClient {
    private val baseUrl: String
        get() = BuildConfig.API_BASE_URL.trimEnd('/')

    suspend fun request(
        method: String,
        path: String,
        body: JSONObject? = null,
        token: String? = null
    ): JSONObject = withContext(Dispatchers.IO) {
        if (baseUrl.contains("YOUR-WORKER", ignoreCase = true)) {
            throw ApiException("Backend URL is not configured yet. Set API_BASE_URL in your Gradle properties.")
        }

        val connection = (URL(baseUrl + path).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000
            readTimeout = 120_000
            setRequestProperty("Accept", "application/json")
            token?.let { setRequestProperty("Authorization", "Bearer $it") }
        }

        // Cancelling the calling coroutine (Stop button) aborts the in-flight HTTP call.
        val cancelHandle = coroutineContext.job.invokeOnCompletion { cause ->
            if (cause is CancellationException) connection.disconnect()
        }
        try {
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8")
                connection.outputStream.use { output ->
                    output.write(body.toString().toByteArray(Charsets.UTF_8))
                }
            }

            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val responseText = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val response = if (responseText.isBlank()) JSONObject() else runCatching { JSONObject(responseText) }.getOrNull()
            if (status !in 200..299) {
                val message = response?.optString("message")?.takeIf { it.isNotBlank() }
                    ?: response?.optString("error")?.takeIf { it.isNotBlank() }
                    ?: if (status in 500..599) tr("الخادم غير متاح حاليًا ($status). حاول مرة أخرى.", "The server is unavailable ($status). Please try again.")
                    else tr("فشل الطلب ($status)", "Request failed ($status)")
                val details = response?.optString("details")?.takeIf { it.isNotBlank() && it != "null" }
                val providerStatus = response?.optInt("providerStatus", 0)?.takeIf { it > 0 }
                val diagnostic = listOfNotNull(details, providerStatus?.let { "HTTP $it" }).joinToString(" · ")
                throw ApiException(if (diagnostic.isBlank()) message else "$message ($diagnostic)", status)
            }
            response ?: throw ApiException(tr("استجابة غير صالحة من الخادم.", "Invalid response from the server."), status)
        } catch (e: java.io.IOException) {
            throw ApiException(tr("تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.", "Could not reach the server. Check your connection and try again."))
        } finally {
            cancelHandle.dispose()
            connection.disconnect()
        }
    }
    suspend fun downloadBytes(path: String, token: String? = null): ByteArray = withContext(Dispatchers.IO) {
        if (baseUrl.contains("YOUR-WORKER", ignoreCase = true)) {
            throw ApiException("Backend URL is not configured yet. Set API_BASE_URL in your Gradle properties.")
        }
        val connection = (URL(baseUrl + path).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 120_000
            setRequestProperty("Accept", "application/pdf, application/octet-stream")
            token?.let { setRequestProperty("Authorization", "Bearer $it") }
        }
        try {
            val status = connection.responseCode
            if (status !in 200..299) {
                val responseText = connection.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val response = runCatching { JSONObject(responseText) }.getOrDefault(JSONObject())
                val message = response.optString("message").takeIf { it.isNotBlank() }
                    ?: response.optString("error").takeIf { it.isNotBlank() }
                    ?: "Download failed ($status)"
                throw ApiException(message, status)
            }
            connection.inputStream.use { it.readBytes() }
        } finally {
            connection.disconnect()
        }
    }

}

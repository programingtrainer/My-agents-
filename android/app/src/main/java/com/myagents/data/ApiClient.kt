package com.myagents.data

import com.myagents.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class ApiException(message: String) : Exception(message)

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
            val response = if (responseText.isBlank()) JSONObject() else JSONObject(responseText)
            if (status !in 200..299) {
                val message = response.optString("message").takeIf { it.isNotBlank() }
                    ?: response.optString("error").takeIf { it.isNotBlank() }
                    ?: "Request failed ($status)"
                val details = response.optString("details").takeIf { it.isNotBlank() && it != "null" }
                val providerStatus = response.optInt("providerStatus", 0).takeIf { it > 0 }
                val diagnostic = listOfNotNull(details, providerStatus?.let { "HTTP $it" }).joinToString(" · ")
                throw ApiException(if (diagnostic.isBlank()) message else "$message ($diagnostic)")
            }
            response
        } finally {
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
                throw ApiException(message)
            }
            connection.inputStream.use { it.readBytes() }
        } finally {
            connection.disconnect()
        }
    }

}

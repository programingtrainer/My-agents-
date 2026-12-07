package com.myagents.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.myagents.BuildConfig
import com.myagents.data.ApiClient
import com.myagents.data.SessionStore
import kotlinx.coroutines.launch
import org.json.JSONObject

private enum class AppScreen { LOGIN, PASSCODE_LOGIN, DASHBOARD, PROVIDER_KEYS }
private data class Center(val title: String, val subtitle: String, val count: String)

private val pageBackground = Color(0xFF070B14)
private val panelBackground = Color(0xFF111C2B)
private val accent = Color(0xFF35C8FF)
private val muted = Color(0xFF9BAFC4)

@Composable
fun MyAgentsApp() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var token by remember { mutableStateOf(SessionStore.read(context)) }
    var screen by remember { mutableStateOf(if (token == null) AppScreen.LOGIN else AppScreen.DASHBOARD) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        val savedToken = token ?: return@LaunchedEffect
        try {
            ApiClient.request("GET", "/v1/auth/me", token = savedToken)
        } catch (_: Exception) {
            SessionStore.clear(context)
            token = null
            screen = AppScreen.LOGIN
        }
    }

    fun runAuth(path: String, body: JSONObject) {
        scope.launch {
            busy = true
            message = null
            try {
                val result = ApiClient.request("POST", path, body)
                val newToken = result.getString("token")
                SessionStore.save(context, newToken)
                token = newToken
                screen = AppScreen.DASHBOARD
            } catch (error: Exception) {
                message = error.message ?: "Unable to sign in"
            } finally {
                busy = false
            }
        }
    }

    Column(Modifier.fillMaxSize().background(pageBackground).padding(20.dp)) {
        Text("MY AGENTS", color = accent, fontSize = 13.sp)
        Spacer(Modifier.height(8.dp))
        Text("CYBER COMMAND", color = Color.White, style = MaterialTheme.typography.headlineMedium)
        Spacer(Modifier.height(18.dp))

        when (screen) {
            AppScreen.LOGIN -> AuthPanel(
                title = "Sign in",
                description = "Sign in to your personal MY AGENTS workspace. Create accounts and Boss Passcodes on the MY AGENTS website.",
                busy = busy,
                message = message,
                onSubmit = { email, password, _ ->
                    runAuth("/v1/auth/login", JSONObject().put("email", email).put("password", password))
                },
                primaryLabel = "Sign in",
                secondaryLabel = "Create account on website",
                onSecondary = {
                    val portalUrl = BuildConfig.API_BASE_URL.trimEnd('/') + "/"
                    if (portalUrl.contains("YOUR-WORKER", ignoreCase = true)) {
                        message = "The account website will be available after the backend is deployed."
                    } else {
                        try {
                            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(portalUrl)))
                        } catch (_: Exception) {
                            message = "Could not open the account website."
                        }
                    }
                },
                extraLabel = "Sign in with Boss Passcode",
                onExtra = { message = null; screen = AppScreen.PASSCODE_LOGIN }
            )
            AppScreen.PASSCODE_LOGIN -> PasscodeLoginPanel(
                busy = busy,
                message = message,
                onSubmit = { passcode ->
                    runAuth("/v1/boss-passcode/login", JSONObject().put("passcode", passcode))
                },
                onBack = { message = null; screen = AppScreen.LOGIN }
            )
            AppScreen.DASHBOARD -> DashboardScreen(
                onProviderKeys = { message = null; screen = AppScreen.PROVIDER_KEYS },
                onLogout = {
                    val currentToken = token
                    scope.launch {
                        try {
                            if (currentToken != null) ApiClient.request("POST", "/v1/auth/logout", token = currentToken)
                        } catch (_: Exception) { }
                        SessionStore.clear(context)
                        token = null
                        screen = AppScreen.LOGIN
                    }
                }
            )
            AppScreen.PROVIDER_KEYS -> ProviderKeysScreen(
                token = token.orEmpty(),
                onBack = { screen = AppScreen.DASHBOARD }
            )
        }
    }
}

@Composable
private fun PasscodeLoginPanel(
    busy: Boolean,
    message: String?,
    onSubmit: (String) -> Unit,
    onBack: () -> Unit
) {
    var passcode by remember { mutableStateOf("") }
    Column(
        Modifier.fillMaxWidth().fillMaxHeight().verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Card(colors = CardDefaults.cardColors(containerColor = panelBackground)) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Boss Passcode", color = Color.White, style = MaterialTheme.typography.headlineSmall)
                Text(
                    "Enter the unique code you generated in your MY AGENTS website dashboard.",
                    color = muted,
                    style = MaterialTheme.typography.bodyMedium
                )
                OutlinedTextField(
                    value = passcode,
                    onValueChange = { passcode = it.uppercase().filter { ch -> ch.isLetterOrDigit() || ch == '-' }.take(26) },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Boss Passcode") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true
                )
                if (message != null) Text(message, color = Color(0xFFFF8A80))
                Button(
                    onClick = { onSubmit(passcode) },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !busy && passcode.isNotBlank()
                ) {
                    if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    else Text("Enter MY AGENTS")
                }
                TextButton(onClick = onBack, modifier = Modifier.fillMaxWidth(), enabled = !busy) {
                    Text("Back to sign in")
                }
            }
        }
    }
}

@Composable
private fun AuthPanel(
    title: String,
    description: String,
    busy: Boolean,
    message: String?,
    onSubmit: (String, String, String) -> Unit,
    primaryLabel: String,
    secondaryLabel: String,
    onSecondary: () -> Unit,
    showSetupCode: Boolean = false,
    extraLabel: String? = null,
    onExtra: (() -> Unit)? = null
) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var setupCode by remember { mutableStateOf("") }

    Column(
        Modifier.fillMaxWidth().fillMaxHeight().verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Card(colors = CardDefaults.cardColors(containerColor = panelBackground)) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(title, color = Color.White, style = MaterialTheme.typography.headlineSmall)
                Text(description, color = muted, style = MaterialTheme.typography.bodyMedium)
                OutlinedTextField(
                    value = email,
                    onValueChange = { email = it },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Email") },
                    singleLine = true
                )
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    modifier = Modifier.fillMaxWidth(),
                    label = { Text("Password (12+ characters)") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true
                )
                if (showSetupCode) {
                    OutlinedTextField(
                        value = setupCode,
                        onValueChange = { setupCode = it },
                        modifier = Modifier.fillMaxWidth(),
                        label = { Text("Boss setup code") },
                        visualTransformation = PasswordVisualTransformation(),
                        singleLine = true
                    )
                }
                if (message != null) Text(message, color = Color(0xFFFF8A80))
                Button(
                    onClick = { onSubmit(email.trim(), password, setupCode) },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !busy && email.isNotBlank() && password.length >= 12 &&
                        (!showSetupCode || setupCode.isNotBlank())
                ) {
                    if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    else Text(primaryLabel)
                }
                TextButton(onClick = onSecondary, modifier = Modifier.fillMaxWidth(), enabled = !busy) {
                    Text(secondaryLabel)
                }
                if (extraLabel != null && onExtra != null) {
                    TextButton(onClick = onExtra, modifier = Modifier.fillMaxWidth(), enabled = !busy) {
                        Text(extraLabel)
                    }
                }
                Text(
                    "Your password and provider keys are sent only to your configured HTTPS backend.",
                    color = muted,
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }
    }
}

@Composable
private fun DashboardScreen(onProviderKeys: () -> Unit, onLogout: () -> Unit) {
    val centers = listOf(
        Center("Group Center", "Manage specialist agent groups", "10 groups"),
        Center("Chief Agent", "Sayed • Central coordination", "1 agent"),
        Center("Secretariat", "Sarah • Tasks and organization", "1 agent"),
        Center("Special Operations", "Authorized security and defense tasks", "15 agents"),
        Center("Innovation Center", "Planning, research and creative problem solving", "13 agents")
    )
    Column(Modifier.fillMaxSize()) {
        Text("70-agent orchestration platform", color = muted)
        Spacer(Modifier.height(16.dp))
        Button(onClick = onProviderKeys, modifier = Modifier.fillMaxWidth()) {
            Text("AI PROVIDER KEYS")
        }
        Spacer(Modifier.height(8.dp))
        OutlinedButton(onClick = onLogout, modifier = Modifier.fillMaxWidth()) {
            Text("Sign out")
        }
        Spacer(Modifier.height(20.dp))
        Text("COMMAND CENTERS", color = accent, style = MaterialTheme.typography.labelLarge)
        Spacer(Modifier.height(12.dp))
        LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(centers) { center ->
                Card(
                    Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    colors = CardDefaults.cardColors(containerColor = panelBackground)
                ) {
                    Column(Modifier.padding(18.dp)) {
                        Row(Modifier.fillMaxWidth()) {
                            Text(center.title, color = Color.White, style = MaterialTheme.typography.titleMedium)
                            Spacer(Modifier.weight(1f))
                            Text(center.count, color = accent, style = MaterialTheme.typography.labelMedium)
                        }
                        Spacer(Modifier.height(6.dp))
                        Text(center.subtitle, color = muted, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        }
    }
}

@Composable
private fun ProviderKeysScreen(token: String, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var statuses by remember { mutableStateOf(mapOf("openai" to false, "gemini" to false, "groq" to false)) }
    var busyProvider by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }

    suspend fun refreshStatuses() {
        val result = ApiClient.request("GET", "/v1/providers/status", token = token)
        val providers = result.optJSONObject("providers") ?: JSONObject()
        statuses = mapOf(
            "openai" to providers.optBoolean("openai"),
            "gemini" to providers.optBoolean("gemini"),
            "groq" to providers.optBoolean("groq")
        )
    }

    LaunchedEffect(token) {
        try { refreshStatuses() }
        catch (error: Exception) { message = error.message ?: "Could not load provider status" }
    }

    fun saveKey(provider: String, key: String) {
        scope.launch {
            busyProvider = provider
            message = null
            try {
                ApiClient.request(
                    "POST",
                    "/v1/providers/keys",
                    JSONObject().put("provider", provider).put("apiKey", key),
                    token
                )
                refreshStatuses()
                message = "$provider key saved securely for this account."
            } catch (error: Exception) {
                message = error.message ?: "Could not save provider key"
            } finally {
                busyProvider = null
            }
        }
    }

    fun deleteKey(provider: String) {
        scope.launch {
            busyProvider = provider
            message = null
            try {
                ApiClient.request("DELETE", "/v1/providers/keys/$provider", token = token)
                refreshStatuses()
                message = "$provider key deleted from this account."
            } catch (error: Exception) {
                message = error.message ?: "Could not delete provider key"
            } finally {
                busyProvider = null
            }
        }
    }

    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = onBack) { Text("← Dashboard") }
            Text("PROVIDER KEYS", color = accent, style = MaterialTheme.typography.labelLarge)
        }
        Text(
            "Keys belong to your account only. Saved keys are encrypted on the backend and are never shown again.",
            color = muted,
            style = MaterialTheme.typography.bodySmall
        )
        if (message != null) {
            Spacer(Modifier.height(8.dp))
            Text(
                message!!,
                color = if (message!!.contains("saved") || message!!.contains("deleted")) accent else Color(0xFFFF8A80)
            )
        }
        Spacer(Modifier.height(12.dp))
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            ProviderKeyCard("OpenAI", "openai", statuses["openai"] == true, busyProvider == "openai", ::saveKey, ::deleteKey)
            ProviderKeyCard("Google Gemini", "gemini", statuses["gemini"] == true, busyProvider == "gemini", ::saveKey, ::deleteKey)
            ProviderKeyCard("Groq", "groq", statuses["groq"] == true, busyProvider == "groq", ::saveKey, ::deleteKey)
        }
    }
}

@Composable
private fun ProviderKeyCard(
    title: String,
    provider: String,
    configured: Boolean,
    busy: Boolean,
    onSave: (String, String) -> Unit,
    onDelete: (String) -> Unit
) {
    var key by remember(provider) { mutableStateOf("") }
    Card(colors = CardDefaults.cardColors(containerColor = panelBackground)) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(title, color = Color.White, style = MaterialTheme.typography.titleMedium)
                Text(if (configured) "Configured" else "Not configured", color = if (configured) accent else muted)
            }
            OutlinedTextField(
                value = key,
                onValueChange = { key = it },
                modifier = Modifier.fillMaxWidth(),
                label = { Text(if (configured) "Enter a new key to replace" else "Paste your API key") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true
            )
            Button(
                onClick = { onSave(provider, key); key = "" },
                modifier = Modifier.fillMaxWidth(),
                enabled = !busy && key.trim().length >= 8
            ) {
                if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                else Text(if (configured) "Replace key" else "Save key")
            }
            if (configured) {
                TextButton(
                    onClick = { onDelete(provider) },
                    modifier = Modifier.fillMaxWidth(),
                    enabled = !busy
                ) { Text("Delete saved key") }
            }
        }
    }
}

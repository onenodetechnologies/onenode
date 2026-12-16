package com.onenode.kiosk

import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.UUID

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { MaterialTheme { OneNodeSetupScreen() } }
    }
}

@Composable
private fun OneNodeSetupScreen() {
    var shopCode by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var deviceName by remember { mutableStateOf("Android POS") }
    var message by remember { mutableStateOf("Sign in with your existing OneNode shop account.") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("OneNode", style = MaterialTheme.typography.headlineLarge)
        Text("Kiosk · Android foundation", style = MaterialTheme.typography.titleMedium)
        OutlinedTextField(shopCode, { shopCode = it }, label = { Text("Shop code") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(username, { username = it }, label = { Text("Username") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(password, { password = it }, label = { Text("Password") }, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(deviceName, { deviceName = it }, label = { Text("Device name") }, modifier = Modifier.fillMaxWidth())
        Button(
            enabled = !busy && shopCode.isNotBlank() && username.isNotBlank() && password.isNotBlank(),
            onClick = {
                busy = true
                message = "Connecting…"
                scope.launch {
                    message = withContext(Dispatchers.IO) {
                        runCatching {
                            val api = OneNodeApi(context)
                            val session = api.login(shopCode.trim(), username.trim(), password)
                            api.registerDevice(session, deviceName.trim())
                        }.fold(
                            onSuccess = { "Device registered. Store the returned device credential securely before enabling heartbeat." },
                            onFailure = { "Connection failed: ${it.message ?: "Unknown error"}" }
                        )
                    }
                    busy = false
                }
            },
            modifier = Modifier.fillMaxWidth()
        ) { Text(if (busy) "Please wait…" else "Sign in and register device") }
        Text(message, style = MaterialTheme.typography.bodyMedium)
        Text("This is a foundation screen. Secure credential storage, full POS screens and kiosk device-owner provisioning are later milestones.", style = MaterialTheme.typography.bodySmall)
    }
}

private class OneNodeApi(context: android.content.Context) {
    private val client = OkHttpClient()
    private val jsonType = "application/json; charset=utf-8".toMediaType()
    private val base = BuildConfig.ONENODE_API_BASE_URL.trimEnd('/')
    private val installId = context.getSharedPreferences("onenode_kiosk", android.content.Context.MODE_PRIVATE)
        .getString("install_id", null) ?: UUID.randomUUID().toString().also { id ->
            context.getSharedPreferences("onenode_kiosk", android.content.Context.MODE_PRIVATE)
                .edit().putString("install_id", id).apply()
        }

    private fun post(path: String, body: JSONObject, bearer: String? = null): JSONObject {
        val builder = Request.Builder().url("$base$path")
            .post(body.toString().toRequestBody(jsonType))
        if (bearer != null) builder.header("Authorization", "Bearer $bearer")
        client.newCall(builder.build()).execute().use { response ->
            val text = response.body?.string().orEmpty()
            val result = if (text.isBlank()) JSONObject() else JSONObject(text)
            if (!response.isSuccessful) error(result.optString("error", "HTTP ${response.code}"))
            return result
        }
    }

    fun login(shopCode: String, username: String, password: String): String {
        val body = JSONObject().put("shop_code", shopCode).put("username", username).put("password", password)
        return post("/api/app/login", body).getString("token")
    }

    fun registerDevice(session: String, name: String): JSONObject {
        val stableInstallId = installId
        val body = JSONObject()
            .put("device_uid", stableInstallId)
            .put("device_name", name)
            .put("platform", "android")
            .put("app_version", "0.1.0")
        return post("/api/kiosk/devices/register", body, session)
    }
}

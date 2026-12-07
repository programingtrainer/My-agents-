package com.myagents.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val CyberColors = darkColorScheme(
 primary = Color(0xFF35C8FF),
 secondary = Color(0xFF7B61FF),
 background = Color(0xFF070B14),
 surface = Color(0xFF111C2B),
 onPrimary = Color(0xFF00131D),
 onBackground = Color.White,
 onSurface = Color.White
)

@Composable
fun MyAgentsTheme(content: @Composable () -> Unit) {
 MaterialTheme(colorScheme = CyberColors, content = content)
}

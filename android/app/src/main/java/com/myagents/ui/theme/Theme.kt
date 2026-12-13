package com.myagents.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val CyberColors = darkColorScheme(
 primary = Color(0xFF4DD8FF),
 secondary = Color(0xFFA78BFA),
 background = Color(0xFF070A12),
 surface = Color(0xFF0F1626),
 onPrimary = Color(0xFF00131D),
 onBackground = Color.White,
 onSurface = Color.White
)

@Composable
fun MyAgentsTheme(content: @Composable () -> Unit) {
 MaterialTheme(colorScheme = CyberColors, content = content)
}

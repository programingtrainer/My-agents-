package com.myagents.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Design tokens shared by every screen. */
internal object Ds {
    val bg = Color(0xFF070A12)
    val surface = Color(0xFF0F1626)
    val surfaceHigh = Color(0xFF151E33)
    val line = Color(0xFF223049)
    val accent = Color(0xFF4DD8FF)
    val violet = Color(0xFFA78BFA)
    val text = Color(0xFFF1F5FB)
    val muted = Color(0xFF93A4BD)
    val ok = Color(0xFF4ADE9C)
    val warn = Color(0xFFFFC46B)
    val danger = Color(0xFFFF8A80)
    val brandBrush = Brush.linearGradient(listOf(Color(0xFF4DD8FF), Color(0xFF8B7BFF)))
    val heroBrush = Brush.linearGradient(listOf(Color(0xFF123A5A), Color(0xFF14213D), Color(0xFF2A2250)))
}

/** Bordered, softly rounded card. Pass [onClick] to make it tappable. */
@Composable
internal fun DsCard(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    container: Color = Ds.surface,
    content: @Composable ColumnScope.() -> Unit
) {
    val shape = RoundedCornerShape(20.dp)
    val base = modifier.clip(shape)
    Surface(
        modifier = if (onClick != null) base.clickable(onClick = onClick) else base,
        color = container,
        shape = shape,
        border = BorderStroke(1.dp, Ds.line)
    ) {
        Column(content = content)
    }
}

@Composable
internal fun DsPill(text: String, color: Color, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        color = color.copy(alpha = 0.14f),
        shape = CircleShape,
        border = BorderStroke(1.dp, color.copy(alpha = 0.35f))
    ) {
        Text(
            text,
            Modifier.padding(horizontal = 11.dp, vertical = 5.dp),
            color = color,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold
        )
    }
}

@Composable
internal fun DsAvatar(initials: String, modifier: Modifier = Modifier, size: Dp = 44.dp, brush: Brush = Ds.brandBrush) {
    Box(modifier.size(size).clip(CircleShape).background(brush), contentAlignment = Alignment.Center) {
        Text(initials, color = Color(0xFF05101C), fontWeight = FontWeight.Black, fontSize = (size.value * 0.36f).sp)
    }
}

@Composable
internal fun DsSection(title: String, action: String? = null, onAction: () -> Unit = {}) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        Text(title, color = Ds.text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        if (action != null) TextButton(onAction) { Text(action, color = Ds.accent, style = MaterialTheme.typography.labelMedium) }
    }
}

@Composable
internal fun DsStat(value: String, label: String, color: Color, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier,
        color = Ds.bg.copy(alpha = 0.55f),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, Ds.line)
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(value, color = color, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text(label, color = Ds.muted, style = MaterialTheme.typography.labelSmall)
        }
    }
}

@Composable
internal fun DsChip(text: String, onClick: () -> Unit) {
    Surface(
        modifier = Modifier.clip(CircleShape).clickable(onClick = onClick),
        color = Ds.surfaceHigh,
        shape = CircleShape,
        border = BorderStroke(1.dp, Ds.line)
    ) {
        Text(text, Modifier.padding(horizontal = 13.dp, vertical = 8.dp), color = Ds.text, style = MaterialTheme.typography.labelMedium)
    }
}

internal data class DsTab(val label: String, val selected: Boolean, val onClick: () -> Unit)

/** Label-only bottom navigation with a sliding pill indicator. */
@Composable
internal fun DsBottomBar(tabs: List<DsTab>) {
    Column(Modifier.fillMaxWidth().background(Ds.surface)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(Ds.line))
        Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp)) {
            tabs.forEach { tab ->
                Column(
                    Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).clickable(onClick = tab.onClick).padding(vertical = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Box(
                        Modifier.width(if (tab.selected) 26.dp else 6.dp).height(4.dp)
                            .background(if (tab.selected) Ds.accent else Ds.line, CircleShape)
                    )
                    Text(
                        tab.label,
                        color = if (tab.selected) Ds.text else Ds.muted,
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = if (tab.selected) FontWeight.Bold else FontWeight.Normal
                    )
                }
            }
        }
    }
}

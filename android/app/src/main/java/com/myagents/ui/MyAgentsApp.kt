package com.myagents.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

private data class Center(val title: String, val subtitle: String, val count: String)

@Composable
fun MyAgentsApp() {
 val centers = listOf(
  Center("Group Center", "Manage specialist agent groups", "10 groups"),
  Center("Chief Agent", "Sayed • Central coordination", "1 agent"),
  Center("Secretariat", "Sarah • Tasks and organization", "1 agent"),
  Center("Special Operations", "Authorized security and defense tasks", "15 agents"),
  Center("Innovation Center", "Planning, research and creative problem solving", "13 agents")
 )
 Column(Modifier.fillMaxSize().background(Color(0xFF070B14)).padding(20.dp)) {
  Text("MY AGENTS", color = Color(0xFF35C8FF), fontSize = 13.sp)
  Spacer(Modifier.height(8.dp))
  Text("Cyber Command", color = Color.White, style = MaterialTheme.typography.headlineMedium)
  Text("70-agent orchestration platform", color = Color(0xFF9BAFC4))
  Spacer(Modifier.height(24.dp))
  Text("COMMAND CENTERS", color = Color(0xFF35C8FF), style = MaterialTheme.typography.labelLarge)
  Spacer(Modifier.height(12.dp))
  LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
   items(centers) { center ->
    Card(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
     colors = CardDefaults.cardColors(containerColor = Color(0xFF111C2B))) {
     Column(Modifier.padding(18.dp)) {
      Row(Modifier.fillMaxWidth()) {
       Text(center.title, color = Color.White, style = MaterialTheme.typography.titleMedium)
       Spacer(Modifier.weight(1f))
       Text(center.count, color = Color(0xFF35C8FF), style = MaterialTheme.typography.labelMedium)
      }
      Spacer(Modifier.height(6.dp))
      Text(center.subtitle, color = Color(0xFF9BAFC4), style = MaterialTheme.typography.bodyMedium)
     }
    }
   }
  }
 }
}

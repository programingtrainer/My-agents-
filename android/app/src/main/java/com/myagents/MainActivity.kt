package com.myagents

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.myagents.ui.MyAgentsApp
import com.myagents.ui.theme.MyAgentsTheme

class MainActivity : ComponentActivity() {
 override fun onCreate(savedInstanceState: Bundle?) {
  enableEdgeToEdge()
  super.onCreate(savedInstanceState)
  setContent { MyAgentsTheme { MyAgentsApp() } }
 }
}

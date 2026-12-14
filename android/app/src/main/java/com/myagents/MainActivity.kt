package com.myagents

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.myagents.ui.MyAgentsApp
import com.myagents.ui.theme.MyAgentsTheme

class MainActivity : ComponentActivity() {
 override fun onCreate(savedInstanceState: Bundle?) {
  // The app is always dark, so system bar icons must always be light.
  enableEdgeToEdge(
   statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
   navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
  )
  super.onCreate(savedInstanceState)
  setContent { MyAgentsTheme { MyAgentsApp() } }
 }
}

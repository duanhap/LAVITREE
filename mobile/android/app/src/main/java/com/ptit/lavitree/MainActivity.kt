package com.ptit.lavitree

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val container = (application as LavitreeApplication).container
        setContent {
            LavitreeApp(container = container)
        }
    }
}

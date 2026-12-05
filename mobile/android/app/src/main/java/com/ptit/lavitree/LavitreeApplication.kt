package com.ptit.lavitree

import android.app.Application
import coil.Coil
import com.ptit.lavitree.di.AppContainer

class LavitreeApplication : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        // Gắn ImageLoader không chứa AuthInterceptor làm mặc định toàn ứng dụng
        Coil.setImageLoader(container.imageLoader)
    }
}

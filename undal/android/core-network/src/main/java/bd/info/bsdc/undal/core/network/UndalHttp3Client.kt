package bd.info.bsdc.undal.core.network

import android.content.Context
import com.google.net.cronet.okhttptransport.CronetInterceptor
import okhttp3.OkHttpClient
import org.chromium.net.CronetEngine
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

/**
 * Undal HTTP/3 (QUIC) Network Stack using Google Cronet + OkHttp 4 + Retrofit 2.
 * Enables sub-50ms connection migration between mobile data and Wi-Fi.
 */
object UndalHttp3Client {
    const val DEFAULT_BASE_DOMAIN = "undal.bsdc.info.bd"

    fun createOkHttpClient(context: Context): OkHttpClient {
        val cronetEngine = CronetEngine.Builder(context.applicationContext)
            .enableQuic(true)
            .enableHttp2(true)
            .enableBrotli(true)
            .build()

        return OkHttpClient.Builder()
            .addInterceptor(CronetInterceptor.newBuilder(cronetEngine).build())
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .build()
    }

    fun createRetrofit(okHttpClient: OkHttpClient, serviceSubdomain: String, baseDomain: String = DEFAULT_BASE_DOMAIN): Retrofit {
        return Retrofit.Builder()
            .baseUrl("https://$serviceSubdomain.$baseDomain/")
            .client(okHttpClient)
            .addConverterFactory(GsonConverterFactory.create())
            .build()
    }
}

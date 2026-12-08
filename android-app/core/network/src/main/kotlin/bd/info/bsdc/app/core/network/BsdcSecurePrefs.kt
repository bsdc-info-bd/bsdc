package bd.info.bsdc.app.core.network

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Hardware-backed AES-256-GCM encrypted [SharedPreferences] wrapper powered by
 * `AndroidKeyStore` (no deprecated `androidx.security:security-crypto` artifact).
 *
 * - Encrypts string and string-set values with a random 12-byte IV and 128-bit
 *   GCM authentication tag (`enc:v1:<base64(iv || ciphertext || tag)>`).
 * - Transparently reads legacy unencrypted keys saved before the Response 2
 *   security upgrade so existing members do not lose UI/market preferences; the
 *   next write re-seals those keys under AES-256-GCM.
 * - Fails closed when a tampered ciphertext fails GCM tag verification (returns
 *   the caller's default value rather than crashing).
 */
object BsdcSecurePrefs {

    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "bd.info.bsdc.app.prefs.aes256gcm.v1"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128
    private const val CIPHER_PREFIX = "enc:v1:"

    private val keyLock = Any()
    private val secureRandom = SecureRandom()

    @Volatile
    private var cachedKey: SecretKey? = null

    /** Opens an AES-256-GCM encrypted [SharedPreferences] file by [name]. */
    fun open(context: Context, name: String): SharedPreferences {
        val delegate = context.applicationContext.getSharedPreferences(name, Context.MODE_PRIVATE)
        return EncryptedDelegate(delegate)
    }

    private fun masterKey(): SecretKey {
        cachedKey?.let { return it }
        synchronized(keyLock) {
            cachedKey?.let { return it }
            val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            val existing = (keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
            if (existing != null) {
                cachedKey = existing
                return existing
            }
            val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
            val spec = KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build()
            generator.init(spec)
            val created = generator.generateKey()
            cachedKey = created
            return created
        }
    }

    internal fun encryptText(plaintext: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        val key = masterKey()
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv ?: ByteArray(IV_BYTES).also { secureRandom.nextBytes(it) }
        val ciphertext = cipher.doFinal(plaintext.toByteArray(StandardCharsets.UTF_8))
        val packed = ByteArray(iv.size + ciphertext.size)
        System.arraycopy(iv, 0, packed, 0, iv.size)
        System.arraycopy(ciphertext, 0, packed, iv.size, ciphertext.size)
        return CIPHER_PREFIX + Base64.encodeToString(packed, Base64.NO_WRAP)
    }

    internal fun decryptText(stored: String): String? {
        if (!stored.startsWith(CIPHER_PREFIX)) {
            // Legacy pre-vault plaintext entry: return as-is until next write seals it.
            return stored
        }
        return runCatching {
            val packed = Base64.decode(stored.removePrefix(CIPHER_PREFIX), Base64.NO_WRAP)
            if (packed.size <= IV_BYTES) return null
            val iv = packed.copyOfRange(0, IV_BYTES)
            val body = packed.copyOfRange(IV_BYTES, packed.size)
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, masterKey(), GCMParameterSpec(TAG_BITS, iv))
            String(cipher.doFinal(body), StandardCharsets.UTF_8)
        }.getOrNull()
    }

    private class EncryptedDelegate(
        private val delegate: SharedPreferences,
    ) : SharedPreferences {

        override fun getAll(): MutableMap<String, *> {
            val out = LinkedHashMap<String, Any?>()
            for ((key, value) in delegate.all) {
                out[key] = if (value is String) decryptText(value) else value
            }
            return out
        }

        override fun getString(key: String?, defValue: String?): String? {
            if (key == null) return defValue
            val raw = delegate.getString(key, null) ?: return defValue
            return decryptText(raw) ?: defValue
        }

        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? {
            if (key == null) return defValues
            val encoded = runCatching { delegate.getString(key, null) }.getOrNull()
            if (encoded != null && encoded.startsWith(CIPHER_PREFIX)) {
                val json = decryptText(encoded) ?: return defValues
                return runCatching {
                    val array = JSONArray(json)
                    val result = LinkedHashSet<String>(array.length())
                    for (i in 0 until array.length()) {
                        result.add(array.getString(i))
                    }
                    result
                }.getOrDefault(defValues)
            }
            // Legacy pre-vault plaintext StringSet fallback.
            return runCatching {
                delegate.getStringSet(key, null)?.let { LinkedHashSet(it) }
            }.getOrNull() ?: defValues
        }

        override fun getInt(key: String?, defValue: Int): Int =
            if (key == null) defValue else delegate.getInt(key, defValue)

        override fun getLong(key: String?, defValue: Long): Long =
            if (key == null) defValue else delegate.getLong(key, defValue)

        override fun getFloat(key: String?, defValue: Float): Float =
            if (key == null) defValue else delegate.getFloat(key, defValue)

        override fun getBoolean(key: String?, defValue: Boolean): Boolean =
            if (key == null) defValue else delegate.getBoolean(key, defValue)

        override fun contains(key: String?): Boolean =
            key != null && delegate.contains(key)

        override fun edit(): SharedPreferences.Editor = EncryptedEditor(delegate.edit())

        override fun registerOnSharedPreferenceChangeListener(
            listener: SharedPreferences.OnSharedPreferenceChangeListener?,
        ) {
            delegate.registerOnSharedPreferenceChangeListener(listener)
        }

        override fun unregisterOnSharedPreferenceChangeListener(
            listener: SharedPreferences.OnSharedPreferenceChangeListener?,
        ) {
            delegate.unregisterOnSharedPreferenceChangeListener(listener)
        }
    }

    private class EncryptedEditor(
        private val editor: SharedPreferences.Editor,
    ) : SharedPreferences.Editor {

        override fun putString(key: String?, value: String?): SharedPreferences.Editor {
            if (key == null) return this
            if (value == null) {
                editor.remove(key)
            } else {
                editor.putString(key, encryptText(value))
            }
            return this
        }

        override fun putStringSet(key: String?, values: MutableSet<String>?): SharedPreferences.Editor {
            if (key == null) return this
            if (values == null) {
                editor.remove(key)
            } else {
                val array = JSONArray()
                values.forEach { array.put(it) }
                editor.putString(key, encryptText(array.toString()))
            }
            return this
        }

        override fun putInt(key: String?, value: Int): SharedPreferences.Editor {
            editor.putInt(key, value)
            return this
        }

        override fun putLong(key: String?, value: Long): SharedPreferences.Editor {
            editor.putLong(key, value)
            return this
        }

        override fun putFloat(key: String?, value: Float): SharedPreferences.Editor {
            editor.putFloat(key, value)
            return this
        }

        override fun putBoolean(key: String?, value: Boolean): SharedPreferences.Editor {
            editor.putBoolean(key, value)
            return this
        }

        override fun remove(key: String?): SharedPreferences.Editor {
            editor.remove(key)
            return this
        }

        override fun clear(): SharedPreferences.Editor {
            editor.clear()
            return this
        }

        override fun commit(): Boolean = editor.commit()

        override fun apply() {
            editor.apply()
        }
    }
}

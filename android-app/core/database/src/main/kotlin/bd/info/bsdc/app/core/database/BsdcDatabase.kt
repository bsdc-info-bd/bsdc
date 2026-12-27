package bd.info.bsdc.app.core.database

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.room.withTransaction
import androidx.sqlite.db.SupportSQLiteDatabase
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

@Database(
    entities = [
        CachedPostEntity::class,
        BookmarkEntity::class,
        PendingDraftEntity::class,
        PendingOutboxMessageEntity::class,
        CachedThreadEntity::class,
        CachedMessageEntity::class,
        VerificationHistoryEntity::class,
        SavedSearchEntity::class,
        SavedOpportunityEntity::class,
    ],
    // 5 adds a nullable metadata payload to pending drafts. 6 adds the owned media
    // asset key to queued images; existing outbox rows keep their original payload.
    version = 6,
    exportSchema = false,
)
abstract class BsdcDatabase : RoomDatabase() {
    /** Shared by foreground messenger sends, background sync, and account-data cleanup. */
    val outboxMutex: Mutex = Mutex()

    abstract fun postDao(): PostDao
    abstract fun bookmarkDao(): BookmarkDao
    abstract fun pendingDraftDao(): PendingDraftDao
    abstract fun outboxMessageDao(): OutboxMessageDao
    abstract fun messengerCacheDao(): MessengerCacheDao
    abstract fun verificationHistoryDao(): VerificationHistoryDao
    abstract fun savedSearchDao(): SavedSearchDao
    abstract fun savedOpportunityDao(): SavedOpportunityDao

    /**
     * Wipes user-owned offline caches on atomic sign-out / account switch so
     * no private bookmarks, drafts, messages, or feeds bleed between members.
     */
    suspend fun wipeUserScopedTables() {
        // Serialize cleanup with a flush. Otherwise a sign-out can wipe the row while an old
        // request is still in flight, and a later completion can recreate or report stale state.
        outboxMutex.withLock {
            withTransaction {
                bookmarkDao().deleteAll()
                pendingDraftDao().deleteAll()
                outboxMessageDao().deleteAll()
                messengerCacheDao().deleteAllMessages()
                messengerCacheDao().deleteAllThreads()
                postDao().deleteAll()
                verificationHistoryDao().deleteAll()
                savedSearchDao().deleteAll()
                savedOpportunityDao().deleteAll()
            }
        }
    }

    companion object {
        val MIGRATION_4_5 = object : Migration(4, 5) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL(
                    "ALTER TABLE `pending_drafts` ADD COLUMN `draftOptionsJson` TEXT",
                )
            }
        }

        val MIGRATION_5_6 = object : Migration(5, 6) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL(
                    "ALTER TABLE `pending_outbox_messages` ADD COLUMN `mediaAssetId` TEXT",
                )
            }
        }

        @Volatile
        private var instance: BsdcDatabase? = null

        fun getInstance(context: Context): BsdcDatabase =
            instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    BsdcDatabase::class.java,
                    "bsdc_offline.db",
                )
                    .addMigrations(MIGRATION_4_5, MIGRATION_5_6)
                    .fallbackToDestructiveMigration(true)
                    .build()
                    .also { instance = it }
            }
    }
}

package bd.info.bsdc.app.core.database

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.migration.Migration
import androidx.room.withTransaction
import androidx.sqlite.db.SupportSQLiteDatabase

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
    // 5 adds a nullable metadata payload to pending drafts. The migration preserves
    // existing drafts while older rows decode with safe composer defaults.
    version = 5,
    exportSchema = false,
)
abstract class BsdcDatabase : RoomDatabase() {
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

    companion object {
        val MIGRATION_4_5 = object : Migration(4, 5) {
            override fun migrate(database: SupportSQLiteDatabase) {
                database.execSQL(
                    "ALTER TABLE `pending_drafts` ADD COLUMN `draftOptionsJson` TEXT",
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
                    .addMigrations(MIGRATION_4_5)
                    .fallbackToDestructiveMigration(true)
                    .build()
                    .also { instance = it }
            }
    }
}

package bd.info.bsdc.app.core.database

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.withTransaction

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
    // 4 adds `cached_posts.authorVerifiedUntil`. Every table here is a cache or
    // an outbox, and the builder already falls back to a destructive migration,
    // so the bump costs a re-fetch on upgrade rather than a hand-written
    // migration for a column nobody can lose data in.
    version = 4,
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
        @Volatile
        private var instance: BsdcDatabase? = null

        fun getInstance(context: Context): BsdcDatabase =
            instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    BsdcDatabase::class.java,
                    "bsdc_offline.db",
                )
                    .fallbackToDestructiveMigration()
                    .build()
                    .also { instance = it }
            }
    }
}

package bd.info.bsdc.app.core.database

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface PostDao {
    @Query("SELECT * FROM posts_cache WHERE algorithm = :algorithm ORDER BY feedOrder ASC")
    fun observeFeed(algorithm: String): Flow<List<CachedPostEntity>>

    @Query("SELECT * FROM posts_cache WHERE algorithm = :algorithm ORDER BY feedOrder ASC LIMIT :limit")
    suspend fun listFeed(algorithm: String, limit: Int): List<CachedPostEntity>

    @Query("SELECT * FROM posts_cache WHERE postId = :postId LIMIT 1")
    suspend fun findById(postId: String): CachedPostEntity?

    @Query("SELECT * FROM posts_cache WHERE title LIKE '%' || :query || '%' OR excerpt LIKE '%' || :query || '%' OR tagsJson LIKE '%' || :query || '%' ORDER BY feedOrder ASC LIMIT 40")
    suspend fun searchOffline(query: String): List<CachedPostEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(posts: List<CachedPostEntity>)

    @Query("DELETE FROM posts_cache WHERE algorithm = :algorithm")
    suspend fun clearAlgorithm(algorithm: String)

    @Query("DELETE FROM posts_cache WHERE cachedAtEpochMs < :olderThanEpochMs")
    suspend fun pruneOlderThan(olderThanEpochMs: Long)

    @Query("SELECT COUNT(*) FROM posts_cache WHERE algorithm = :algorithm")
    suspend fun countFeed(algorithm: String): Int

    @Query("SELECT COUNT(*) FROM posts_cache")
    suspend fun countAll(): Int

    @Query("DELETE FROM posts_cache")
    suspend fun deleteAll()
}

@Dao
interface BookmarkDao {
    @Query("SELECT * FROM bookmarks_cache ORDER BY savedAtEpochMs DESC")
    fun observeAll(): Flow<List<BookmarkEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(bookmark: BookmarkEntity)

    @Query("DELETE FROM bookmarks_cache WHERE postId = :postId")
    suspend fun remove(postId: String)

    @Query("DELETE FROM bookmarks_cache")
    suspend fun deleteAll()
}

@Dao
interface PendingDraftDao {
    @Query("SELECT * FROM pending_drafts ORDER BY updatedAtEpochMs DESC")
    fun observeAll(): Flow<List<PendingDraftEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(draft: PendingDraftEntity)

    @Query("DELETE FROM pending_drafts WHERE localId = :localId")
    suspend fun remove(localId: String)

    @Query("DELETE FROM pending_drafts")
    suspend fun deleteAll()
}

@Dao
interface OutboxMessageDao {
    @Query("SELECT * FROM pending_outbox_messages WHERE conversationId = :conversationId ORDER BY createdAtEpochMs ASC")
    fun observeForConversation(conversationId: String): Flow<List<PendingOutboxMessageEntity>>

    @Query("SELECT * FROM pending_outbox_messages WHERE status IN ('PENDING', 'FAILED') AND retryCount < 6 ORDER BY createdAtEpochMs ASC")
    suspend fun listFlushable(): List<PendingOutboxMessageEntity>

    /** Include interrupted and exhausted rows when reconciling against a confirmed server page. */
    @Query("SELECT * FROM pending_outbox_messages WHERE conversationId = :conversationId ORDER BY createdAtEpochMs ASC")
    suspend fun listForConversation(conversationId: String): List<PendingOutboxMessageEntity>

    @Query("SELECT * FROM pending_outbox_messages WHERE clientMessageId = :clientId LIMIT 1")
    suspend fun findByClientId(clientId: String): PendingOutboxMessageEntity?

    @Query("SELECT COUNT(*) FROM pending_outbox_messages WHERE status IN ('PENDING', 'FAILED') AND retryCount < 6")
    suspend fun countFlushable(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(message: PendingOutboxMessageEntity)

    /** A process restart has no in-flight request to preserve; make the row retryable again. */
    @Query("UPDATE pending_outbox_messages SET status = 'FAILED' WHERE status = 'SENDING'")
    suspend fun recoverInterrupted()

    @Query("UPDATE pending_outbox_messages SET status = :status, retryCount = :retryCount WHERE clientMessageId = :clientId")
    suspend fun updateStatus(clientId: String, status: String, retryCount: Int)

    /** Persist a completed upload before the first send attempt can lose its response. */
    @Query("UPDATE pending_outbox_messages SET mediaUrl = :mediaUrl, mediaAssetId = :mediaAssetId, mediaName = :mediaName WHERE clientMessageId = :clientId")
    suspend fun updateMedia(
        clientId: String,
        mediaUrl: String,
        mediaAssetId: String?,
        mediaName: String,
    )

    @Query("DELETE FROM pending_outbox_messages WHERE clientMessageId = :clientId")
    suspend fun remove(clientId: String)

    @Query("DELETE FROM pending_outbox_messages WHERE conversationId NOT IN (:keepIds)")
    suspend fun deleteForThreadsNotIn(keepIds: List<String>)

    @Query("DELETE FROM pending_outbox_messages")
    suspend fun deleteAll()
}

@Dao
interface MessengerCacheDao {
    @Query("SELECT * FROM threads_cache ORDER BY isPinned DESC, lastMessageAtEpochMs DESC")
    fun observeThreads(): Flow<List<CachedThreadEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertThreads(threads: List<CachedThreadEntity>)

    @Query("DELETE FROM threads_cache WHERE conversationId NOT IN (:keepIds)")
    suspend fun deleteThreadsNotIn(keepIds: List<String>)

    @Query("DELETE FROM messages_cache WHERE conversationId NOT IN (:keepIds)")
    suspend fun deleteMessagesForThreadsNotIn(keepIds: List<String>)

    // Keep the latest bounded offline window. The repository reverses this page for the
    // LazyColumn; a plain ASC LIMIT would pin the oldest history and hide new messages.
    @Query("SELECT * FROM messages_cache WHERE conversationId = :conversationId ORDER BY createdAtEpochMs DESC LIMIT 200")
    fun observeMessages(conversationId: String): Flow<List<CachedMessageEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertMessages(messages: List<CachedMessageEntity>)

    @Query("DELETE FROM threads_cache")
    suspend fun deleteAllThreads()

    @Query("DELETE FROM messages_cache")
    suspend fun deleteAllMessages()
}

@Dao
interface VerificationHistoryDao {
    @Query("SELECT * FROM verification_history ORDER BY verifiedAtEpochMs DESC LIMIT 100")
    fun observeHistory(): Flow<List<VerificationHistoryEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: VerificationHistoryEntity)

    @Query("DELETE FROM verification_history")
    suspend fun deleteAll()
}

@Dao
interface SavedSearchDao {
    @Query("SELECT * FROM saved_searches ORDER BY searchedAtEpochMs DESC LIMIT 20")
    fun observeRecent(): Flow<List<SavedSearchEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(search: SavedSearchEntity)

    @Query("DELETE FROM saved_searches")
    suspend fun deleteAll()
}

@Dao
interface SavedOpportunityDao {
    @Query("SELECT * FROM saved_opportunities ORDER BY savedAtEpochMs DESC")
    fun observeAll(): Flow<List<SavedOpportunityEntity>>

    @Query("SELECT * FROM saved_opportunities WHERE kind = :kind ORDER BY savedAtEpochMs DESC")
    fun observeKind(kind: String): Flow<List<SavedOpportunityEntity>>

    @Query("SELECT EXISTS(SELECT 1 FROM saved_opportunities WHERE key = :key)")
    suspend fun contains(key: String): Boolean

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: SavedOpportunityEntity)

    @Query("DELETE FROM saved_opportunities WHERE key = :key")
    suspend fun delete(key: String)

    @Query("DELETE FROM saved_opportunities")
    suspend fun deleteAll()
}

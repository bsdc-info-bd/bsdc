package bd.info.bsdc.undal.core.database

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "cached_orders")
data class CachedOrderEntity(
    @PrimaryKey val orderId: String,
    val orderCode: String,
    val status: String,
    val customerTotalCodPaisa: Long,
    val prepMinutesAssigned: Int,
    val pickupQrToken: String,
    val updatedAtMs: Long
)

@Entity(tableName = "queued_gps_breadcrumbs")
data class QueuedGpsBreadcrumbEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val riderId: String,
    val lat: Double,
    val lng: Double,
    val heading: Float,
    val speedKmh: Float,
    val recordedAtMs: Long
)

@Dao
interface UndalOrderDao {
    @Query("SELECT * FROM cached_orders ORDER BY updatedAtMs DESC")
    fun observeOrders(): Flow<List<CachedOrderEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertOrders(orders: List<CachedOrderEntity>)
}

@Dao
interface UndalGpsQueueDao {
    @Query("SELECT * FROM queued_gps_breadcrumbs ORDER BY recordedAtMs ASC LIMIT 50")
    suspend fun getPending(): List<QueuedGpsBreadcrumbEntity>

    @Insert
    suspend fun enqueue(point: QueuedGpsBreadcrumbEntity)

    @Query("DELETE FROM queued_gps_breadcrumbs WHERE id <= :maxId")
    suspend fun purgeUpTo(maxId: Long)
}

@Database(
    entities = [CachedOrderEntity::class, QueuedGpsBreadcrumbEntity::class],
    version = 1,
    exportSchema = false
)
abstract class UndalRoomDatabase : RoomDatabase() {
    abstract fun orderDao(): UndalOrderDao
    abstract fun gpsQueueDao(): UndalGpsQueueDao
}

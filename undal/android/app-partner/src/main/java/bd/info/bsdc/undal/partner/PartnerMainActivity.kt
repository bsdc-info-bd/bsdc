package bd.info.bsdc.undal.partner

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.bsdc.undal.core.alarm.OrderAlarmForegroundService
import bd.info.bsdc.undal.core.ui.UndalCrimson
import bd.info.bsdc.undal.core.ui.UndalEmerald
import bd.info.bsdc.undal.core.ui.UndalEmptyStateCard
import bd.info.bsdc.undal.core.ui.UndalTheme

class PartnerMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            UndalTheme { PartnerConsoleScreen() }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PartnerConsoleScreen() {
    val context = LocalContext.current
    var isOnline by remember { mutableStateOf(false) }
    var prepMinutes by remember { mutableIntStateOf(20) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Undal Partner Console", fontWeight = FontWeight.Bold) },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = UndalCrimson,
                    titleContentColor = Color.White
                )
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            Card(modifier = Modifier.fillMaxWidth()) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column {
                        Text(if (isOnline) "Online & Listening (2s Heartbeat)" else "Store Offline", fontWeight = FontWeight.Bold)
                        Text("FCM v1 Data-Only Urgent Alarm Ready", color = Color(0xFF52525B))
                    }
                    Switch(checked = isOnline, onCheckedChange = { isOnline = it })
                }
            }

            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Default / Bulk Prep Time (Max 200 min): $prepMinutes min", fontWeight = FontWeight.Bold)
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        OutlinedButton(onClick = { prepMinutes = (prepMinutes - 5).coerceAtLeast(5) }) {
                            Text("- 5 min")
                        }
                        Button(
                            onClick = { prepMinutes = (prepMinutes + 5).coerceAtMost(200) },
                            colors = ButtonDefaults.buttonColors(containerColor = UndalEmerald)
                        ) {
                            Text("+ 5 min")
                        }
                        OutlinedButton(onClick = {
                            context.startService(
                                Intent(context, OrderAlarmForegroundService::class.java).apply {
                                    action = OrderAlarmForegroundService.ACTION_STOP_ALARM
                                }
                            )
                        }) {
                            Text("Silence Alarm")
                        }
                    }
                }
            }

            UndalEmptyStateCard(
                title = if (isOnline) "You're Online & Listening" else "Go Online to Receive Orders",
                subtitle = "Incoming orders trigger a continuous alarm until accepted or rejected. Verified Rider QR pickup tokens appear automatically on active orders."
            )
        }
    }
}

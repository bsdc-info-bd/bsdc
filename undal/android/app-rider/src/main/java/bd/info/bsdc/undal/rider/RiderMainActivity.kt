package bd.info.bsdc.undal.rider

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
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.bsdc.undal.core.ui.UndalCrimson
import bd.info.bsdc.undal.core.ui.UndalEmerald
import bd.info.bsdc.undal.core.ui.UndalEmptyStateCard
import bd.info.bsdc.undal.core.ui.UndalTheme

class RiderMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            UndalTheme { RiderShiftScreen() }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RiderShiftScreen() {
    var shiftActive by remember { mutableStateOf(false) }
    var isCodLocked by remember { mutableStateOf(false) }
    var codCashPaisa by remember { mutableLongStateOf(0L) }
    var bkashTrxId by remember { mutableStateOf("") }
    var senderPhone by remember { mutableStateOf("") }
    var senderName by remember { mutableStateOf("") }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Undal Rider Shift", fontWeight = FontWeight.Bold) },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = if (isCodLocked) Color(0xFFDC2626) else UndalCrimson,
                    titleContentColor = Color.White
                )
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            if (isCodLocked) {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text("COD SHIFT-END SETTLEMENT LOCKED", fontWeight = FontWeight.ExtraBold, color = Color(0xFFDC2626))
                        Text("Send collected cash via bKash Send Money (0 cash-out fee) and submit all 4 proofs to unlock.")
                        OutlinedTextField(value = bkashTrxId, onValueChange = { bkashTrxId = it }, label = { Text("bKash TrxID") }, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(value = senderPhone, onValueChange = { senderPhone = it }, label = { Text("Sender bKash Number") }, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(value = senderName, onValueChange = { senderName = it }, label = { Text("Sender Account Name") }, modifier = Modifier.fillMaxWidth())
                        Button(
                            onClick = { /* Submits selfie + TrxID + screenshot + sender to hybrid.api */ },
                            enabled = bkashTrxId.isNotBlank() && senderPhone.isNotBlank() && senderName.isNotBlank(),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Submit COD Settlement for Admin Approval")
                        }
                    }
                }
            } else {
                Card(modifier = Modifier.fillMaxWidth()) {
                    Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("COD Wallet Held: ৳${codCashPaisa / 100}.${(codCashPaisa % 100).toString().padStart(2, '0')}", fontWeight = FontWeight.Bold)
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(
                                onClick = { shiftActive = !shiftActive },
                                colors = ButtonDefaults.buttonColors(containerColor = if (shiftActive) UndalCrimson else UndalEmerald)
                            ) {
                                Text(if (shiftActive) "End Shift (Delete D1)" else "Start Shift (Live Selfie)")
                            }
                        }
                    }
                }

                UndalEmptyStateCard(
                    title = if (shiftActive) "Waiting for nearby orders in your zone" else "Shift Offline",
                    subtitle = "GPS updates upload to Cloudflare D1 only on >= 100m movement and are hard-deleted immediately when you End Shift."
                )
            }
        }
    }
}

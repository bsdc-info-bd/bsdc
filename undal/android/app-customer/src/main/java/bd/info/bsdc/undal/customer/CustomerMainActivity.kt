package bd.info.bsdc.undal.customer

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.bsdc.undal.core.ui.UndalCrimson
import bd.info.bsdc.undal.core.ui.UndalEmptyStateCard
import bd.info.bsdc.undal.core.ui.UndalTheme

class CustomerMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            UndalTheme {
                CustomerDiscoveryScreen()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CustomerDiscoveryScreen() {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Undal — Live Food & Grocery", fontWeight = FontWeight.Bold) },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = UndalCrimson,
                    titleContentColor = Color.White
                )
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            UndalEmptyStateCard(
                title = "No vendors active in your delivery zone yet",
                subtitle = "Undal displays only real, Admin-verified restaurants and home kitchens in your PostGIS delivery zone. Pull to refresh or update your pin."
            )
        }
    }
}

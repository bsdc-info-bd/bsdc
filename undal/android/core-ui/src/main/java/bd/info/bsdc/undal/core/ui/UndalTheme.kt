package bd.info.bsdc.undal.core.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

val UndalCrimson = Color(0xFFE21B70)
val UndalEmerald = Color(0xFF06C167)
val UndalObsidian = Color(0xFF141414)
val UndalAlabaster = Color(0xFFFAFAFA)

private val UndalLightScheme = lightColorScheme(
    primary = UndalCrimson,
    secondary = UndalEmerald,
    background = UndalAlabaster,
    surface = Color.White,
    onPrimary = Color.White,
    onSecondary = Color.White,
    onBackground = UndalObsidian,
    onSurface = UndalObsidian
)

@Composable
fun UndalTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = UndalLightScheme, content = content)
}

@Composable
fun UndalEmptyStateCard(title: String, subtitle: String, modifier: Modifier = Modifier) {
    Card(
        modifier = modifier.fillMaxWidth().padding(16.dp),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White)
    ) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(text = title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            Text(text = subtitle, style = MaterialTheme.typography.bodyMedium, color = Color(0xFF52525B), textAlign = TextAlign.Center)
        }
    }
}

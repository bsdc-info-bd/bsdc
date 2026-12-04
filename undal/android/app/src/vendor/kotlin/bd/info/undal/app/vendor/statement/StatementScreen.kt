package bd.info.undal.app.vendor.statement

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.ui.theme.VendorPalette
import bd.info.undal.app.ui.theme.VendorType
import bd.info.undal.app.vendor.data.StatementDto
import bd.info.undal.app.vendor.data.Tone

/**
 * The weekly statement.
 *
 * The layout is an accountant's: what came in, what was withheld, what was added, then
 * one big net figure. The net is the largest thing on the screen because it is the only
 * number a shopkeeper is actually looking for, and it is monospace so two statements a
 * month apart can be compared by eye down the last digit.
 */
@Composable
fun StatementScreen(
    state: StatementState,
    onRefresh: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier = modifier.fillMaxSize().background(VendorPalette.surface)) {
        Surface(color = VendorPalette.role, contentColor = Color.White) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Statement", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                    Text(
                        "Issued every Saturday",
                        style = MaterialTheme.typography.labelSmall,
                        color = Color.White.copy(alpha = 0.78f),
                    )
                }
                TextButton(onClick = onRefresh) { Text("Refresh", color = Color.White) }
            }
        }

        when (state) {
            is StatementState.Loading -> Loading()
            is StatementState.Loaded -> Statement(state.statement)
            is StatementState.Unusable -> Notice("Not ready to pay", state.reason, onRefresh, retry = true)
            is StatementState.Absent -> Notice(
                "No sales that week",
                "এই সপ্তাহে কোনো বিক্রি হয়নি। অর্ডার এলে সাপ্তাহিক হিসাব এখানে দেখা যাবে।",
                onRefresh,
                retry = true,
            )
            is StatementState.Failed -> Notice("The statement did not load", state.message, onRefresh, retry = true)
        }
    }
}

@Composable
private fun Statement(statement: StatementDto) {
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
    ) {
        Text(
            "${statement.periodStartDate} – ${statement.periodEndDate}",
            style = MaterialTheme.typography.labelMedium,
            color = VendorPalette.inkSoft,
        )
        Text(
            "${statement.orderCount} ${if (statement.orderCount == 1) "order" else "orders"}",
            style = MaterialTheme.typography.bodySmall,
            color = VendorPalette.inkSoft,
        )

        Spacer(Modifier.height(12.dp))

        Surface(shape = RoundedCornerShape(12.dp), color = VendorPalette.surfaceAlt, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp)) {
                for (line in statement.lines) {
                    Row(Modifier.fillMaxWidth().padding(vertical = 5.dp)) {
                        Text(
                            line.label,
                            style = MaterialTheme.typography.bodyMedium,
                            color = VendorPalette.ink,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            line.amount,
                            style = VendorType.price,
                            color = when (line.tone) {
                                Tone.DEDUCTION -> VendorPalette.danger
                                Tone.CREDIT -> VendorPalette.ok
                                Tone.PLAIN -> VendorPalette.ink
                            },
                        )
                    }
                }

                HorizontalDivider(Modifier.padding(vertical = 10.dp), color = VendorPalette.neutral)

                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        "You are paid",
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        MoneyFormat.format(statement.net),
                        style = VendorType.money,
                        color = VendorPalette.ok,
                    )
                }
            }
        }

        Spacer(Modifier.height(12.dp))

        // The deduction explanation, because "15%" and "5%" are the two questions every
        // vendor asks on their first statement and the answer should not need a phone call.
        Text(
            "Commission is 15% of your sales; 5% is VAT withheld and part of it funds rider " +
                "bonuses. Both are taken at the moment an order is delivered, not here — this " +
                "page only adds up what already happened.",
            style = MaterialTheme.typography.bodySmall,
            color = VendorPalette.inkSoft,
        )
    }
}

@Composable
private fun Loading() {
    Column(
        Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        CircularProgressIndicator(color = VendorPalette.role, strokeWidth = 2.dp)
    }
}

@Composable
private fun Notice(title: String, body: String, onRefresh: () -> Unit, retry: Boolean) {
    Column(
        Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(body, style = MaterialTheme.typography.bodyMedium, color = VendorPalette.inkSoft)
        if (retry) {
            Spacer(Modifier.height(16.dp))
            Button(onClick = onRefresh, colors = ButtonDefaults.buttonColors(containerColor = VendorPalette.role)) {
                Text("Try again")
            }
        }
    }
}

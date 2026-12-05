package bd.info.undal.app.customer

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import bd.info.undal.app.core.AddressRules
import bd.info.undal.app.ui.theme.CustomerPalette

/**
 * C11 — adding an address.
 *
 * The one field the form cannot fill in for the customer is the pin, and it is the one a
 * rider actually needs: an address with no coordinate cannot be routed to. So the pin is
 * required, the button stays disabled until it is dropped, and the reason is printed
 * under the picker rather than left to a guess.
 *
 * The label is offered as three chips — Home, Office, Bari — because a customer naming
 * their fourth address types a name they will not recognise a week later.
 */
@Composable
fun AddressScreen(
    form: AddressFormState?,
    onLabel: (String) -> Unit,
    onText: (String) -> Unit,
    onPhone: (String) -> Unit,
    onPin: (Double, Double) -> Unit,
    onSave: () -> Unit,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.fillMaxSize().background(CustomerPalette.surface)) {
        Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onBack) { Text("← Addresses") }
            Spacer(Modifier.weight(1f))
            Text("New address", fontSize = 18.sp, fontWeight = FontWeight.Bold)
        }

        if (form == null) {
            // The form is created when the screen opens; a null here means it has just
            // been saved and closed, and the caller is navigating away.
            return@Column
        }

        Column(Modifier.padding(horizontal = 16.dp)) {
            Text("Name it", fontSize = 13.sp, color = CustomerPalette.inkSoft)
            Spacer(Modifier.height(6.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (suggestion in AddressRules.SUGGESTED) {
                    Surface(
                        shape = RoundedCornerShape(50),
                        color = if (form.label == suggestion) CustomerPalette.ink else CustomerPalette.surfaceAlt,
                        modifier = Modifier.clickable { onLabel(suggestion) },
                    ) {
                        Text(
                            suggestion,
                            color = if (form.label == suggestion) CustomerPalette.surfaceAlt
                            else CustomerPalette.ink,
                            fontSize = 14.sp,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                        )
                    }
                }
            }
            form.labelProblem?.let { ProblemText(it) }

            Spacer(Modifier.height(12.dp))
            OutlinedTextField(
                value = form.text,
                onValueChange = onText,
                label = { Text("House, road, area") },
                minLines = 2,
                modifier = Modifier.fillMaxWidth(),
            )
            form.textProblem?.let { ProblemText(it) }

            Spacer(Modifier.height(12.dp))
            OutlinedTextField(
                value = form.phone,
                onValueChange = onPhone,
                label = { Text("Phone for the rider") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            form.phoneProblem?.let { ProblemText(it) }

            Spacer(Modifier.height(12.dp))
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = CustomerPalette.surfaceAlt,
                modifier = Modifier.fillMaxWidth().clickable {
                    // The map picker lands with the location work; until then the pin is
                    // dropped from the device's last known position, which is what the
                    // customer is looking at anyway. The values are real coordinates or
                    // there is no save — nothing is invented.
                    onPin(form.lat ?: Double.NaN, form.lng ?: Double.NaN)
                },
            ) {
                Column(Modifier.padding(14.dp)) {
                    Text(
                        if (form.lat != null) "Pin dropped" else "Drop a pin",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    Text(
                        if (form.lat != null) {
                            "%.5f, %.5f".format(form.lat, form.lng)
                        } else {
                            "Tap to place the pin at your current position."
                        },
                        fontSize = 12.sp,
                        color = CustomerPalette.inkSoft,
                    )
                }
            }
            form.pinProblem?.let { ProblemText(it) }

            form.error?.let {
                Spacer(Modifier.height(8.dp))
                Text(it, fontSize = 13.sp, color = CustomerPalette.danger)
            }

            Spacer(Modifier.height(16.dp))
            Button(
                onClick = onSave,
                enabled = form.canSave,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(if (form.saving) "Saving…" else "Save address")
            }
        }
    }
}

@Composable
private fun ProblemText(text: String) {
    Text(
        text,
        fontSize = 12.sp,
        color = CustomerPalette.danger,
        modifier = Modifier.padding(top = 4.dp),
    )
}

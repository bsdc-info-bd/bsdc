package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.DatePicker
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

private val COMMON_TIMEZONES = listOf(
    "Asia/Dhaka",
    "UTC",
    "Asia/Kolkata",
    "Asia/Singapore",
    "Europe/London",
    "America/New_York",
)

private val LOCAL_INPUT_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")
private val DATE_ONLY_FMT: DateTimeFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd")

/**
 * Native Material 3 Date & Time picker bottom sheet defaulting to `Asia/Dhaka`
 * so members never have to manually type ISO timestamps on Events, Jobs, or Gigs.
 *
 * Emits both an ISO-8601 instant string and a `yyyy-MM-dd HH:mm` (or `yyyy-MM-dd` when
 * [dateOnly] is true) human-editable string so existing form validation continues working.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BsdcDateTimePickerSheet(
    visible: Boolean,
    title: String,
    bn: Boolean,
    initialIsoOrLocal: String = "",
    dateOnly: Boolean = false,
    defaultZoneId: String = "Asia/Dhaka",
    onDismiss: () -> Unit,
    onPicked: (formatted: String, isoInstant: String, zoneId: String) -> Unit,
) {
    if (!visible) return
    var selectedZone by remember(defaultZoneId) { mutableStateOf(defaultZoneId) }
    val zone = remember(selectedZone) {
        runCatching { ZoneId.of(selectedZone) }.getOrElse { ZoneId.of("Asia/Dhaka") }
    }

    val initialZdt = remember(initialIsoOrLocal, zone) {
        val raw = initialIsoOrLocal.trim()
        runCatching { Instant.parse(raw).atZone(zone) }
            .recoverCatching { ZonedDateTime.parse(raw).withZoneSameInstant(zone) }
            .recoverCatching { LocalDate.parse(raw.take(10)).atTime(10, 0).atZone(zone) }
            .getOrElse { ZonedDateTime.now(zone).plusDays(1).withMinute(0).withSecond(0).withNano(0) }
    }

    val datePickerState = rememberDatePickerState(
        initialSelectedDateMillis = initialZdt.toLocalDate()
            .atStartOfDay(ZoneId.of("UTC"))
            .toInstant()
            .toEpochMilli(),
    )
    val timePickerState = rememberTimePickerState(
        initialHour = initialZdt.hour,
        initialMinute = initialZdt.minute,
        is24Hour = true,
    )
    var step by remember { mutableIntStateOf(0) }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
            )

            if (!dateOnly) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(
                        selected = step == 0,
                        onClick = { step = 0 },
                        leadingIcon = { Icon(Icons.Rounded.CalendarMonth, contentDescription = null) },
                        label = { Text(if (bn) "তারিখ" else "Date") },
                    )
                    FilterChip(
                        selected = step == 1,
                        onClick = { step = 1 },
                        leadingIcon = { Icon(Icons.Rounded.Schedule, contentDescription = null) },
                        label = { Text(if (bn) "সময়" else "Time") },
                    )
                }
            }

            if (step == 0 || dateOnly) {
                DatePicker(state = datePickerState, showModeToggle = true)
            } else {
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    TimePicker(state = timePickerState)
                }
            }

            if (!dateOnly) {
                Text(
                    text = if (bn) "টাইমজোন" else "Timezone",
                    style = MaterialTheme.typography.labelMedium,
                    color = BsdcThemeTokens.colors.mutedText,
                )
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(COMMON_TIMEZONES) { tz ->
                        FilterChip(
                            selected = selectedZone == tz,
                            onClick = { selectedZone = tz },
                            label = { Text(tz) },
                        )
                    }
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                BsdcButton(
                    label = if (bn) "বাতিল" else "Cancel",
                    onClick = onDismiss,
                    secondary = true,
                    modifier = Modifier.weight(1f),
                )
                BsdcButton(
                    label = if (bn) "নির্বাচন করুন" else "Confirm",
                    leadingIcon = Icons.Rounded.Check,
                    onClick = {
                        val millis = datePickerState.selectedDateMillis
                            ?: initialZdt.toInstant().toEpochMilli()
                        val localDate = Instant.ofEpochMilli(millis)
                            .atZone(ZoneId.of("UTC"))
                            .toLocalDate()
                        val localTime = if (dateOnly) {
                            LocalTime.of(23, 59)
                        } else {
                            LocalTime.of(timePickerState.hour, timePickerState.minute)
                        }
                        val pickedZdt = ZonedDateTime.of(localDate, localTime, zone)
                        val formatted = if (dateOnly) {
                            localDate.format(DATE_ONLY_FMT)
                        } else {
                            pickedZdt.format(LOCAL_INPUT_FMT)
                        }
                        onPicked(formatted, pickedZdt.toInstant().toString(), selectedZone)
                    },
                    modifier = Modifier.weight(1f),
                )
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

/**
 * Compact trigger button pairing a native calendar icon with any existing text date field
 * so members get 1-tap Material 3 picking while keeping keyboard edit fallback.
 */
@Composable
fun BsdcPickDateButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier,
    ) {
        Icon(Icons.Rounded.CalendarMonth, contentDescription = null)
        Spacer(Modifier.padding(horizontal = 4.dp))
        Text(label)
    }
}

/**
 * Live ticking event countdown chip matching Web `Countdown.tsx`.
 * Updates every 30s (or 1s within the final hour) and hides gracefully once ended.
 */
@Composable
fun BsdcCountdownChip(
    startsAtIso: String,
    bn: Boolean,
    modifier: Modifier = Modifier,
) {
    val target = remember(startsAtIso) { runCatching { Instant.parse(startsAtIso) }.getOrNull() }
        ?: return
    var nowEpoch by remember { mutableLongStateOf(Instant.now().epochSecond) }

    LaunchedEffect(target) {
        while (true) {
            val remaining = target.epochSecond - Instant.now().epochSecond
            nowEpoch = Instant.now().epochSecond
            if (remaining <= 0L) break
            delay(if (remaining < 3600L) 1_000L else 30_000L)
        }
    }

    val diffSec = target.epochSecond - nowEpoch
    if (diffSec <= 0L) return
    val dur = Duration.ofSeconds(diffSec)
    val days = dur.toDays()
    val hours = dur.toHours() % 24
    val mins = dur.toMinutes() % 60
    val secs = dur.seconds % 60
    val text = when {
        days > 0 -> if (bn) "শুরু হতে $days দিন $hours ঘণ্টা" else "Starts in ${days}d ${hours}h"
        hours > 0 -> if (bn) "শুরু হতে $hours ঘণ্টা $mins মি." else "Starts in ${hours}h ${mins}m"
        else -> if (bn) "শুরু হতে $mins মি. $secs সে." else "Starts in ${mins}m ${secs}s"
    }
    BsdcBadge(label = text, tone = BsdcTone.INFO, modifier = modifier)
}

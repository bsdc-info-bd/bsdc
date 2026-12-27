package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** One insertable Markdown slash command. */
data class SlashCommand(
    val id: String,
    val labelEn: String,
    val labelBn: String,
    val insertText: String,
    val descriptionEn: String = "",
    val descriptionBn: String = "",
)

val DefaultSlashCommands: List<SlashCommand> = listOf(
    SlashCommand("heading", "Heading", "শিরোনাম", "## ", "Add a section heading", "একটি বিভাগ শিরোনাম যোগ করুন"),
    SlashCommand("quote", "Quote", "উদ্ধৃতি", "> ", "Start a quotation", "একটি উদ্ধৃতি শুরু করুন"),
    SlashCommand("bullet", "Bulleted list", "বুলেট তালিকা", "- ", "Start a list", "একটি তালিকা শুরু করুন"),
    SlashCommand("ordered", "Numbered list", "ক্রমিক তালিকা", "1. ", "Start a numbered list", "একটি ক্রমিক তালিকা শুরু করুন"),
    SlashCommand("bold", "Bold", "বোল্ড", "**bold text**", "Emphasize text", "লেখায় গুরুত্ব দিন"),
    SlashCommand("code", "Code block", "কোড ব্লক", "```\ncode\n```", "Insert a code fence", "একটি কোড ব্লক ঢোকান"),
    SlashCommand("link", "Link", "লিংক", "[link text](https://)", "Insert a link", "একটি লিংক ঢোকান"),
    SlashCommand("table", "Table", "সারণি", "| Column 1 | Column 2 |\n| --- | --- |\n|   |   |", "Insert a table", "একটি সারণি ঢোকান"),
)

/** Anchored command menu shown while the caret is in a slash token. */
@Composable
fun SlashCommandPopup(
    query: SlashCommandQuery?,
    onSelect: (SlashCommand) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    commands: List<SlashCommand> = DefaultSlashCommands,
    bn: Boolean = false,
) {
    if (query == null) return
    val needle = query.command.lowercase()
    val matching = commands.filter { command ->
        needle.isEmpty() || command.id.contains(needle, ignoreCase = true) ||
            command.labelEn.contains(needle, ignoreCase = true) ||
            command.labelBn.contains(needle, ignoreCase = true)
    }
    DropdownMenu(
        expanded = true,
        onDismissRequest = onDismiss,
        modifier = modifier.widthIn(min = 280.dp, max = 360.dp),
    ) {
        if (matching.isEmpty()) {
            DropdownMenuItem(
                text = { Text(if (bn) "মিলে এমন কমান্ড নেই" else "No matching command") },
                onClick = onDismiss,
                enabled = false,
            )
        } else {
            matching.forEach { command ->
                DropdownMenuItem(
                    text = {
                        Column {
                            Text(
                                text = if (bn) command.labelBn else command.labelEn,
                                style = MaterialTheme.typography.bodyLarge,
                            )
                            val description = if (bn) command.descriptionBn else command.descriptionEn
                            if (description.isNotBlank()) {
                                Text(
                                    text = description,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = BsdcThemeTokens.colors.mutedText,
                                )
                            }
                        }
                    },
                    onClick = { onSelect(command) },
                )
            }
        }
    }
}

package bd.info.bsdc.app.core.designsystem

import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.imePadding
import androidx.compose.ui.graphics.Shape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.TextFieldColors
import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp

/**
 * The app-wide input control.
 *
 * Material 3 remains the rendering engine; this wrapper centralizes the
 * accessibility and IME behavior instead of giving each screen a different
 * text-field implementation. All Material parameters are forwarded so existing
 * keyboard, password, prefix, and selection behavior is not lost.
 */
@Composable
fun SmartInputField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    readOnly: Boolean = false,
    textStyle: TextStyle = LocalTextStyle.current,
    label: (@Composable () -> Unit)? = null,
    placeholder: (@Composable () -> Unit)? = null,
    leadingIcon: (@Composable () -> Unit)? = null,
    trailingIcon: (@Composable () -> Unit)? = null,
    prefix: (@Composable () -> Unit)? = null,
    suffix: (@Composable () -> Unit)? = null,
    supportingText: (@Composable () -> Unit)? = null,
    isError: Boolean = false,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    singleLine: Boolean = false,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    minLines: Int = 1,
    interactionSource: MutableInteractionSource? = null,
    shape: Shape = OutlinedTextFieldDefaults.shape,
    colors: TextFieldColors = OutlinedTextFieldDefaults.colors(),
    onTextLayout: (TextLayoutResult) -> Unit = {},
    accessibilityLabel: String? = null,
    errorDescription: String? = null,
    adjustForIme: Boolean = true,
) {
    val fieldModifier = modifier
        .then(if (adjustForIme) Modifier.imePadding() else Modifier)
        .then(
            if (accessibilityLabel == null && errorDescription == null) {
                Modifier
            } else {
                Modifier.semantics {
                    accessibilityLabel?.let { contentDescription = it }
                    errorDescription?.let { stateDescription = it }
                }
            },
        )
    val resolvedInteractionSource = interactionSource ?: remember { MutableInteractionSource() }
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = fieldModifier,
        enabled = enabled,
        readOnly = readOnly,
        textStyle = textStyle,
        label = label,
        placeholder = placeholder,
        leadingIcon = leadingIcon,
        trailingIcon = trailingIcon,
        prefix = prefix,
        suffix = suffix,
        supportingText = supportingText,
        isError = isError,
        visualTransformation = visualTransformation,
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        singleLine = singleLine,
        maxLines = maxLines,
        minLines = minLines,
        interactionSource = resolvedInteractionSource,
        shape = shape,
        colors = colors,
        onTextLayout = onTextLayout,
    )
}

/** TextFieldValue overload: selection and IME composition are forwarded unchanged. */
@Composable
fun SmartInputField(
    value: TextFieldValue,
    onValueChange: (TextFieldValue) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    readOnly: Boolean = false,
    textStyle: TextStyle = LocalTextStyle.current,
    label: (@Composable () -> Unit)? = null,
    placeholder: (@Composable () -> Unit)? = null,
    leadingIcon: (@Composable () -> Unit)? = null,
    trailingIcon: (@Composable () -> Unit)? = null,
    prefix: (@Composable () -> Unit)? = null,
    suffix: (@Composable () -> Unit)? = null,
    supportingText: (@Composable () -> Unit)? = null,
    isError: Boolean = false,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    keyboardOptions: KeyboardOptions = KeyboardOptions.Default,
    keyboardActions: KeyboardActions = KeyboardActions.Default,
    singleLine: Boolean = false,
    maxLines: Int = if (singleLine) 1 else Int.MAX_VALUE,
    minLines: Int = 1,
    interactionSource: MutableInteractionSource? = null,
    shape: Shape = OutlinedTextFieldDefaults.shape,
    colors: TextFieldColors = OutlinedTextFieldDefaults.colors(),
    onTextLayout: (TextLayoutResult) -> Unit = {},
    accessibilityLabel: String? = null,
    errorDescription: String? = null,
    adjustForIme: Boolean = true,
) {
    val fieldModifier = modifier
        .then(if (adjustForIme) Modifier.imePadding() else Modifier)
        .then(
            if (accessibilityLabel == null && errorDescription == null) {
                Modifier
            } else {
                Modifier.semantics {
                    accessibilityLabel?.let { contentDescription = it }
                    errorDescription?.let { stateDescription = it }
                }
            },
        )
    val resolvedInteractionSource = interactionSource ?: remember { MutableInteractionSource() }
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = fieldModifier,
        enabled = enabled,
        readOnly = readOnly,
        textStyle = textStyle,
        label = label,
        placeholder = placeholder,
        leadingIcon = leadingIcon,
        trailingIcon = trailingIcon,
        prefix = prefix,
        suffix = suffix,
        supportingText = supportingText,
        isError = isError,
        visualTransformation = visualTransformation,
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        singleLine = singleLine,
        maxLines = maxLines,
        minLines = minLines,
        interactionSource = resolvedInteractionSource,
        shape = shape,
        colors = colors,
        onTextLayout = onTextLayout,
    )
}

/**
 * Restores text, selection and an active IME composition after recreation.
 * The caller owns updates through the returned [MutableState].
 */
@Composable
fun rememberSaveableTextFieldValue(
    initialValue: TextFieldValue = TextFieldValue(),
    key: String? = null,
): MutableState<TextFieldValue> {
    val saver = androidx.compose.runtime.remember {
        Saver<TextFieldValue, List<Any?>>(
            save = { value ->
                listOf(
                    value.text,
                    value.selection.start,
                    value.selection.end,
                    value.composition?.start,
                    value.composition?.end,
                )
            },
            restore = { saved ->
                val text = saved.getOrNull(0) as? String ?: ""
                val selectionAnchor = safeTextOffset(text, (saved.getOrNull(1) as? Int) ?: text.length)
                val selectionFocus = safeTextOffset(text, (saved.getOrNull(2) as? Int) ?: selectionAnchor)
                val compositionAnchor = (saved.getOrNull(3) as? Int)?.let { safeTextOffset(text, it) }
                val compositionFocus = (saved.getOrNull(4) as? Int)?.let { safeTextOffset(text, it) }
                val composition = if (compositionAnchor != null && compositionFocus != null) {
                    TextRange(compositionAnchor, compositionFocus)
                } else {
                    null
                }
                TextFieldValue(
                    text = text,
                    selection = TextRange(selectionAnchor, selectionFocus),
                    composition = composition,
                )
            },
        )
    }
    return rememberSaveable(key = key, stateSaver = saver) { androidx.compose.runtime.mutableStateOf(initialValue) }
}

/** A small reusable counter for fields which already have a supporting-text slot. */
@Composable
fun SmartInputCounter(
    valueLength: Int,
    maximum: Int,
    modifier: Modifier = Modifier,
) {
    androidx.compose.material3.Text(
        text = "$valueLength/$maximum",
        modifier = modifier,
        style = androidx.compose.material3.MaterialTheme.typography.labelSmall,
        color = if (valueLength > maximum) androidx.compose.material3.MaterialTheme.colorScheme.error
        else BsdcThemeTokens.colors.mutedText,
    )
}

private fun safeTextOffset(text: String, requested: Int): Int {
    var offset = requested.coerceIn(0, text.length)
    if (offset > 0 && offset < text.length &&
        text[offset - 1].isHighSurrogate() && text[offset].isLowSurrogate()
    ) {
        offset--
    }
    return offset
}

/** Keeps the default field shape aligned with the existing form kit. */
val SmartInputFieldShape = androidx.compose.foundation.shape.RoundedCornerShape(16.dp)

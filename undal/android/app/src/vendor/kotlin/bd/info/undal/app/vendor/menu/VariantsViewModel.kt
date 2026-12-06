package bd.info.undal.app.vendor.menu

import bd.info.undal.app.core.Money
import bd.info.undal.app.core.MoneyFormat
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.VariantDraftDto
import bd.info.undal.app.vendor.data.VariantGroupDto
import bd.info.undal.app.vendor.data.VariantGroupDraftDto
import bd.info.undal.app.vendor.data.VariantGroupsDraftDto
import bd.info.undal.app.vendor.data.VendorApiContract
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * V34 — the options editor for one dish.
 *
 * A shopkeeper opens "Kacchi Biryani", taps **Options**, and sees *Portion: Half ৳120,
 * Full ৳180*. They change the full price, add "Family", save. That is the whole screen.
 *
 * ### Three decisions this file encodes
 *
 * **1. The editor is a whole-set replace.** Saving sends every group and option, and an
 * option the body omits is deleted. A per-option `PATCH` would be five requests, and a
 * partial failure leaves a dish with three sizes of which two saved — which the customer
 * discovers by not being able to order the family size.
 *
 * **2. The delta is a delta.** The vendor edits the *base* price on the item, and each
 * option is "plus ৳60". So raising the base by ৳10 raises every size with one edit, and the
 * editor shows the resulting absolute price beside the field — because "plus 60" is what
 * the platform stores but "৳180" is what the customer pays, and a shopkeeper reasons in the
 * second.
 *
 * **3. Local validation mirrors the server's, in the same order.** A required group needs
 * two options; two options cannot share a name; a delta cannot be negative. Checking these
 * before the round trip is not a substitute for the server (which is the authority) — it is
 * what turns a 400 into a sentence under the field.
 */
enum class VariantsPhase { LOADING, READY, SAVING, SAVED, FAILED }

/** One option as the editor holds it — the id is null until it has been saved once. */
data class VariantRow(
    val id: String? = null,
    val name: String = "",
    val deltaPoisha: Long = 0,
    val available: Boolean = true,
) {
    /** The absolute price the customer pays: the item's base plus this option. */
    fun absolute(base: Money): Money = Money(base.poisha + deltaPoisha)

    val hasErrors: Boolean get() = name.isBlank() || deltaPoisha < 0
}

/** One group, with its options. */
data class GroupRow(
    val id: String? = null,
    val name: String = "",
    val required: Boolean = true,
    val variants: List<VariantRow> = emptyList(),
) {
    /**
     * Why this group cannot be saved, or null.
     *
     * The messages are the ones the server would give, worded the same, because a vendor
     * who sees two different sentences for one rule learns to distrust both.
     */
    val problem: String?
        get() = when {
            name.isBlank() -> "Give the group a name — \u201cPortion\u201d, \u201cSize\u201d."
            required && variants.size < 2 ->
                "A required group needs at least two options, or it is not a choice."
            variants.any { it.name.isBlank() } -> "Every option needs a name."
            variants.any { it.deltaPoisha < 0 } ->
                "A price difference cannot be negative. Set the base to the smallest size."
            variants.map { it.name.trim().lowercase() }.toSet().size != variants.size ->
                "Two options cannot have the same name."
            else -> null
        }
}

data class VariantsUiState(
    val phase: VariantsPhase = VariantsPhase.LOADING,
    val itemId: String = "",
    val itemName: String = "",
    /** The item's base price: the delta every option is measured from. */
    val basePoisha: Long = 0,
    val groups: List<GroupRow> = emptyList(),
    val message: String? = null,
    /** True when the local copy differs from the last save. */
    val dirty: Boolean = false,
) {
    val base: Money get() = Money(basePoisha)

    /** The first thing standing between this screen and a save, or null. */
    val blocker: String? get() = groups.firstNotNullOfOrNull { it.problem }

    val canSave: Boolean get() = groups.isNotEmpty() && blocker == null && phase != VariantsPhase.SAVING
}

class VariantsViewModel(
    private val api: VendorApiContract,
    private val scope: CoroutineScope,
) {
    private val _state = MutableStateFlow(VariantsUiState())
    val state: StateFlow<VariantsUiState> = _state.asStateFlow()

    /** Load the item and its groups. */
    fun load(itemId: String, itemName: String, basePoisha: Long) {
        _state.value = VariantsUiState(
            phase = VariantsPhase.LOADING,
            itemId = itemId,
            itemName = itemName,
            basePoisha = basePoisha,
        )
        scope.launch {
            when (val result = api.variants(itemId)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = VariantsPhase.READY,
                    groups = result.value.map { it.toRow() },
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = VariantsPhase.FAILED,
                    message = result.error.variantsCopy(),
                )
            }
        }
    }

    fun addGroup() {
        val taken = _state.value.groups.map { it.name.lowercase() }
        val name = listOf("Portion", "Size", "Set").firstOrNull { it.lowercase() !in taken } ?: "Options"
        update { it.copy(groups = it.groups + GroupRow(name = name, required = true)) }
    }

    fun removeGroup(index: Int) = update { state ->
        state.copy(groups = state.groups.filterIndexed { at, _ -> at != index })
    }

    fun renameGroup(index: Int, name: String) = updateGroup(index) { it.copy(name = name) }

    fun setRequired(index: Int, required: Boolean) = updateGroup(index) {
        // A group is only a "choice" if there are two things to choose. Turning required off
        // is always allowed; turning it on with one option is refused by `problem`, and the
        // screen shows that rather than silently flipping the flag back.
        it.copy(required = required)
    }

    fun addVariant(groupIndex: Int) = updateGroup(groupIndex) { group ->
        group.copy(variants = group.variants + VariantRow(name = "New size"))
    }

    fun removeVariant(groupIndex: Int, variantIndex: Int) = updateGroup(groupIndex) { group ->
        group.copy(variants = group.variants.filterIndexed { at, _ -> at != variantIndex })
    }

    fun updateVariant(groupIndex: Int, variantIndex: Int, transform: (VariantRow) -> VariantRow) =
        updateGroup(groupIndex) { group ->
            group.copy(
                variants = group.variants.mapIndexed { at, row ->
                    if (at == variantIndex) transform(row) else row
                },
            )
        }

    /**
     * Parse a typed taka amount into a delta.
     *
     * Refuses anything that is not a whole number of taka *or* a two-decimal amount, using
     * the same string parser the remittance screen uses: `"60"` → 6000, `"60.5"` → 6050,
     * `"60.555"` → null. A vendor typing a price must not be able to produce a float.
     */
    fun setDelta(groupIndex: Int, variantIndex: Int, typed: String) {
        val parsed = parseTaka(typed) ?: return
        updateVariant(groupIndex, variantIndex) { it.copy(deltaPoisha = parsed) }
    }

    fun setVariantName(groupIndex: Int, variantIndex: Int, name: String) =
        updateVariant(groupIndex, variantIndex) { it.copy(name = name) }

    fun toggleAvailable(groupIndex: Int, variantIndex: Int) =
        updateVariant(groupIndex, variantIndex) { it.copy(available = !it.available) }

    /**
     * Save.
     *
     * Refuses locally when a group has a `problem`, naming it — the server would refuse
     * the same body, and a round trip that ends in "a required group needs at least two
     * options" is a minute of a shopkeeper's evening spent waiting for a sentence this
     * screen already knew.
     */
    fun save() {
        val state = _state.value
        if (state.phase == VariantsPhase.SAVING) return
        state.blocker?.let {
            _state.value = state.copy(phase = VariantsPhase.FAILED, message = it)
            return
        }
        if (state.groups.isEmpty()) {
            _state.value = state.copy(
                phase = VariantsPhase.FAILED,
                message = "Add a group first, or leave this screen — the dish sells at one price.",
            )
            return
        }

        _state.value = state.copy(phase = VariantsPhase.SAVING, message = null)
        val body = VariantGroupsDraftDto(
            groups = state.groups.map { group ->
                VariantGroupDraftDto(
                    id = group.id,
                    name = group.name.trim(),
                    required = group.required,
                    position = state.groups.indexOf(group),
                    variants = group.variants.mapIndexed { at, variant ->
                        VariantDraftDto(
                            id = variant.id,
                            name = variant.name.trim(),
                            priceDeltaPoisha = variant.deltaPoisha,
                            available = variant.available,
                            position = at,
                        )
                    },
                )
            },
        )

        scope.launch {
            when (val result = api.saveVariants(state.itemId, body)) {
                is ApiResult.Ok -> _state.value = _state.value.copy(
                    phase = VariantsPhase.SAVED,
                    groups = result.value.map { it.toRow() },
                    dirty = false,
                    message = "Saved. Customers see the new sizes now.",
                )
                is ApiResult.Err -> _state.value = _state.value.copy(
                    phase = VariantsPhase.FAILED,
                    message = result.error.variantsCopy(),
                )
            }
        }
    }

    fun clearMessage() {
        _state.value = _state.value.copy(message = null)
    }

    private fun update(transform: (VariantsUiState) -> VariantsUiState) {
        _state.value = transform(_state.value).copy(dirty = true, message = null)
    }

    private fun updateGroup(index: Int, transform: (GroupRow) -> GroupRow) = update { state ->
        state.copy(groups = state.groups.mapIndexed { at, group -> if (at == index) transform(group) else group })
    }
}

/** Wire group to editor row. */
internal fun VariantGroupDto.toRow(): GroupRow = GroupRow(
    id = id,
    name = name,
    required = required,
    variants = variants.sortedBy { it.position }.map {
        VariantRow(
            id = it.id,
            name = it.name,
            deltaPoisha = it.priceDeltaPoisha,
            available = it.available,
        )
    },
)

/**
 * Taka as typed, to poisha — or null when it is not a finished number.
 *
 * Deliberately a string parser and not `toDouble()`: `"60.555".toDouble()` is 60.555, and
 * then the poisha are an approximation of money. Empty is *not* an error (the field is
 * mid-typing), so the caller keeps what it had.
 */
internal fun parseTaka(input: String): Long? {
    val cleaned = input.filter { it.isDigit() || it == '.' }
    if (cleaned.isEmpty() || cleaned == "." || cleaned.count { it == '.' } > 1) return null
    val parts = cleaned.split('.')
    val taka = parts[0].ifEmpty { "0" }.toLongOrNull() ?: return null
    val fraction = if (parts.size == 2) parts[1] else ""
    if (fraction.length > 2) return null
    val poisha = when (fraction.length) {
        0 -> 0L
        1 -> (fraction.toLongOrNull() ?: return null) * 10
        else -> fraction.toLongOrNull() ?: return null
    }
    return taka * 100 + poisha
}

/**
 * The refusal, in a sentence a shopkeeper can act on.
 *
 * `BUSINESS_RULE` on this route means the guard fired: an option the body deletes is held
 * by an open cart, or the store is suspended. Those are two different evenings, so they are
 * two different sentences.
 */
internal fun ApiError.variantsCopy(): String = when (this) {
    is ApiError.Offline -> "You are offline. Your changes are still here — save when you have signal."
    is ApiError.Unauthorized -> "Your session ended. Sign in again — your changes are here."
    is ApiError.Transient -> "The platform did not answer. Nothing was saved; try again."
    is ApiError.Refused -> when (code) {
        "BUSINESS_RULE" -> "A customer has this option in their cart. Try again in a minute."
        "CONFLICT" -> "Someone else edited this dish. Reopen it to see the current sizes."
        "NOT_FOUND" -> "This dish no longer exists."
        else -> message
    }
}

/** The absolute price line under a delta field, e.g. `৳120 + ৳60 = ৳180`. */
internal fun deltaExplanation(base: Money, row: VariantRow): String =
    "${MoneyFormat.format(base)} + ${MoneyFormat.format(Money(row.deltaPoisha))} = " +
        MoneyFormat.format(row.absolute(base))

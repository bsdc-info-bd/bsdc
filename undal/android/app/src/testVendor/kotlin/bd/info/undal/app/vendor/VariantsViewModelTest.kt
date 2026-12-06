package bd.info.undal.app.vendor

import bd.info.undal.app.core.Money
import bd.info.undal.app.net.ApiError
import bd.info.undal.app.net.ApiResult
import bd.info.undal.app.vendor.data.VariantDto
import bd.info.undal.app.vendor.data.VariantGroupDto
import bd.info.undal.app.vendor.menu.VariantsPhase
import bd.info.undal.app.vendor.menu.VariantsViewModel
import bd.info.undal.app.vendor.menu.deltaExplanation
import bd.info.undal.app.vendor.menu.parseTaka
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Test

/**
 * The options editor.
 *
 * The rules under test are the ones the server also enforces, in the same order and with
 * the same wording — a required group needs two options, names are unique, a delta is not
 * negative. Testing them here is not duplication for its own sake: it is what turns a 400
 * into a sentence under the field, and what stops the editor sending a body it knows the
 * server will refuse.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class VariantsViewModelTest {

    private fun group(
        id: String = "group-1",
        name: String = "Portion",
        variants: List<VariantDto> = listOf(
            VariantDto(id = "v-1", name = "Half", priceDeltaPoisha = 0, position = 0),
            VariantDto(id = "v-2", name = "Full", priceDeltaPoisha = 6_000, position = 1),
        ),
    ) = VariantGroupDto(id = id, name = name, required = true, variants = variants)

    private fun vm(
        groups: suspend (String) -> ApiResult<List<VariantGroupDto>> = { ApiResult.Ok(listOf(group())) },
        save: suspend (String, bd.info.undal.app.vendor.data.VariantGroupsDraftDto) -> ApiResult<List<VariantGroupDto>> =
            { _, _ -> ApiResult.Ok(listOf(group())) },
        scope: kotlinx.coroutines.CoroutineScope,
    ): VariantsViewModel {
        val api = FakeVendorApi(variantsOf = groups, saveVariantsOf = save)
        lastApi = api
        return VariantsViewModel(api, scope)
    }

    private var lastApi: FakeVendorApi? = null

    @Test
    fun `loading an item shows its groups and the base price`() = runTest {
        val model = vm(scope = this)
        model.load("item-1", "Kacchi Biryani", basePoisha = 12_000)
        advanceUntilIdle()

        val state = model.state.value
        assertThat(state.phase).isEqualTo(VariantsPhase.READY)
        assertThat(state.base).isEqualTo(Money(12_000))
        assertThat(state.groups).hasSize(1)
        assertThat(state.groups.single().variants.map { it.name }).containsExactly("Half", "Full")
        assertThat(state.canSave).isTrue()
    }

    @Test
    fun `an option's absolute price is the base plus its delta`() = runTest {
        val model = vm(scope = this)
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()

        val full = model.state.value.groups.single().variants[1]
        assertThat(full.absolute(Money(12_000))).isEqualTo(Money(18_000))
        // "৳120 + ৳60 = ৳180" — the shopkeeper reasons in the third number, not the second.
        assertThat(deltaExplanation(Money(12_000), full)).isEqualTo("৳120 + ৳60 = ৳180")
    }

    @Test
    fun `a required group with one option cannot be saved`() = runTest {
        val model = vm(scope = this)
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        model.removeVariant(0, 1)
        advanceUntilIdle()

        val state = model.state.value
        assertThat(state.canSave).isFalse()
        assertThat(state.blocker).contains("at least two options")
    }

    @Test
    fun `turning required off makes a one-option group legal`() = runTest {
        val model = vm(scope = this)
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        model.removeVariant(0, 1)
        model.setRequired(0, false)
        advanceUntilIdle()

        // An optional group with one option is odd but not broken: the customer may take it
        // or not. The rule is about a *choice*, and one option is not a choice.
        assertThat(model.state.value.blocker).isNull()
    }

    @Test
    fun `two options with the same name are refused locally`() = runTest {
        val model = vm(scope = this)
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        model.setVariantName(0, 1, "Half")
        advanceUntilIdle()

        assertThat(model.state.value.blocker).contains("same name")
    }

    @Test
    fun `saving with a blocker sends nothing and says why`() = runTest {
        var saves = 0
        val model = vm(
            save = { _, _ ->
                saves += 1
                ApiResult.Ok(listOf(group()))
            },
            scope = this,
        )
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        model.removeVariant(0, 0)
        model.save()
        advanceUntilIdle()

        assertThat(saves).isEqualTo(0)
        assertThat(model.state.value.phase).isEqualTo(VariantsPhase.FAILED)
        assertThat(model.state.value.message).contains("at least two options")
    }

    @Test
    fun `saving sends every group and every option, with positions`() = runTest {
        val model = vm(scope = this)
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        model.addVariant(0)
        model.setVariantName(0, 2, "Family")
        model.setDelta(0, 2, "150")
        advanceUntilIdle()
        model.save()
        advanceUntilIdle()

        val body = lastApi!!.lastVariantDraft
        assertThat(body).isNotNull()
        val sent = body!!.groups.single()
        assertThat(sent.variants).hasSize(3)
        assertThat(sent.variants[2]!!.name).isEqualTo("Family")
        assertThat(sent.variants[2]!!.priceDeltaPoisha).isEqualTo(15_000)
        assertThat(sent.variants.map { it.position }).containsExactly(0, 1, 2).inOrder()
        // Existing options keep their ids; the new one has none, which is how the server
        // tells "update this" from "create this".
        assertThat(sent.variants[0]!!.id).isEqualTo("v-1")
        assertThat(sent.variants[2]!!.id).isNull()
    }

    @Test
    fun `a saved dish comes back clean and not dirty`() = runTest {
        val model = vm(
            save = { _, _ -> ApiResult.Ok(listOf(group(name = "Portion (saved)"))) },
            scope = this,
        )
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        assertThat(model.state.value.dirty).isFalse()
        model.setDelta(0, 1, "70")
        assertThat(model.state.value.dirty).isTrue()
        model.save()
        advanceUntilIdle()

        assertThat(model.state.value.phase).isEqualTo(VariantsPhase.SAVED)
        assertThat(model.state.value.dirty).isFalse()
        assertThat(model.state.value.groups.single().name).isEqualTo("Portion (saved)")
    }

    @Test
    fun `a cart holding an option produces a sentence about the cart`() = runTest {
        val model = vm(
            save = { _, _ -> ApiResult.Err(ApiError.Refused(422, "BUSINESS_RULE", "held by a cart")) },
            scope = this,
        )
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        model.save()
        advanceUntilIdle()

        // The server's BUSINESS_RULE on this route means the archive guard fired. A
        // shopkeeper needs to know it clears itself, not that something is broken.
        assertThat(model.state.value.message).contains("in their cart")
        assertThat(model.state.value.message).contains("minute")
    }

    @Test
    fun `an offline save keeps the edits on screen`() = runTest {
        val model = vm(
            save = { _, _ -> ApiResult.Err(ApiError.Offline("no route")) },
            scope = this,
        )
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        model.setVariantName(0, 1, "Full plate")
        model.save()
        advanceUntilIdle()

        val state = model.state.value
        assertThat(state.phase).isEqualTo(VariantsPhase.FAILED)
        assertThat(state.message).contains("still here")
        // The edit survives: a shopkeeper on a 3G handover must not retype six prices.
        assertThat(state.groups.single().variants[1].name).isEqualTo("Full plate")
        assertThat(state.dirty).isTrue()
    }

    @Test
    fun `saving an empty set is refused with the alternative spelled out`() = runTest {
        val model = vm(groups = { ApiResult.Ok(emptyList()) }, scope = this)
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        model.save()
        advanceUntilIdle()

        assertThat(model.state.value.message).contains("sells at one price")
    }

    @Test
    fun `a taka delta is parsed from a string, never from a double`() {
        assertThat(parseTaka("60")).isEqualTo(6_000)
        assertThat(parseTaka("60.5")).isEqualTo(6_050)
        assertThat(parseTaka("60.50")).isEqualTo(6_050)
        assertThat(parseTaka("0")).isEqualTo(0)
        assertThat(parseTaka(".5")).isEqualTo(50)
        // Not money, and must not become money.
        assertThat(parseTaka("60.555")).isNull()
        assertThat(parseTaka("6.0.0")).isNull()
        assertThat(parseTaka(".")).isNull()
        assertThat(parseTaka("")).isNull()
    }

    @Test
    fun `a group can be renamed and removed, and the screen stays consistent`() = runTest {
        val model = vm(scope = this)
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        model.renameGroup(0, "Size")
        model.addGroup()
        advanceUntilIdle()
        assertThat(model.state.value.groups.map { it.name }).containsExactly("Size", "Portion").inOrder()

        model.removeGroup(0)
        advanceUntilIdle()
        assertThat(model.state.value.groups.map { it.name }).containsExactly("Portion")
    }

    @Test
    fun `an added group defaults to a name that is not already taken`() = runTest {
        val model = vm(scope = this)
        model.load("item-1", "Kacchi", 12_000)
        advanceUntilIdle()
        // The first group is already "Portion", so the second suggestion must differ —
        // two groups with one name is refused by the server and confusing to read.
        model.addGroup()
        advanceUntilIdle()
        val names = model.state.value.groups.map { it.name }
        assertThat(names.toSet()).hasSize(names.size)
    }
}
